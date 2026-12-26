/**
 * The gallery: every prop someone has saved, and the collections they sorted
 * them into.
 *
 * Storage is IndexedDB, in a database of its own (the model library already
 * owns `propsize` at version 1, and sharing it would tie two unrelated upgrade
 * paths together). A prop is split in two on purpose: a small record with its
 * name and picture, and the document itself. The gallery only ever reads the
 * small records to draw itself, so opening it costs the same whether the props
 * behind it are 30 KB of primitives or 40 MB of embedded models.
 *
 * The rule everything here follows: nothing the user made disappears without
 * them asking for it. Opening a prop offers to keep the scene on screen first,
 * deleting can be undone, and removing a collection leaves its props alone.
 */
import { untrack } from 'svelte';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { docStore } from './document.svelte';
import { editorStore } from './editor.svelte';
import { GEO_DEFS, buildShape } from './geometry';
import { buildThreeMaterial, defaultMaterial } from './materials';
import { dataUrlToPayload, payloadToGeometry } from './mesh-geom';
import { normalizeDoc } from './normalize';
import { loadAutosave, loadProjectFromJSON, newProject } from './serialize';
import { readLocal, writeLocal } from './storage';
import { disposeTree } from './three-utils';
import type { GroupNode, ImportedNode, MaterialSpec, PropsizeDoc, SceneNode } from './types';
import { isAuthoredMesh, isGroup, isImported, isPrimitive } from './types';
import { D2R, defaultTransform, round3 } from './utils';
import { dataUrlToFile } from '../import/local-import';
import { importModel, normalizeImport } from '../import/loaders';
import type { SceneEngine } from './scene-engine.svelte';

export type PropMeta = {
	id: string;
	name: string;
	collectionIds: string[];
	createdAt: number;
	updatedAt: number;
	/** Data URL. Empty until it has been drawn. */
	thumbnail: string;
	nodeCount: number;
	starred: boolean;
};

export type Collection = { id: string; name: string; color: string; order: number };

export type Example = { slug: string; name: string; parts: number; thumbnail: string };

/** What a card can point at: something saved, or one of the bundled models. */
export type PropRef = { kind: 'prop'; id: string } | { kind: 'example'; slug: string };

export const COLLECTION_COLORS: { value: string; label: string }[] = [
	{ value: '#c98a4b', label: 'Brass' },
	{ value: '#6f93b3', label: 'Steel' },
	{ value: '#7fa86f', label: 'Moss' },
	{ value: '#b6604f', label: 'Brick' },
	{ value: '#9a7fb0', label: 'Plum' },
	{ value: '#c9b458', label: 'Straw' },
	{ value: '#8d9294', label: 'Slate' }
];

const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`;
const uid = (prefix: string) =>
	`${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

// ---- IndexedDB --------------------------------------------------------------
const DB_NAME = 'propsize-gallery';
const DB_VERSION = 1;
type StoreName = 'props' | 'docs' | 'collections' | 'kv';

let dbPromise: Promise<IDBDatabase> | null = null;
function openDb(): Promise<IDBDatabase> {
	dbPromise ??= new Promise<IDBDatabase>((resolve, reject) => {
		const req = indexedDB.open(DB_NAME, DB_VERSION);
		req.onupgradeneeded = () => {
			const db = req.result;
			db.createObjectStore('props', { keyPath: 'id' });
			db.createObjectStore('docs');
			db.createObjectStore('collections', { keyPath: 'id' });
			db.createObjectStore('kv');
		};
		req.onsuccess = () => {
			const db = req.result;
			// A newer version of the app open in another tab must not be blocked
			// by this one holding the old schema open.
			db.onversionchange = () => {
				db.close();
				dbPromise = null;
			};
			resolve(db);
		};
		req.onerror = () => reject(req.error);
	}).catch((e) => {
		dbPromise = null;
		throw e;
	});
	return dbPromise;
}

/** Run `fn` inside one transaction; resolves once it has actually committed. */
async function write(stores: StoreName[], fn: (get: (s: StoreName) => IDBObjectStore) => void): Promise<void> {
	const db = await openDb();
	return new Promise((resolve, reject) => {
		const tx = db.transaction(stores, 'readwrite');
		tx.oncomplete = () => resolve();
		tx.onerror = () => reject(tx.error);
		tx.onabort = () => reject(tx.error);
		fn((s) => tx.objectStore(s));
	});
}
async function readAll<T>(store: StoreName): Promise<T[]> {
	const db = await openDb();
	return new Promise((resolve, reject) => {
		const req = db.transaction(store, 'readonly').objectStore(store).getAll();
		req.onsuccess = () => resolve(req.result as T[]);
		req.onerror = () => reject(req.error);
	});
}
async function readOne<T>(store: StoreName, key: string): Promise<T | null> {
	const db = await openDb();
	return new Promise((resolve, reject) => {
		const req = db.transaction(store, 'readonly').objectStore(store).get(key);
		req.onsuccess = () => resolve((req.result as T) ?? null);
		req.onerror = () => reject(req.error);
	});
}

// ---- "has this changed?" ------------------------------------------------------
/**
 * A fingerprint of the parts of a document someone would call their work.
 *
 * Goes through normalizeDoc first because it rebuilds every node with its keys
 * in a fixed order and its defaults filled in. A scene that was saved, closed
 * and restored would otherwise fingerprint differently from the same scene
 * while it was being edited, and claim unsaved changes it doesn't have. Asset
 * bytes count by length only: they're megabytes, and never edited in place.
 */
function fingerprint(doc: PropsizeDoc): string {
	const n = normalizeDoc(doc)?.doc;
	if (!n) return '';
	const used = new Set<string>();
	for (const node of n.nodes) {
		if (isPrimitive(node) || isAuthoredMesh(node)) used.add(node.materialId);
		else if (isImported(node) && node.materialOverride) used.add(node.materialOverride);
	}
	const mats = [...used].sort().map((id) => [id, n.materials[id]]);
	const assets = Object.keys(n.assets)
		.sort()
		.map((id) => {
			const s = n.assets[id].source;
			return [id, s.type === 'embedded' ? s.dataUrl.length : s.type === 'library' ? s.path : s.url];
		});
	const text = JSON.stringify([n.nodes, mats, assets, ...(n.scene ? [n.scene] : [])]);
	let a = 0xdeadbeef;
	let b = 0x41c6ce57;
	for (let i = 0; i < text.length; i++) {
		const ch = text.charCodeAt(i);
		a = Math.imul(a ^ ch, 2654435761);
		b = Math.imul(b ^ ch, 1597334677);
	}
	return `${text.length.toString(36)}-${(a >>> 0).toString(36)}-${(b >>> 0).toString(36)}`;
}

/** The boulders every new visitor starts with. Nobody made those, so opening
 *  something else shouldn't stop to ask about keeping them. */
function isUntouchedStarter(doc: PropsizeDoc): boolean {
	if (doc.scene) return false; // someone set up the light
	if (doc.nodes.length !== 4 || doc.nodes[0].name !== 'Boulder Cluster') return false;
	const rocks: [number, number, number, string][] = [
		[-0.7, 0.1, 0.7, '#9a938c'],
		[0.5, 0.5, 0.5, '#847c73'],
		[0.1, -0.6, 0.85, '#6b6560']
	];
	const p = doc.nodes[0].transform;
	if (p.position.x || p.position.y || p.position.z || p.rotation.y || p.scale.x !== 1) return false;
	return rocks.every(([x, z, r, color], i) => {
		const n = doc.nodes[i + 1];
		return (
			isPrimitive(n) &&
			n.transform.position.x === x &&
			n.transform.position.z === z &&
			n.transform.scale.x === 1 &&
			n.geometry.radius === r &&
			doc.materials[n.materialId]?.color === color
		);
	});
}

// ---- thumbnails ---------------------------------------------------------------
const THUMB_W = 440;
const THUMB_H = 330;
/** Where every prop's feet sit, in clip space. The gallery draws its shelf at
 *  the bottom edge of the picture, so a shared baseline is what makes a row of
 *  props look like they're standing on the same plank. */
const THUMB_FLOOR = -0.9;
/** Bump to redraw the cached pictures of the bundled examples. */
const THUMB_VERSION = 1;

type ThumbRig = { renderer: THREE.WebGLRenderer; env: THREE.Texture; pmrem: THREE.PMREMGenerator };
let rig: ThumbRig | null = null;
let rigTimer: ReturnType<typeof setTimeout> | null = null;

/** A separate short-lived renderer rather than the editor's own. Borrowing that
 *  one would mean resizing its canvas and swapping its scene mid-frame. This
 *  one is handed back a few seconds after the last picture, because browsers
 *  only allow a page so many WebGL contexts. */
function acquireRig(): ThumbRig {
	if (rigTimer) clearTimeout(rigTimer);
	rigTimer = null;
	if (rig) return rig;
	const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
	renderer.setPixelRatio(1);
	renderer.setSize(THUMB_W, THUMB_H, false);
	renderer.setClearColor(0x000000, 0);
	renderer.outputColorSpace = THREE.SRGBColorSpace;
	renderer.toneMapping = THREE.ACESFilmicToneMapping;
	renderer.toneMappingExposure = 1.12;
	const pmrem = new THREE.PMREMGenerator(renderer);
	const env = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
	rig = { renderer, env, pmrem };
	return rig;
}
function releaseRig() {
	if (rigTimer) clearTimeout(rigTimer);
	rigTimer = setTimeout(() => {
		if (!rig) return;
		rig.env.dispose();
		rig.pmrem.dispose();
		rig.renderer.dispose();
		rig.renderer.forceContextLoss();
		rig = null;
	}, 4000);
}

/** Copy an object already on screen by hand instead of with .clone(): that one
 *  round-trips userData through JSON, and the engine keeps whole materials in
 *  there. Geometry and materials stay shared, so the copy must not be disposed. */
function copyLive(src: THREE.Object3D): THREE.Object3D {
	const mesh = src as THREE.Mesh;
	const out: THREE.Object3D = mesh.isMesh
		? new THREE.Mesh(mesh.geometry, mesh.material)
		: new THREE.Group();
	out.position.copy(src.position);
	out.quaternion.copy(src.quaternion);
	out.scale.copy(src.scale);
	out.visible = src.visible;
	for (const c of src.children) out.add(copyLive(c));
	return out;
}

/** Copies of the imported models on screen, by node id. */
type LiveModels = Map<string, THREE.Object3D>;

/** Taken at the moment of saving. By the time the picture is drawn a different
 *  scene may be open, reusing the same ids for other things. */
function liveModels(engine: SceneEngine): LiveModels {
	const out: LiveModels = new Map();
	for (const node of docStore.doc.nodes) {
		if (!isImported(node)) continue;
		const obj = engine.threeObjects.get(node.id);
		if (obj && !obj.userData.isPlaceholder) out.set(node.id, copyLive(obj));
	}
	return out;
}

/** Build a throwaway copy of a document's objects. `live` supplies models the
 *  editor has already loaded, so a picture of the current scene doesn't parse
 *  the same GLB a second time. */
async function buildDocument(doc: PropsizeDoc, live: LiveModels | null) {
	const root = new THREE.Group();
	const objects = new Map<string, THREE.Object3D>();
	const materials = new Map<string, THREE.MeshStandardMaterial>();
	const templates = new Map<string, THREE.Object3D | null>();
	const cleanup: (() => void)[] = [];
	const images: THREE.Texture[] = [];

	const resolveTexture = (assetId: string) => {
		const s = doc.assets[assetId]?.source;
		return s?.type === 'embedded' ? s.dataUrl : s?.type === 'remote' ? s.url : null;
	};
	const materialFor = (id: string) => {
		const hit = materials.get(id);
		if (hit) return hit;
		const spec: MaterialSpec = doc.materials[id] ?? defaultMaterial();
		const mat = buildThreeMaterial(spec, false, resolveTexture);
		if (mat.map && spec.texture.type === 'image') images.push(mat.map);
		materials.set(id, mat);
		cleanup.push(() => {
			mat.map?.dispose();
			mat.dispose();
		});
		return mat;
	};
	const templateFor = async (assetId: string) => {
		if (templates.has(assetId)) return templates.get(assetId)!;
		const asset = doc.assets[assetId];
		let obj: THREE.Object3D | null = null;
		if (asset?.kind === 'model' && asset.source.type === 'embedded') {
			try {
				obj = (await importModel(dataUrlToFile(asset.source.dataUrl, asset.name, asset.format))).object;
				normalizeImport(obj);
				obj.position.set(0, 0, 0);
				obj.scale.set(1, 1, 1);
				const owned = obj;
				cleanup.push(() => disposeTree(owned));
			} catch (e) {
				console.warn('Gallery: could not load a model for its picture', asset.name, e);
			}
		}
		templates.set(assetId, obj);
		return obj;
	};
	const importedFor = async (node: ImportedNode): Promise<THREE.Object3D> => {
		const holder = new THREE.Group();
		const onScreen = live?.get(node.id);
		if (onScreen) {
			// The node's own transform goes on the holder below.
			onScreen.position.set(0, 0, 0);
			onScreen.quaternion.identity();
			onScreen.scale.set(1, 1, 1);
			holder.add(onScreen);
			return holder;
		}
		const tpl = await templateFor(node.assetId);
		if (!tpl) return holder;
		if (!node.part) holder.add(copyLive(tpl));
		else {
			const src = tpl.children.find((c) => c.name === node.part!.name) ?? tpl.children[node.part.index];
			if (src) {
				const inner = copyLive(src);
				inner.position.sub(new THREE.Vector3(node.part.center.x, node.part.center.y, node.part.center.z));
				holder.add(inner);
			}
		}
		if (node.materialOverride) {
			const mat = materialFor(node.materialOverride);
			holder.traverse((o) => {
				if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).material = mat;
			});
		}
		return holder;
	};

	for (const node of doc.nodes) {
		let obj: THREE.Object3D;
		if (isPrimitive(node)) {
			const geo = buildShape(node);
			cleanup.push(() => geo.dispose());
			obj = new THREE.Mesh(geo, materialFor(node.materialId));
		} else if (isAuthoredMesh(node)) {
			const src = doc.assets[node.assetId]?.source;
			const payload = src?.type === 'embedded' ? dataUrlToPayload(src.dataUrl) : null;
			if (payload) {
				const geo = payloadToGeometry(payload);
				cleanup.push(() => geo.dispose());
				obj = new THREE.Mesh(geo, materialFor(node.materialId));
			} else obj = new THREE.Group();
		} else if (isImported(node)) {
			obj = await importedFor(node);
		} else {
			obj = new THREE.Group();
		}
		const t = node.transform;
		obj.position.set(t.position.x, t.position.y, t.position.z);
		obj.rotation.set(D2R(t.rotation.x), D2R(t.rotation.y), D2R(t.rotation.z));
		obj.scale.set(t.scale.x, t.scale.y, t.scale.z);
		obj.visible = node.visible;
		objects.set(node.id, obj);
	}
	for (const node of doc.nodes) {
		const parent = node.parentId ? objects.get(node.parentId) : null;
		(parent ?? root).add(objects.get(node.id)!);
	}

	// Image maps arrive a moment after the material does. Wait for them, but not
	// forever: a picture missing one texture beats no picture.
	const deadline = Date.now() + 3000;
	while (images.some((t) => !t.image) && Date.now() < deadline) await new Promise((r) => setTimeout(r, 40));

	return { root, dispose: () => cleanup.forEach((fn) => fn()) };
}

let shadowTexture: THREE.CanvasTexture | null = null;
function contactShadow(): THREE.CanvasTexture {
	if (shadowTexture) return shadowTexture;
	const c = document.createElement('canvas');
	c.width = c.height = 128;
	const ctx = c.getContext('2d')!;
	const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
	g.addColorStop(0, 'rgba(0,0,0,0.55)');
	g.addColorStop(0.5, 'rgba(0,0,0,0.24)');
	g.addColorStop(1, 'rgba(0,0,0,0)');
	ctx.fillStyle = g;
	ctx.fillRect(0, 0, 128, 128);
	shadowTexture = new THREE.CanvasTexture(c);
	return shadowTexture;
}

/** Box around what's visible. Box3.setFromObject would count hidden parts. */
function visibleBounds(root: THREE.Object3D): THREE.Box3 {
	const box = new THREE.Box3();
	const b = new THREE.Box3();
	root.updateMatrixWorld(true);
	root.traverseVisible((o) => {
		const mesh = o as THREE.Mesh;
		if (!mesh.isMesh || !mesh.geometry) return;
		if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
		if (mesh.geometry.boundingBox) box.union(b.copy(mesh.geometry.boundingBox).applyMatrix4(mesh.matrixWorld));
	});
	return box;
}

/** Same angle, same light and same baseline every time, so a shelf of props
 *  reads as one set whatever they are. */
async function drawThumbnail(doc: PropsizeDoc, live: LiveModels | null): Promise<string> {
	const built = await buildDocument(doc, live);
	try {
		const box = visibleBounds(built.root);
		if (box.isEmpty() || !Number.isFinite(box.min.x)) return '';
		const { renderer, env } = acquireRig();
		const size = box.getSize(new THREE.Vector3());
		const centre = box.getCenter(new THREE.Vector3());

		const scene = new THREE.Scene();
		scene.environment = env;
		scene.environmentIntensity = 0.5;
		const key = new THREE.DirectionalLight(0xffe9cf, 2.3);
		key.position.set(3, 5, 2.4);
		const fill = new THREE.DirectionalLight(0x9fb6c9, 0.7);
		fill.position.set(-3.4, 1.6, -0.6);
		const rim = new THREE.DirectionalLight(0xe2a35f, 0.8);
		rim.position.set(-1.2, 2.6, -3.6);
		scene.add(new THREE.HemisphereLight(0xd9e2ea, 0x2a2320, 0.6), key, fill, rim, built.root);

		const foot = Math.max(size.x, size.z, 0.05) * 1.55;
		const shadowGeo = new THREE.PlaneGeometry(1, 1);
		const shadowMat = new THREE.MeshBasicMaterial({ map: contactShadow(), transparent: true, depthWrite: false });
		const shadow = new THREE.Mesh(shadowGeo, shadowMat);
		shadow.rotation.x = -Math.PI / 2;
		shadow.scale.set(foot, foot, 1);
		shadow.position.set(centre.x, box.min.y - 0.002 * foot, centre.z);
		scene.add(shadow);

		// Fit by the box's own corners rather than its bounding sphere: a sphere
		// leaves a flat prop tiny and floating in the middle of its card.
		const camera = new THREE.PerspectiveCamera(26, THUMB_W / THUMB_H, 0.01, 1000);
		const az = D2R(36);
		const el = D2R(21);
		const toCam = new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el));
		const right = new THREE.Vector3(Math.cos(az), 0, -Math.sin(az));
		const up = new THREE.Vector3().crossVectors(toCam, right);
		const corners = Array.from(
			{ length: 8 },
			(_, i) =>
				new THREE.Vector3(
					i & 1 ? box.max.x : box.min.x,
					i & 2 ? box.max.y : box.min.y,
					i & 4 ? box.max.z : box.min.z
				)
		);
		const tanV = Math.tan(D2R(camera.fov) / 2) * 0.86;
		const tanH = Math.tan(D2R(camera.fov) / 2) * camera.aspect * 0.86;
		let dist = 0;
		for (const c of corners) {
			const p = c.clone().sub(centre);
			const depth = p.dot(toCam);
			dist = Math.max(dist, depth + Math.abs(p.dot(up)) / tanV, depth + Math.abs(p.dot(right)) / tanH);
		}
		camera.position.copy(centre).addScaledVector(toCam, dist);
		camera.near = Math.max(0.001, dist / 100);
		camera.far = dist * 20;
		camera.lookAt(centre);
		camera.updateMatrixWorld(true);
		camera.updateProjectionMatrix();
		// Slide the image (not the camera) until the lowest corner meets the shelf,
		// which keeps the perspective identical across cards.
		const lowest = Math.min(...corners.map((c) => c.clone().project(camera).y));
		camera.projectionMatrix.elements[9] -= THUMB_FLOOR - lowest;
		camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();

		renderer.render(scene, camera);
		const url = renderer.domElement.toDataURL('image/webp', 0.88);
		shadowGeo.dispose();
		shadowMat.dispose();
		scene.remove(built.root);
		return url;
	} finally {
		built.dispose();
		if (rig) releaseRig();
	}
}

/** One picture at a time, so filling a big gallery never stacks up renders. */
let thumbQueue: Promise<unknown> = Promise.resolve();
function thumbnail(doc: PropsizeDoc, live: LiveModels | null = null): Promise<string> {
	const job = thumbQueue.then(async () => {
		try {
			return await drawThumbnail(doc, live);
		} catch (e) {
			console.warn('Gallery: could not draw a picture', e);
			return '';
		} finally {
			// Let the page breathe between pictures.
			await new Promise((r) => setTimeout(r, 0));
		}
	});
	thumbQueue = job;
	return job;
}

// ---- old localStorage slots ----------------------------------------------------
const LEGACY_KEYS = ['propsize:slot1', 'propsize:slot2', 'propsize:session'];
const LEGACY_FLAG = 'propsize:gallery-legacy';
type LegacySave = { savedAt: number; json: string };

function readLegacySaves(): LegacySave[] {
	const out: LegacySave[] = [];
	const seen = new Set<string>();
	for (const key of LEGACY_KEYS) {
		const raw = readLocal(key);
		if (!raw) continue;
		try {
			const parsed = JSON.parse(raw);
			const bare = Array.isArray(parsed?.nodes);
			const json = bare ? raw : parsed?.project ? JSON.stringify(parsed.project) : null;
			if (!json || seen.has(json)) continue;
			if (!(bare ? parsed : parsed.project).nodes?.length) continue;
			seen.add(json);
			out.push({ savedAt: bare ? 0 : Number(parsed.savedAt) || 0, json });
		} catch {
			/* unreadable, so there is nothing to bring in */
		}
	}
	return out;
}

// ---- store ----------------------------------------------------------------------
const CURRENT_KEY = 'propsize:gallery-current';
const DRAFT_KEY = 'propsize:draft-name';

class GalleryStore {
	/** Raw, replaced wholesale: these carry pictures, and nothing needs to watch
	 *  a single field of a single card. */
	props = $state.raw<PropMeta[]>([]);
	collections = $state.raw<Collection[]>([]);
	examples = $state.raw<Example[]>([]);
	ready = $state(false);
	/** Set when the browser refuses storage (some private windows do). */
	unavailable = $state(false);
	/** What's happening right now, in words, for anything slow enough to notice. */
	busy = $state<string | null>(null);

	currentPropId = $state<string | null>(null);
	/** The name given to a scene that hasn't been saved to the gallery yet. */
	#draftName = $state('');
	/** Fingerprint of the scene when it was last saved or opened. */
	#baseline = $state<string | null>(null);
	#fingerprint = $derived.by(() => fingerprint(docStore.doc));

	/** Older saves still sitting in localStorage, waiting to be brought in. */
	legacyCount = $state(0);
	legacyDismissed = $state(false);

	#init: Promise<void> | null = null;
	#knownDoc: PropsizeDoc | null = null;
	#ownDoc: PropsizeDoc | null = null;
	#sawFirstLoad = false;
	#thumbsTried = new Set<string>();

	get current(): PropMeta | null {
		return this.props.find((p) => p.id === this.currentPropId) ?? null;
	}

	/** What the open file is called, saved or not. */
	get title(): string {
		return this.current?.name ?? (this.#draftName || this.suggestName());
	}
	setTitle(name: string) {
		const clean = name.trim();
		if (!clean || clean === this.title) return;
		if (this.current) void this.rename(this.current.id, clean);
		else this.#nameDraft(clean);
	}
	#nameDraft(name: string) {
		this.#draftName = name;
		writeLocal(DRAFT_KEY, name);
	}

	/** True when leaving this scene would lose something. */
	get hasUnsavedChanges(): boolean {
		const doc = docStore.doc;
		if (!doc.nodes.length) return false;
		if (this.#baseline !== null && this.#baseline === this.#fingerprint) return false;
		return !isUntouchedStarter(doc);
	}

	countIn(collectionId: string): number {
		return this.props.filter((p) => p.collectionIds.includes(collectionId)).length;
	}

	// ---- startup ------------------------------------------------------------
	/** Safe to call from every component that uses the gallery. */
	init(): Promise<void> {
		this.#init ??= this.#start();
		return this.#init;
	}

	async #start() {
		try {
			const saved = JSON.parse(readLocal(CURRENT_KEY) ?? 'null');
			if (saved && typeof saved.id === 'string') {
				this.currentPropId = saved.id;
				this.#baseline = typeof saved.baseline === 'string' ? saved.baseline : null;
			}
		} catch {
			/* start detached */
		}
		this.#draftName = readLocal(DRAFT_KEY) ?? '';
		this.legacyDismissed = readLocal(LEGACY_FLAG) === 'dismissed';
		this.legacyCount = readLocal(LEGACY_FLAG) === 'imported' ? 0 : readLegacySaves().length;
		this.#watchForOtherDocuments();

		try {
			const [props, collections] = await Promise.all([
				readAll<PropMeta>('props'),
				readAll<Collection>('collections')
			]);
			this.props = props;
			this.collections = collections.sort((a, b) => a.order - b.order);
			if (this.currentPropId && !this.current) this.detach();
		} catch (e) {
			console.error('Gallery: storage is not available', e);
			this.unavailable = true;
		}
		this.ready = true;
	}

	/**
	 * Notice when something other than the gallery puts a different document on
	 * screen (Import JSON, a ?sample= link). Without this the gallery would go on
	 * believing the old prop is open, and the next Save would write a stranger
	 * over it. Undo and redo also replace the document, but always leave history
	 * behind them; a fresh load clears it.
	 */
	#watchForOtherDocuments() {
		this.#knownDoc = docStore.doc;
		$effect.root(() => {
			$effect(() => {
				const doc = docStore.doc;
				untrack(() => {
					const prev = this.#knownDoc;
					this.#knownDoc = doc;
					if (!prev || prev === doc || doc === this.#ownDoc) return;
					if (docStore.canUndo || docStore.canRedo) return;
					const first = !this.#sawFirstLoad && !prev.nodes.length;
					this.#sawFirstLoad = true;
					const sample = new URLSearchParams(location.search).has('sample');
					// The first load of a visit is the autosave coming back, which is
					// the same scene the remembered prop was left in.
					if (first && !sample) return;
					this.detach();
					// An example nobody has touched yet isn't work worth asking about.
					if (first && sample) this.#baseline = this.#fingerprint;
				});
			});
		});
	}

	/** The scene on screen belongs to no saved prop. */
	detach() {
		this.currentPropId = null;
		this.#baseline = null;
		this.#nameDraft('');
		this.#rememberCurrent();
	}

	#attach(id: string | null, baseline: string) {
		this.currentPropId = id;
		this.#baseline = baseline;
		this.#nameDraft('');
		this.#rememberCurrent();
	}

	#rememberCurrent() {
		writeLocal(
			CURRENT_KEY,
			this.currentPropId ? JSON.stringify({ id: this.currentPropId, baseline: this.#baseline }) : 'null'
		);
	}

	#fail(e: unknown, what: string): null {
		console.error('Gallery:', what, e);
		const full = e instanceof DOMException && e.name === 'QuotaExceededError';
		editorStore.toast(
			full
				? 'This browser is out of storage space. Delete a few props, or use Export to keep this one as a file.'
				: `${what}. Use Export to keep a copy as a file.`
		);
		return null;
	}

	// ---- saving ----------------------------------------------------------------
	/** Follows on from the prop that's open, or uses the name typed at the top, or
	 *  takes the name of the scene's one object, or falls back to "Untitled". Numbered when the name is in use. */
	suggestName(): string {
		const roots = docStore.children(null);
		const only = roots.length === 1 ? roots[0].name.trim() : '';
		const plain = only.replace(/ \d+$/, '');
		const generic = !only || plain === 'Group' || Object.values(GEO_DEFS).some((d) => d.label === plain);
		const base = this.current?.name.replace(/ \d+$/, '') ?? (this.#draftName || (generic ? 'Untitled' : only));
		const taken = new Set(this.props.map((p) => p.name));
		let name = base;
		for (let n = 2; taken.has(name); n++) name = `${base} ${n}`;
		return name;
	}

	async saveAsNew(engine: SceneEngine, name?: string, collectionId?: string | null): Promise<PropMeta | null> {
		await this.init();
		if (!docStore.doc.nodes.length) {
			editorStore.toast('There is nothing in the scene to save yet');
			return null;
		}
		const now = Date.now();
		const meta: PropMeta = {
			id: uid('p'),
			name: name?.trim() || this.suggestName(),
			collectionIds: collectionId ? [collectionId] : [],
			createdAt: now,
			updatedAt: now,
			thumbnail: '',
			nodeCount: docStore.doc.nodes.length,
			starred: false
		};
		return this.#commitScene(engine, meta);
	}

	/** Save over the prop that's open, or make a new one when none is. */
	async save(engine: SceneEngine): Promise<PropMeta | null> {
		await this.init();
		const open = this.current;
		if (!open) return this.saveAsNew(engine);
		if (!docStore.doc.nodes.length) {
			editorStore.toast(`The scene is empty, so ${open.name} was left as it is`);
			return null;
		}
		if (await this.#looksLikeAnotherScene(open.id)) {
			const choice = await editorStore.prompt({
				title: `Replace ${open.name}?`,
				body: `The scene on screen has almost nothing in common with the saved ${open.name}.`,
				choices: [
					{ label: 'Save as a new prop', value: 'new', primary: true },
					{ label: `Replace ${open.name}`, value: 'replace', danger: true },
					{ label: 'Cancel', value: 'cancel' }
				]
			});
			if (choice === 'new') return this.saveAsNew(engine);
			if (choice !== 'replace') return null;
		}
		return this.#commitScene(engine, {
			...open,
			updatedAt: Date.now(),
			nodeCount: docStore.doc.nodes.length
		});
	}

	#committing = false;
	async #commitScene(engine: SceneEngine, meta: PropMeta): Promise<PropMeta | null> {
		// A double click on Save must not leave two copies behind.
		if (this.#committing) return null;
		this.#committing = true;
		// Everything that describes the scene is read before the first await, so an
		// edit made while the save is in flight still counts as unsaved.
		docStore.keepLook();
		const json = JSON.stringify(docStore.doc);
		const print = this.#fingerprint;
		const live = liveModels(engine);
		try {
			await write(['props', 'docs'], (get) => {
				get('props').put(meta);
				get('docs').put(json, meta.id);
			});
		} catch (e) {
			return this.#fail(e, 'Could not save');
		} finally {
			this.#committing = false;
		}
		this.#putLocal(meta);
		this.#attach(meta.id, print);
		// Ask the browser not to clear this under storage pressure. It may say no;
		// the save itself has already succeeded.
		void navigator.storage?.persist?.().catch(() => false);
		// The picture comes after the save is safe, and never holds it up.
		void this.#drawFor(meta.id, json, live);
		return meta;
	}

	async #drawFor(id: string, json: string, live: LiveModels | null) {
		const doc = normalizeDoc(JSON.parse(json))?.doc;
		if (!doc) return;
		const url = await thumbnail(doc, live);
		if (url) await this.#patch([id], () => ({ thumbnail: url }));
	}

	/** Two documents can share ids ("n1") without sharing anything else, so this
	 *  compares id and name together. */
	async #looksLikeAnotherScene(id: string): Promise<boolean> {
		try {
			const json = await readOne<string>('docs', id);
			const saved: { id: string; name: string }[] = json ? JSON.parse(json).nodes : [];
			if (saved.length < 3) return false;
			const here = new Map(docStore.doc.nodes.map((n) => [n.id, n.name]));
			const shared = saved.filter((n) => here.get(n.id) === n.name).length;
			return shared / saved.length < 0.2;
		} catch {
			return false;
		}
	}

	// ---- opening ----------------------------------------------------------------
	/** Offer to keep the scene on screen before something replaces it. False means
	 *  the user changed their mind, or the save failed, so nothing should happen. */
	async #keepCurrentScene(engine: SceneEngine): Promise<boolean> {
		if (!this.hasUnsavedChanges) return true;
		const open = this.current;
		const choice = await editorStore.prompt({
			title: open ? `Save your changes to ${open.name}?` : 'Save the scene you have open?',
			body: open
				? 'You have changed it since you last saved.'
				: 'It is not in your gallery yet. If you skip saving, it is gone once the next one opens.',
			choices: [
				{ label: open ? 'Save changes' : 'Save to gallery', value: 'save', primary: true },
				...(open ? [{ label: 'Save as a new prop', value: 'new' }] : []),
				{ label: "Don't save", value: 'drop', danger: true },
				{ label: 'Cancel', value: 'cancel' }
			]
		});
		if (choice === 'drop') return true;
		if (choice === 'save') return !!(await this.save(engine));
		if (choice === 'new') return !!(await this.saveAsNew(engine));
		return false;
	}

	#install(json: string, engine: SceneEngine, id: string | null): boolean {
		if (!loadProjectFromJSON(json)) return false;
		this.#ownDoc = docStore.doc;
		this.#attach(id, this.#fingerprint);
		engine.resetSceneObjects();
		// Build now instead of next frame, so there's something to frame up.
		engine.syncScene();
		engine.focusOnSelection();
		return true;
	}

	async #read(ref: PropRef): Promise<{ name: string; json: string } | null> {
		try {
			if (ref.kind === 'prop') {
				const json = await readOne<string>('docs', ref.id);
				const meta = this.props.find((p) => p.id === ref.id);
				return json && meta ? { name: meta.name, json } : null;
			}
			const res = await fetch(`/showcase/models/${ref.slug}.json`);
			if (!res.ok) return null;
			const ex = this.examples.find((e) => e.slug === ref.slug);
			return { name: ex?.name ?? ref.slug, json: await res.text() };
		} catch (e) {
			console.error('Gallery: could not read', ref, e);
			return null;
		}
	}

	/** Put a prop or an example on screen. Resolves false when it didn't happen. */
	async open(ref: PropRef, engine: SceneEngine): Promise<boolean> {
		// Already open: going back to it is all that was asked for. Reloading the
		// saved copy here would quietly throw away whatever changed since.
		if (ref.kind === 'prop' && ref.id === this.currentPropId) return true;
		if (!(await this.#keepCurrentScene(engine))) return false;
		this.busy = 'Opening…';
		try {
			const got = await this.#read(ref);
			if (!got || !this.#install(got.json, engine, ref.kind === 'prop' ? ref.id : null)) {
				editorStore.toast('That one could not be opened');
				return false;
			}
			editorStore.toast(
				ref.kind === 'prop' ? `Opened ${got.name}` : `Opened ${got.name}. Saving keeps your own copy.`
			);
			return true;
		} finally {
			this.busy = null;
		}
	}

	/** Go back to the automatic copy. It follows whatever is on screen, so it
	 *  still belongs to the prop that's open. */
	recoverAutosave(engine: SceneEngine): boolean {
		if (!loadAutosave()) return false;
		this.#ownDoc = docStore.doc;
		engine.resetSceneObjects();
		return true;
	}

	async newScene(engine: SceneEngine): Promise<boolean> {
		if (!(await this.#keepCurrentScene(engine))) return false;
		newProject();
		this.#ownDoc = docStore.doc;
		this.detach();
		engine.resetSceneObjects();
		return true;
	}

	// ---- adding to the scene on screen ---------------------------------------------
	/** Bring props into the current scene, each as a group, standing beside what's
	 *  already there. One undo step however many there are. */
	async addToScene(refs: PropRef[], engine: SceneEngine): Promise<boolean> {
		const incoming: { name: string; doc: PropsizeDoc }[] = [];
		this.busy = 'Adding…';
		try {
			for (const ref of refs) {
				const got = await this.#read(ref);
				const doc = got ? normalizeDoc(JSON.parse(got.json))?.doc : null;
				if (got && doc?.nodes.length) incoming.push({ name: got.name, doc });
			}
		} finally {
			this.busy = null;
		}
		if (!incoming.length) {
			editorStore.toast('There was nothing to add');
			return false;
		}
		docStore.mark(null);
		const added: string[] = [];
		for (const { name, doc } of incoming) {
			engine.syncScene();
			const before = new THREE.Box3().setFromObject(engine.sceneRoot);
			const rootId = this.#merge(name, doc);
			engine.syncScene();
			const obj = engine.threeObjects.get(rootId);
			const node = docStore.node(rootId);
			if (obj && node && !before.isEmpty()) {
				obj.updateWorldMatrix(true, true);
				const box = new THREE.Box3().setFromObject(obj);
				if (!box.isEmpty()) {
					const gap = Math.max(0.5, (box.max.x - box.min.x) * 0.15);
					node.transform.position.x = round3(node.transform.position.x + before.max.x + gap - box.min.x);
				}
			}
			added.push(rootId);
		}
		engine.syncScene();
		engine.setSelection(added);
		engine.focusOnSelection();
		editorStore.toast(
			incoming.length === 1 ? `Added ${incoming[0].name} to your scene` : `Added ${incoming.length} props to your scene`
		);
		return true;
	}

	/** Copy a document's contents in under fresh ids. Copies that were linked to
	 *  each other stay linked to each other, and to nothing already here. */
	#merge(name: string, doc: PropsizeDoc): string {
		const taken = new Set<string>([
			...docStore.doc.nodes.map((n) => n.id),
			...docStore.doc.nodes.flatMap((n) => (n.dataLink ? [n.dataLink] : [])),
			...Object.keys(docStore.doc.materials),
			...Object.keys(docStore.doc.assets)
		]);
		const fresh = (prefix: string) => {
			let id = docStore.newId(prefix);
			while (taken.has(id)) id = docStore.newId(prefix);
			taken.add(id);
			return id;
		};
		const mapper = (prefix: (old: string) => string) => {
			const m = new Map<string, string>();
			return (old: string) => {
				let id = m.get(old);
				if (!id) m.set(old, (id = fresh(prefix(old))));
				return id;
			};
		};
		const nodeId = mapper(() => 'n');
		const linkId = mapper(() => 'link');
		const assetId = mapper((old) => {
			const kind = doc.assets[old]?.kind;
			return kind === 'texture' ? 'tex' : kind === 'mesh' ? 'mesh' : 'a';
		});
		const usedAssets = new Set<string>();
		const useAsset = (old: string) => {
			usedAssets.add(old);
			return assetId(old);
		};
		const materials = new Map<string, string>();
		const useMaterial = (old: string) => {
			const hit = materials.get(old);
			if (hit) return hit;
			const id = fresh('m');
			materials.set(old, id);
			const spec = structuredClone(doc.materials[old] ?? defaultMaterial());
			if (spec.texture.assetId) spec.texture.assetId = useAsset(spec.texture.assetId);
			docStore.doc.materials[id] = spec;
			return id;
		};

		// A prop that is already one group comes in as that group; anything looser
		// gets one wrapped around it, so it always moves as a single thing.
		const roots = doc.nodes.filter((n) => !n.parentId);
		let wrapper: GroupNode | null = null;
		if (roots.length !== 1 || !isGroup(roots[0])) {
			wrapper = {
				id: fresh('n'),
				parentId: null,
				name,
				kind: 'group',
				visible: true,
				locked: false,
				dataLink: null,
				transform: defaultTransform()
			};
		}

		const nodes: SceneNode[] = wrapper ? [wrapper] : [];
		for (const src of doc.nodes) {
			const n = structuredClone(src) as SceneNode;
			n.id = nodeId(src.id);
			n.parentId = src.parentId ? nodeId(src.parentId) : (wrapper?.id ?? null);
			if (src.dataLink) n.dataLink = linkId(src.dataLink);
			if (isPrimitive(n)) n.materialId = useMaterial(n.materialId);
			else if (isAuthoredMesh(n)) {
				n.materialId = useMaterial(n.materialId);
				n.assetId = useAsset(n.assetId);
			} else if (isImported(n)) {
				n.assetId = useAsset(n.assetId);
				if (n.materialOverride) n.materialOverride = useMaterial(n.materialOverride);
			}
			nodes.push(n);
		}
		for (const old of usedAssets) {
			const a = doc.assets[old];
			if (a) docStore.doc.assets[assetId(old)] = { ...a, id: assetId(old) };
		}
		docStore.doc.nodes.push(...nodes);
		return wrapper ? wrapper.id : nodeId(roots[0].id);
	}

	// ---- editing the records ----------------------------------------------------------
	#putLocal(meta: PropMeta) {
		const i = this.props.findIndex((p) => p.id === meta.id);
		this.props = i < 0 ? [...this.props, meta] : this.props.map((p) => (p.id === meta.id ? meta : p));
	}

	/** Change some fields on some props, on screen first and then on disk. */
	async #patch(ids: string[], change: (p: PropMeta) => Partial<PropMeta>) {
		const want = new Set(ids);
		const changed: PropMeta[] = [];
		this.props = this.props.map((p) => {
			if (!want.has(p.id)) return p;
			const next = { ...p, ...change(p) };
			changed.push(next);
			return next;
		});
		if (!changed.length) return;
		try {
			await write(['props'], (get) => changed.forEach((p) => get('props').put(p)));
		} catch (e) {
			this.#fail(e, 'That change could not be stored');
		}
	}

	async rename(id: string, name: string) {
		const clean = name.trim();
		const p = this.props.find((x) => x.id === id);
		if (!p || !clean || clean === p.name) return;
		await this.#patch([id], () => ({ name: clean }));
	}

	/** Stars everything, unless it's all starred already. */
	async toggleStar(ids: string[]) {
		const all = this.props.filter((p) => ids.includes(p.id)).every((p) => p.starred);
		await this.#patch(ids, () => ({ starred: !all }));
	}

	async star(ids: string[]) {
		await this.#patch(ids, () => ({ starred: true }));
	}

	async duplicate(ids: string[]): Promise<string[]> {
		const made: { meta: PropMeta; json: string }[] = [];
		const taken = new Set(this.props.map((p) => p.name));
		try {
			for (const id of ids) {
				const src = this.props.find((p) => p.id === id);
				const json = await readOne<string>('docs', id);
				if (!src || !json) continue;
				let name = `${src.name} copy`;
				for (let n = 2; taken.has(name); n++) name = `${src.name} copy ${n}`;
				taken.add(name);
				const now = Date.now();
				made.push({ json, meta: { ...src, id: uid('p'), name, createdAt: now, updatedAt: now, starred: false } });
			}
			await write(['props', 'docs'], (get) => {
				for (const m of made) {
					get('props').put(m.meta);
					get('docs').put(m.json, m.meta.id);
				}
			});
		} catch (e) {
			this.#fail(e, 'Could not make a copy');
			return [];
		}
		this.props = [...this.props, ...made.map((m) => m.meta)];
		return made.map((m) => m.meta.id);
	}

	/** Deletes right away and offers it back, instead of asking first. */
	async remove(ids: string[]) {
		const gone = this.props.filter((p) => ids.includes(p.id));
		if (!gone.length) return;
		const docs = new Map<string, string>();
		try {
			for (const p of gone) {
				const json = await readOne<string>('docs', p.id);
				if (json) docs.set(p.id, json);
			}
			await write(['props', 'docs'], (get) => {
				for (const p of gone) {
					get('props').delete(p.id);
					get('docs').delete(p.id);
				}
			});
		} catch (e) {
			this.#fail(e, 'Could not delete');
			return;
		}
		const wasOpen = gone.find((p) => p.id === this.currentPropId) ?? null;
		const baseline = this.#baseline;
		this.props = this.props.filter((p) => !ids.includes(p.id));
		// The scene itself stays on screen; it just isn't saved anywhere now.
		if (wasOpen) this.detach();
		const what = gone.length === 1 ? gone[0].name : plural(gone.length, 'prop');
		editorStore.toast(`Deleted ${what}`, {
			label: 'Undo',
			run: () => {
				void (async () => {
					try {
						await write(['props', 'docs'], (get) => {
							for (const p of gone) {
								get('props').put(p);
								const json = docs.get(p.id);
								if (json) get('docs').put(json, p.id);
							}
						});
					} catch (e) {
						this.#fail(e, `Could not bring back ${what}`);
						return;
					}
					this.props = [...this.props, ...gone];
					if (wasOpen && !this.currentPropId && baseline) this.#attach(wasOpen.id, baseline);
					editorStore.toast(`${what} ${gone.length === 1 ? 'is' : 'are'} back`);
				})();
			}
		});
	}

	// ---- collections ---------------------------------------------------------------------
	/** Put props in a collection. `from` is the collection they're being moved out
	 *  of, when there is one; without it they keep whatever they were in. Passing
	 *  null for `to` takes them out of every collection. */
	async sortInto(ids: string[], to: string | null, from: string | null = null) {
		const before = new Map(
			this.props.filter((p) => ids.includes(p.id)).map((p) => [p.id, p.collectionIds] as const)
		);
		if (!before.size) return;
		await this.#patch(ids, (p) => ({
			collectionIds: to ? [...new Set([...p.collectionIds.filter((c) => c !== from), to])] : []
		}));
		const changed = this.props.some((p) => {
			const old = before.get(p.id);
			return old && (old.length !== p.collectionIds.length || old.some((c) => !p.collectionIds.includes(c)));
		});
		if (!changed) return;
		const what = before.size === 1 ? this.props.find((p) => before.has(p.id))!.name : plural(before.size, 'prop');
		const where = to ? this.collections.find((c) => c.id === to)?.name : null;
		editorStore.toast(where ? `Put ${what} in ${where}` : `Took ${what} out of every collection`, {
			label: 'Undo',
			run: () => void this.#patch([...before.keys()], (p) => ({ collectionIds: before.get(p.id)! }))
		});
	}

	async takeOut(ids: string[], collectionId: string) {
		await this.#patch(ids, (p) => ({ collectionIds: p.collectionIds.filter((c) => c !== collectionId) }));
	}

	async createCollection(name = 'New collection'): Promise<Collection | null> {
		const used = new Set(this.collections.map((c) => c.color));
		const color =
			COLLECTION_COLORS.find((c) => !used.has(c.value))?.value ??
			COLLECTION_COLORS[this.collections.length % COLLECTION_COLORS.length].value;
		const order = this.collections.reduce((m, c) => Math.max(m, c.order), 0) + 1;
		const made: Collection = { id: uid('c'), name, color, order };
		return (await this.#storeCollections([...this.collections, made])) ? made : null;
	}

	async updateCollection(id: string, change: { name?: string; color?: string }) {
		const name = change.name?.trim();
		await this.#storeCollections(
			this.collections.map((c) =>
				c.id === id ? { ...c, ...(name ? { name } : {}), ...(change.color ? { color: change.color } : {}) } : c
			)
		);
	}

	/** Move a collection so it sits at `index` in the list. */
	async reorderCollection(id: string, index: number) {
		const list = this.collections.filter((c) => c.id !== id);
		const moving = this.collections.find((c) => c.id === id);
		if (!moving) return;
		list.splice(Math.max(0, Math.min(list.length, index)), 0, moving);
		await this.#storeCollections(list.map((c, i) => ({ ...c, order: i + 1 })));
	}

	/** Only the label goes. The props in it stay in the gallery. */
	async removeCollection(id: string) {
		const col = this.collections.find((c) => c.id === id);
		if (!col) return;
		const members = this.props.filter((p) => p.collectionIds.includes(id)).map((p) => p.id);
		await this.takeOut(members, id);
		if (!(await this.#storeCollections(this.collections.filter((c) => c.id !== id), id))) return;
		editorStore.toast(
			members.length ? `Removed ${col.name}. Its props are still in your gallery.` : `Removed ${col.name}`,
			{
				label: 'Undo',
				run: () => {
					void (async () => {
						await this.#storeCollections([...this.collections, col]);
						await this.#patch(members, (p) => ({ collectionIds: [...new Set([...p.collectionIds, id])] }));
					})();
				}
			}
		);
	}

	async #storeCollections(next: Collection[], dropped?: string): Promise<boolean> {
		const prev = this.collections;
		this.collections = [...next].sort((a, b) => a.order - b.order);
		try {
			await write(['collections'], (get) => {
				if (dropped) get('collections').delete(dropped);
				next.forEach((c) => get('collections').put(c));
			});
			return true;
		} catch (e) {
			this.collections = prev;
			this.#fail(e, 'Collections could not be stored');
			return false;
		}
	}

	// ---- examples -------------------------------------------------------------------------
	#examplesLoad: Promise<void> | null = null;
	loadExamples(): Promise<void> {
		this.#examplesLoad ??= (async () => {
			const res = await fetch('/showcase/models/index.json');
			if (!res.ok) throw new Error(`examples: ${res.status}`);
			const list = (await res.json()) as { slug: string; name: string; parts: number }[];
			this.examples = list.map((e) => ({ ...e, thumbnail: '' }));
			void this.#drawExamples();
		})().catch((e) => {
			console.error('Gallery: could not load the examples', e);
			this.#examplesLoad = null; // so coming back to the view tries again
		});
		return this.#examplesLoad;
	}

	async #drawExamples() {
		for (const { slug } of this.examples) {
			const key = `thumb${THUMB_VERSION}:${slug}`;
			let url = this.unavailable ? null : await readOne<string>('kv', key).catch(() => null);
			if (!url) {
				const got = await this.#read({ kind: 'example', slug });
				const doc = got ? normalizeDoc(JSON.parse(got.json))?.doc : null;
				url = doc ? await thumbnail(doc) : '';
				if (url && !this.unavailable) {
					const keep = url;
					await write(['kv'], (get) => get('kv').put(keep, key)).catch(() => {});
				}
			}
			const done = url;
			if (done) this.examples = this.examples.map((e) => (e.slug === slug ? { ...e, thumbnail: done } : e));
		}
	}

	/** Draw any missing pictures, one after another, in the background. */
	async fillThumbnails() {
		await this.init();
		for (const p of this.props) {
			if (p.thumbnail || this.#thumbsTried.has(p.id)) continue;
			this.#thumbsTried.add(p.id);
			const json = await readOne<string>('docs', p.id).catch(() => null);
			if (json) await this.#drawFor(p.id, json, null);
		}
	}

	// ---- older saves --------------------------------------------------------------------------
	dismissLegacy() {
		this.legacyDismissed = true;
		writeLocal(LEGACY_FLAG, 'dismissed');
	}

	/** Copy the old numbered saves in. The originals are left where they were. */
	async importLegacy(): Promise<number> {
		await this.init();
		const saves = readLegacySaves();
		const rows: { meta: PropMeta; json: string }[] = [];
		for (const s of saves) {
			const doc = normalizeDoc(JSON.parse(s.json))?.doc;
			if (!doc?.nodes.length) continue;
			const roots = doc.nodes.filter((n) => !n.parentId);
			const when = s.savedAt || Date.now();
			rows.push({
				json: JSON.stringify(doc),
				meta: {
					id: uid('p'),
					name: roots.length === 1 ? roots[0].name : `Older save ${rows.length + 1}`,
					collectionIds: [],
					createdAt: when,
					updatedAt: when,
					thumbnail: '',
					nodeCount: doc.nodes.length,
					starred: false
				}
			});
		}
		try {
			await write(['props', 'docs'], (get) => {
				for (const r of rows) {
					get('props').put(r.meta);
					get('docs').put(r.json, r.meta.id);
				}
			});
		} catch (e) {
			this.#fail(e, 'Could not bring in the older saves');
			return 0;
		}
		this.props = [...this.props, ...rows.map((r) => r.meta)];
		this.legacyCount = 0;
		writeLocal(LEGACY_FLAG, 'imported');
		editorStore.toast(`Brought in ${plural(rows.length, 'older save')}`);
		void this.fillThumbnails();
		return rows.length;
	}
}

export const galleryStore = new GalleryStore();
