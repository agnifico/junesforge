/**
 * Everything that leaves Propsize as a file: 3D formats, the companion GLB the
 * code emitters point at, and a picture of the current view.
 *
 * Nothing here clones what's on screen. The live scene carries editor state
 * that must never reach a file (the wireframe toggle, selection helpers), so exports are rebuilt from the document: shapes from
 * their own parameters, colours from the material specs. The one exception is
 * an imported model, whose geometry only exists in the live scene; it is copied
 * mesh by mesh, with the file's own materials.
 *
 * The three.js exporters are loaded on demand, so opening the editor doesn't
 * pay for them.
 */
import * as THREE from 'three';
import { docStore } from './document.svelte';
import { buildShape, shapeKey } from './geometry';
import { buildThreeMaterial, defaultMaterial } from './materials';
import { dataUrlToPayload, payloadToGeometry } from './mesh-geom';
import type { SceneEngine } from './scene-engine.svelte';
import type { ImportedNode, MaterialSpec, SceneNode } from './types';
import { isAuthoredMesh, isImported, isPrimitive } from './types';
import { D2R } from './utils';

export type ExportScope = 'all' | 'selection';
export type ExportFormat = 'glb' | 'gltf' | 'obj' | 'stl' | 'ply' | 'usdz';

export const EXPORT_FORMATS: { id: ExportFormat; label: string; use: string }[] = [
	{ id: 'glb', label: 'GLB', use: 'Web, Blender, Unity, Godot. Colours and images included.' },
	{ id: 'usdz', label: 'USDZ', use: 'Opens in 3D and AR on iPhone, iPad and Mac.' },
	{ id: 'stl', label: 'STL', use: '3D printing. Shape only, no colours.' },
	{ id: 'obj', label: 'OBJ', use: 'Older 3D apps. A zip with the colours alongside.' },
	{ id: 'ply', label: 'PLY', use: 'Scanning and point tools. Plain colours, no images.' },
	{ id: 'gltf', label: 'glTF', use: 'Same as GLB, but as readable text.' }
];

/** STL files carry no units and slicers read them as millimetres, so the person
 *  has to say how big one Propsize unit should come out. */
export const STL_UNITS: { value: string; label: string; mm: number }[] = [
	{ value: 'mm', label: '1 mm', mm: 1 },
	{ value: 'cm', label: '1 cm', mm: 10 },
	{ value: 'dm', label: '10 cm', mm: 100 },
	{ value: 'm', label: '1 m', mm: 1000 }
];

// ---- what to export ---------------------------------------------------------

/**
 * One document node that made it into the export. `bare` marks a parent that
 * wasn't picked but has to come along as an empty group, because its transform
 * is part of where the picked object sits. Keeping the chain, rather than
 * flattening it into one transform, is exact even when a stretched group holds
 * a rotated child.
 */
export type ExportNode = { node: SceneNode; bare: boolean; children: ExportNode[] };

export function exportTree(scope: ExportScope): ExportNode[] {
	const wanted =
		scope === 'selection' ? new Set(docStore.selectionRoots().map((n) => n.id)) : null;
	const visit = (node: SceneNode, inside: boolean): ExportNode | null => {
		if (!node.visible) return null;
		const picked = inside || !wanted || wanted.has(node.id);
		const children = docStore
			.children(node.id)
			.map((c) => visit(c, picked))
			.filter((c): c is ExportNode => !!c);
		if (!picked && !children.length) return null;
		return { node, bare: !picked, children };
	};
	return docStore
		.children(null)
		.map((n) => visit(n, false))
		.filter((n): n is ExportNode => !!n);
}

export function walkTree(tree: ExportNode[], fn: (entry: ExportNode) => void) {
	for (const entry of tree) {
		fn(entry);
		walkTree(entry.children, fn);
	}
}

/** True while an imported model is only a pink stand-in box: its file hasn't
 *  been loaded in this session, or the named part isn't in it. */
export function isMissingImport(engine: SceneEngine, node: ImportedNode): boolean {
	const obj = engine.threeObjects.get(node.id);
	if (!obj || obj.userData.isPlaceholder) return true;
	const mat = (obj as THREE.Mesh).material as THREE.MeshBasicMaterial | undefined;
	return !!mat?.isMeshBasicMaterial && mat.wireframe && mat.color.getHex() === 0xff00ff;
}

/** An editor-only or document-child object that happens to live inside a
 *  node's three.js subtree, and so isn't part of that node's own model. */
const isForeign = (o: THREE.Object3D) => !!o.userData?.nodeId;

export type ExportStats = {
	size: { x: number; y: number; z: number } | null;
	triangles: number;
	objects: number;
	/** Names of imported models that aren't loaded and will be left out. */
	missing: string[];
	/** At least one material is drawn as wireframe, which files can't carry. */
	wireframe: boolean;
};

/** Above this many corners the readout uses bounding boxes, which can only
 *  overestimate a rotated object, so opening the dialog stays instant. */
const PRECISE_LIMIT = 400_000;

/** Size and weight of what an export would contain, read off the live scene. */
export function measureExport(engine: SceneEngine, scope: ExportScope): ExportStats {
	const tree = exportTree(scope);
	const box = new THREE.Box3();
	const v = new THREE.Vector3();
	const missing: string[] = [];
	const { materials } = docStore.doc;
	let triangles = 0;
	let objects = 0;
	let corners = 0;
	let wireframe = false;

	walkTree(tree, ({ node, bare }) => {
		if (bare || node.kind === 'group') return;
		if (isImported(node) && isMissingImport(engine, node)) {
			missing.push(node.name);
			return;
		}
		const obj = engine.threeObjects.get(node.id);
		if (!obj) return;
		objects++;
		const matId = isImported(node) ? node.materialOverride : node.materialId;
		if (matId && materials[matId]?.wireframe) wireframe = true;
		obj.updateWorldMatrix(true, true);
		const measure = (o: THREE.Object3D) => {
			const mesh = o as THREE.Mesh;
			const pos = mesh.isMesh ? mesh.geometry?.getAttribute('position') : null;
			if (pos) {
				triangles += Math.floor((mesh.geometry.index?.count ?? pos.count) / 3);
				corners += pos.count;
				if (corners <= PRECISE_LIMIT) {
					for (let i = 0; i < pos.count; i++) {
						box.expandByPoint(mesh.getVertexPosition(i, v).applyMatrix4(mesh.matrixWorld));
					}
				} else {
					if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
					box.union(mesh.geometry.boundingBox!.clone().applyMatrix4(mesh.matrixWorld));
				}
			}
			for (const c of o.children) if (!isForeign(c)) measure(c);
		};
		measure(obj);
	});

	return {
		size: box.isEmpty() ? null : box.getSize(new THREE.Vector3()),
		triangles,
		objects,
		missing,
		wireframe
	};
}

// ---- rebuilding the scene ---------------------------------------------------

function applyTransform(obj: THREE.Object3D, node: SceneNode) {
	const { position: p, rotation: r, scale: s } = node.transform;
	obj.position.set(p.x, p.y, p.z);
	obj.rotation.set(D2R(r.x), D2R(r.y), D2R(r.z));
	obj.scale.set(s.x, s.y, s.z);
}

/** Reverse the winding, and the normals with it, so the inside faces out. */
function turnInsideOut(geo: THREE.BufferGeometry) {
	if (!geo.index) {
		geo.setIndex(Array.from({ length: geo.getAttribute('position').count }, (_, i) => i));
	}
	const idx = geo.index!;
	for (let i = 0; i + 2 < idx.count; i += 3) {
		const b = idx.getX(i + 1);
		idx.setX(i + 1, idx.getX(i + 2));
		idx.setX(i + 2, b);
	}
	const nrm = geo.getAttribute('normal');
	if (nrm) {
		for (let i = 0; i < nrm.count; i++) nrm.setXYZ(i, -nrm.getX(i), -nrm.getY(i), -nrm.getZ(i));
	}
}

/**
 * Builds clean three.js objects from document nodes. One instance per export:
 * its caches are what make linked and repeated copies share a single geometry
 * and a single material, which is what keeps a palisade of forty identical
 * planks the size of one.
 */
class ExportBuilder {
	engine: SceneEngine;
	missing: string[] = [];
	warnings: string[] = [];
	#geometries = new Map<string, THREE.BufferGeometry>();
	#sourceIds = new Map<THREE.BufferGeometry, number>();
	#materials = new Map<string, Promise<THREE.MeshStandardMaterial>>();
	#fileMaterials = new Map<THREE.Material, THREE.Material>();
	#names = new Set<string>();

	constructor(engine: SceneEngine) {
		this.engine = engine;
	}

	async build(tree: ExportNode[], parent: THREE.Object3D) {
		for (const entry of tree) {
			const own = entry.bare ? null : await this.content(entry.node);
			// Something that couldn't be loaded leaves nothing behind, unless
			// other objects are nested in it and need its position.
			if (!own && !entry.bare && entry.node.kind !== 'group' && !entry.children.length) continue;
			const obj = own ?? new THREE.Group();
			obj.name = entry.node.name;
			applyTransform(obj, entry.node);
			parent.add(obj);
			await this.build(entry.children, obj);
		}
	}

	/** A node's own geometry with no transform, or null when it has none. */
	async content(node: SceneNode): Promise<THREE.Object3D | null> {
		if (isPrimitive(node)) {
			const spec = docStore.doc.materials[node.materialId] ?? defaultMaterial();
			const geo = this.#geometry(
				shapeKey(node),
				() => buildShape(node),
				spec.flatShading,
				spec.side === 'back'
			);
			return new THREE.Mesh(geo, await this.#material(spec, node.name));
		}
		if (isAuthoredMesh(node)) {
			const source = docStore.doc.assets[node.assetId]?.source;
			const payload = source?.type === 'embedded' ? dataUrlToPayload(source.dataUrl) : null;
			if (!payload) {
				this.missing.push(node.name);
				return null;
			}
			const spec = docStore.doc.materials[node.materialId] ?? defaultMaterial();
			const geo = this.#geometry(
				`mesh:${node.assetId}`,
				() => payloadToGeometry(payload),
				spec.flatShading,
				spec.side === 'back'
			);
			return new THREE.Mesh(geo, await this.#material(spec, node.name));
		}
		if (isImported(node)) {
			if (isMissingImport(this.engine, node)) {
				this.missing.push(node.name);
				return null;
			}
			const spec = node.materialOverride ? docStore.doc.materials[node.materialOverride] : null;
			const paint = spec ? await this.#material(spec, node.name) : null;
			return this.#copyImport(this.engine.threeObjects.get(node.id)!, spec, paint, true);
		}
		return null;
	}

	#geometry(key: string, make: () => THREE.BufferGeometry, flat: boolean, back: boolean) {
		const id = `${key}|${flat ? 'flat' : 'smooth'}|${back ? 'back' : 'front'}`;
		const hit = this.#geometries.get(id);
		if (hit) return hit;
		let geo = make();
		if (flat) {
			// No file format has a "flat shading" switch. Facets are stored by
			// giving every triangle its own corners and its own normal.
			if (geo.index) geo = geo.toNonIndexed();
			geo.deleteAttribute('normal');
			geo.computeVertexNormals();
		} else if (!geo.getAttribute('normal')) {
			geo.computeVertexNormals();
		}
		if (back) turnInsideOut(geo);
		this.#geometries.set(id, geo);
		return geo;
	}

	/** Same spec, same material, whether or not the document shares the entry. */
	#material(spec: MaterialSpec, usedBy: string): Promise<THREE.MeshStandardMaterial> {
		const key = JSON.stringify(spec);
		let hit = this.#materials.get(key);
		if (!hit) {
			hit = this.#makeMaterial(spec, usedBy);
			this.#materials.set(key, hit);
		}
		return hit;
	}

	async #makeMaterial(spec: MaterialSpec, usedBy: string) {
		// Image maps are loaded here and awaited: the shared builder starts the
		// download and returns, and an exporter reading the texture before it
		// arrives would write an empty picture.
		const mat = buildThreeMaterial(spec, false, () => null);
		mat.name = this.#uniqueName(usedBy);
		mat.wireframe = false;
		mat.flatShading = false; // baked into the geometry
		if (mat.side === THREE.BackSide) mat.side = THREE.FrontSide; // likewise
		if (spec.texture.type === 'image' && spec.texture.assetId) {
			const asset = docStore.doc.assets[spec.texture.assetId];
			const url =
				asset?.source.type === 'embedded'
					? asset.source.dataUrl
					: asset?.source.type === 'remote'
						? asset.source.url
						: null;
			try {
				if (!url) throw new Error('no image data');
				const tex = await new THREE.TextureLoader().loadAsync(url);
				tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
				tex.repeat.set(spec.texture.repeatX, spec.texture.repeatY);
				tex.colorSpace = THREE.SRGBColorSpace;
				if (asset.format === 'jpg') tex.userData.mimeType = 'image/jpeg';
				mat.map = tex;
			} catch (e) {
				console.error('Joratali: could not read image for export', asset?.name, e);
				this.warnings.push(`The image ${asset?.name ?? `on ${usedBy}`} could not be read and was left out.`);
			}
		}
		return mat;
	}

	#uniqueName(from: string) {
		const base = from.replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'Material';
		let name = base;
		for (let i = 2; this.#names.has(name); i++) name = `${base}_${i}`;
		this.#names.add(name);
		return name;
	}

	/** The file's own material, minus what the editor may have done to it, as
	 *  the standard kind every exporter understands. */
	#fileMaterial(src: THREE.Material): THREE.Material {
		const hit = this.#fileMaterials.get(src);
		if (hit) return hit;
		const s = src as THREE.MeshStandardMaterial & THREE.MeshPhongMaterial;
		let out: THREE.Material;
		if (s.isMeshStandardMaterial || (src as THREE.MeshBasicMaterial).isMeshBasicMaterial) {
			out = src.clone();
			(out as THREE.MeshStandardMaterial).wireframe = false;
			(out as THREE.MeshStandardMaterial).flatShading = false;
		} else {
			out = new THREE.MeshStandardMaterial({
				color: s.color ?? new THREE.Color(0xffffff),
				map: s.map ?? null,
				normalMap: s.normalMap ?? null,
				alphaMap: s.alphaMap ?? null,
				emissive: s.emissive ?? new THREE.Color(0),
				emissiveMap: s.emissiveMap ?? null,
				vertexColors: s.vertexColors,
				transparent: s.transparent,
				opacity: s.opacity,
				alphaTest: s.alphaTest,
				side: s.side,
				roughness: 0.8,
				metalness: 0
			});
		}
		out.name = this.#uniqueName(src.name || 'Material');
		this.#fileMaterials.set(src, out);
		return out;
	}

	/**
	 * Copy an imported model out of the live scene by hand. Object3D.clone()
	 * would round-trip userData through JSON, and the engine keeps whole
	 * materials there; it would also pick up document children and the edit
	 * overlay, which hang off the same object.
	 */
	#copyImport(
		src: THREE.Object3D,
		spec: MaterialSpec | null,
		paint: THREE.Material | null,
		isRoot = false
	): THREE.Object3D {
		let out: THREE.Object3D;
		const mesh = src as THREE.Mesh;
		if (mesh.isMesh) {
			const live = mesh.material as THREE.Material | THREE.Material[];
			const list = Array.isArray(live) ? live : [live];
			const flat = spec ? spec.flatShading : list.some((m) => (m as THREE.MeshStandardMaterial).flatShading);
			let id = this.#sourceIds.get(mesh.geometry);
			if (id === undefined) this.#sourceIds.set(mesh.geometry, (id = this.#sourceIds.size));
			const posed =
				(mesh as THREE.SkinnedMesh).isSkinnedMesh || !!mesh.morphTargetInfluences?.some((w) => w !== 0);
			const geo = this.#geometry(
				`file:${id}${posed ? `:${mesh.uuid}` : ''}`,
				() => (posed ? freezePose(mesh) : mesh.geometry.clone()),
				flat,
				spec?.side === 'back'
			);
			const mat = paint ?? (Array.isArray(live) ? live.map((m) => this.#fileMaterial(m)) : this.#fileMaterial(live));
			const inst = src as THREE.InstancedMesh;
			if (inst.isInstancedMesh) {
				out = new THREE.Group();
				const m4 = new THREE.Matrix4();
				for (let i = 0; i < inst.count; i++) {
					inst.getMatrixAt(i, m4);
					const one = new THREE.Mesh(geo, mat);
					m4.decompose(one.position, one.quaternion, one.scale);
					out.add(one);
				}
			} else {
				out = new THREE.Mesh(geo, mat);
			}
		} else {
			out = new THREE.Group();
		}
		out.name = src.name;
		if (!isRoot) {
			if (!src.matrixAutoUpdate) src.matrix.decompose(out.position, out.quaternion, out.scale);
			else {
				out.position.copy(src.position);
				out.quaternion.copy(src.quaternion);
				out.scale.copy(src.scale);
			}
		}
		for (const child of src.children) {
			if (isForeign(child) || !child.visible) continue;
			out.add(this.#copyImport(child, spec, paint));
		}
		return out;
	}
}

/** A rigged or morphed model as it stands right now, as plain geometry. */
function freezePose(mesh: THREE.Mesh): THREE.BufferGeometry {
	const geo = mesh.geometry.clone();
	const pos = geo.getAttribute('position');
	const out = new Float32Array(pos.count * 3);
	const v = new THREE.Vector3();
	for (let i = 0; i < pos.count; i++) mesh.getVertexPosition(i, v).toArray(out, i * 3);
	geo.setAttribute('position', new THREE.BufferAttribute(out, 3));
	for (const name of ['skinIndex', 'skinWeight', 'normal', 'tangent']) geo.deleteAttribute(name);
	geo.morphAttributes = {};
	geo.computeVertexNormals();
	return geo;
}

export type BuiltExport = { root: THREE.Group; missing: string[]; warnings: string[] };

/**
 * The whole export as one group. With `ground`, the contents are shifted inside
 * it so the group's own origin, which is the pivot every other app will use,
 * sits under the middle of the prop at floor level.
 */
export async function buildExportRoot(
	engine: SceneEngine,
	opts: { scope: ExportScope; name: string; ground: boolean }
): Promise<BuiltExport> {
	const builder = new ExportBuilder(engine);
	const root = new THREE.Group();
	root.name = opts.name;
	await builder.build(exportTree(opts.scope), root);
	root.updateMatrixWorld(true);
	if (opts.ground) {
		const box = new THREE.Box3().setFromObject(root, true);
		if (!box.isEmpty()) {
			const c = box.getCenter(new THREE.Vector3());
			for (const child of root.children) {
				child.position.x -= c.x;
				child.position.y -= box.min.y;
				child.position.z -= c.z;
			}
			root.updateMatrixWorld(true);
		}
	}
	return { root, missing: builder.missing, warnings: builder.warnings };
}

// ---- flattening, for formats with no scene graph ------------------------------

/**
 * Bake every mesh into world space, one mesh per material.
 *
 * OBJ, STL and PLY have no object transforms, and three's exporters for them
 * apply the matrix but keep the triangle order. A mirrored copy has a negative
 * scale, which reverses that order, so it would arrive inside out. Reversing it
 * again here is the fix.
 */
export function flattenMeshes(root: THREE.Object3D): THREE.Group {
	root.updateMatrixWorld(true);
	const out = new THREE.Group();
	out.name = root.name;
	root.traverse((o) => {
		const mesh = o as THREE.Mesh;
		if (!mesh.isMesh || !mesh.geometry.getAttribute('position')) return;
		const name = mesh.name || mesh.parent?.name || 'Object';
		if (Array.isArray(mesh.material) && mesh.geometry.groups.length) {
			for (const g of mesh.geometry.groups) {
				const mat = mesh.material[g.materialIndex ?? 0];
				if (mat) out.add(bakeMesh(mesh, name, mat, g.start, g.count));
			}
		} else {
			const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
			out.add(bakeMesh(mesh, name, mat, 0, Infinity));
		}
	});
	return out;
}

function bakeMesh(mesh: THREE.Mesh, name: string, mat: THREE.Material, start: number, count: number) {
	const src = mesh.geometry;
	const pos = src.getAttribute('position');
	const nrm = src.getAttribute('normal');
	const uv = src.getAttribute('uv');
	const col = src.getAttribute('color');
	const total = src.index?.count ?? pos.count;
	const end = Math.min(total, start + count);
	const mirrored = mesh.matrixWorld.determinant() < 0;
	const normalMatrix = new THREE.Matrix3().getNormalMatrix(mesh.matrixWorld);

	const remap = new Map<number, number>();
	const position: number[] = [];
	const normal: number[] = [];
	const uvs: number[] = [];
	const colors: number[] = [];
	const index: number[] = [];
	const v = new THREE.Vector3();
	const corner = (at: number) => {
		const i = src.index ? src.index.getX(at) : at;
		let n = remap.get(i);
		if (n === undefined) {
			n = remap.size;
			remap.set(i, n);
			v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
			position.push(v.x, v.y, v.z);
			if (nrm) {
				v.fromBufferAttribute(nrm, i).applyMatrix3(normalMatrix).normalize();
				normal.push(v.x, v.y, v.z);
			}
			if (uv) uvs.push(uv.getX(i), uv.getY(i));
			if (col) colors.push(col.getX(i), col.getY(i), col.getZ(i));
		}
		return n;
	};
	for (let i = start; i + 2 < end; i += 3) {
		const a = corner(i);
		const b = corner(i + 1);
		const c = corner(i + 2);
		if (mirrored) index.push(a, c, b);
		else index.push(a, b, c);
	}

	const geo = new THREE.BufferGeometry();
	geo.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
	if (nrm) geo.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
	if (uv) geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
	if (col) geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
	geo.setIndex(index);
	const out = new THREE.Mesh(geo, mat);
	out.name = name;
	return out;
}

/** PLY has no materials, only a colour per corner, so the paint goes there. */
function paintCorners(root: THREE.Object3D) {
	const c = new THREE.Color();
	root.traverse((o) => {
		const mesh = o as THREE.Mesh;
		if (!mesh.isMesh) return;
		const mat = mesh.material as THREE.MeshStandardMaterial;
		const base = mat.color ?? new THREE.Color(1, 1, 1);
		const own = mat.vertexColors ? mesh.geometry.getAttribute('color') : null;
		const count = mesh.geometry.getAttribute('position').count;
		const out = new THREE.BufferAttribute(new Uint8Array(count * 3), 3, true);
		for (let i = 0; i < count; i++) {
			c.copy(base);
			if (own) c.setRGB(c.r * own.getX(i), c.g * own.getY(i), c.b * own.getZ(i));
			out.setXYZ(i, Math.min(1, c.r), Math.min(1, c.g), Math.min(1, c.b));
		}
		mesh.geometry.setAttribute('color', out);
	});
}

// ---- OBJ materials ------------------------------------------------------------

async function textureToPng(tex: THREE.Texture): Promise<Uint8Array | null> {
	const image = tex.image as (CanvasImageSource & { width: number; height: number }) | undefined;
	if (!image?.width || !image.height) return null;
	const canvas = document.createElement('canvas');
	canvas.width = image.width;
	canvas.height = image.height;
	const ctx = canvas.getContext('2d')!;
	// OBJ measures from the bottom of the picture. Textures that three.js
	// doesn't flip (glTF's) are measured from the top.
	if (!tex.flipY) {
		ctx.translate(0, canvas.height);
		ctx.scale(1, -1);
	}
	ctx.drawImage(image, 0, 0);
	const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/png'));
	return blob ? new Uint8Array(await blob.arrayBuffer()) : null;
}

async function objZip(root: THREE.Group, name: string): Promise<Blob> {
	const [{ OBJExporter }, { zipSync, strToU8 }] = await Promise.all([
		import('three/examples/jsm/exporters/OBJExporter.js'),
		import('three/examples/jsm/libs/fflate.module.js')
	]);
	const flat = flattenMeshes(root);
	const files: Record<string, Uint8Array> = {};
	const images = new Map<string, string>();
	const mtl: string[] = ['# Made with Joratali'];
	const seen = new Set<THREE.Material>();
	const n = (v: number) => String(Math.round(v * 1e4) / 1e4);
	const rgb = (c: THREE.Color, k = 1) => {
		const s = c.clone().convertLinearToSRGB();
		return [s.r, s.g, s.b].map((x) => n(Math.min(1, x * k))).join(' ');
	};
	for (const child of flat.children) {
		const mat = (child as THREE.Mesh).material as THREE.MeshStandardMaterial;
		if (seen.has(mat)) continue;
		seen.add(mat);
		mtl.push('', `newmtl ${mat.name}`, `Kd ${rgb(mat.color)}`);
		if (mat.emissive && mat.emissiveIntensity > 0) mtl.push(`Ke ${rgb(mat.emissive, mat.emissiveIntensity)}`);
		if (mat.roughness !== undefined) mtl.push(`Pr ${n(mat.roughness)}`, `Pm ${n(mat.metalness)}`);
		mtl.push(`d ${mat.transparent ? n(mat.opacity) : '1'}`);
		if (mat.map) {
			const key = mat.map.source.uuid + mat.map.flipY;
			let file = images.get(key);
			if (!file) {
				const png = await textureToPng(mat.map);
				if (png) {
					file = `${mat.name}.png`;
					files[file] = png;
					images.set(key, file);
				}
			}
			if (file) mtl.push(`map_Kd -s ${n(mat.map.repeat.x)} ${n(mat.map.repeat.y)} 1 ${file}`);
		}
	}
	const base = name.replace(/\s+/g, '_');
	const obj = `# Made with Joratali\nmtllib ${base}.mtl\n${new OBJExporter().parse(flat)}`;
	return new Blob(
		[
			zipSync({
				[`${base}.obj`]: strToU8(obj),
				[`${base}.mtl`]: strToU8(mtl.join('\n') + '\n'),
				...files
			}) as BlobPart
		],
		{ type: 'application/zip' }
	);
}

// ---- 3D files -----------------------------------------------------------------

export type ExportedFile = { blob: Blob; filename: string; missing: string[]; warnings: string[] };

/** A name that is safe as a file on any system but still reads as typed. */
export function fileBase(name: string) {
	return name.replace(/[^\p{L}\p{N}\-_ ]/gu, '').trim() || 'MyProp';
}

async function toGLTF(root: THREE.Object3D, binary: boolean): Promise<Blob> {
	const { GLTFExporter } = await import('three/examples/jsm/exporters/GLTFExporter.js');
	const out = await new GLTFExporter().parseAsync(root, { binary, onlyVisible: false, trs: true });
	return out instanceof ArrayBuffer
		? new Blob([out], { type: 'model/gltf-binary' })
		: new Blob([JSON.stringify(out, null, 2)], { type: 'model/gltf+json' });
}

export async function exportFile(
	engine: SceneEngine,
	opts: { format: ExportFormat; scope: ExportScope; name: string; ground: boolean; stlMm?: number }
): Promise<ExportedFile> {
	const base = fileBase(opts.name);
	const { root, missing, warnings } = await buildExportRoot(engine, { ...opts, name: base });
	let hasMesh = false;
	root.traverse((o) => {
		if ((o as THREE.Mesh).isMesh) hasMesh = true;
	});
	if (!hasMesh) throw new Error('There is nothing visible to export.');

	let blob: Blob;
	let ext: string = opts.format;
	if (opts.format === 'glb' || opts.format === 'gltf') {
		blob = await toGLTF(root, opts.format === 'glb');
	} else if (opts.format === 'usdz') {
		const { USDZExporter } = await import('three/examples/jsm/exporters/USDZExporter.js');
		let mirrored = false;
		root.traverse((o) => {
			const mesh = o as THREE.Mesh;
			if (!mesh.isMesh) return;
			if (o.matrixWorld.determinant() < 0) mirrored = true;
			const list = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
			const std = list.map((m) => {
				const b = m as THREE.MeshBasicMaterial;
				return b.isMeshBasicMaterial
					? new THREE.MeshStandardMaterial({ color: b.color, map: b.map, opacity: b.opacity, transparent: b.transparent, side: b.side })
					: m;
			});
			mesh.material = Array.isArray(mesh.material) ? std : std[0];
		});
		// USDZ can't hold a mirrored object, so those scenes go in pre-baked.
		// Anything else keeps its objects and its shared shapes.
		const bytes = await new USDZExporter().parseAsync(mirrored ? flattenMeshes(root) : root, {
			onlyVisible: false,
			maxTextureSize: 2048
		});
		blob = new Blob([bytes as BlobPart], { type: 'model/vnd.usdz+zip' });
	} else if (opts.format === 'obj') {
		blob = await objZip(root, base);
		ext = 'zip';
	} else if (opts.format === 'ply') {
		const { PLYExporter } = await import('three/examples/jsm/exporters/PLYExporter.js');
		const flat = flattenMeshes(root);
		paintCorners(flat);
		const bytes = new PLYExporter().parse(flat, () => {}, { binary: true, littleEndian: true });
		if (!bytes) throw new Error('There is nothing visible to export.');
		blob = new Blob([bytes], { type: 'application/octet-stream' });
	} else {
		const { STLExporter } = await import('three/examples/jsm/exporters/STLExporter.js');
		// Printers count upwards along Z and three.js along Y. Stand it up, and
		// size it, so it lands on the print bed the way it looks here.
		const upright = new THREE.Group();
		upright.rotation.x = Math.PI / 2;
		upright.scale.setScalar(opts.stlMm ?? 10);
		upright.add(root);
		const view = new STLExporter().parse(flattenMeshes(upright), { binary: true });
		blob = new Blob([view as unknown as BlobPart], { type: 'model/stl' });
	}
	return { blob, filename: `${base}.${ext}`, missing, warnings };
}

// ---- companion files for the code tab -------------------------------------------

/** A model the generated code loads by name instead of building itself. */
export type PartRef = { name: string; nodeId: string };

/** The GLB that generated code loads those models from. Each sits at the origin
 *  under its own name; the code places the copies. */
export async function exportPartsFile(
	engine: SceneEngine,
	parts: PartRef[],
	filename: string
): Promise<ExportedFile> {
	const builder = new ExportBuilder(engine);
	const root = new THREE.Group();
	root.name = 'Parts';
	for (const part of parts) {
		const node = docStore.node(part.nodeId);
		const obj = node ? await builder.content(node) : null;
		if (!obj) continue;
		// Loaders rename duplicates, so an unlucky name inside one model could
		// take the name the code is about to ask for. Only the parts get names.
		obj.traverse((o) => (o.name = ''));
		obj.name = part.name;
		root.add(obj);
	}
	return { blob: await toGLTF(root, true), filename, missing: builder.missing, warnings: builder.warnings };
}

// ---- pictures -------------------------------------------------------------------

export type PictureShape = 'screen' | 'square' | 'wide' | 'tall' | 'custom';
export type ImageOptions = { width: number; height: number; transparent: boolean; shadow: boolean };

/** The longest side a picture can have. Browsers give up on canvases somewhere
 *  past this, and not all of them say so. */
export const PICTURE_MAX = 10000;
/** Drawn in squares this size and put together, so the graphics card's own
 *  limit doesn't matter and a big picture is as smooth as a small one. */
const PICTURE_TILE = 2048;

const RATIOS = { square: 1, wide: 16 / 9, tall: 9 / 16 };

/** Pixels for a shape, given its longest side. */
export function pictureSize(engine: SceneEngine, shape: Exclude<PictureShape, 'custom'>, longest: number) {
	const ratio = shape === 'screen' ? engine.camera.aspect : RATIOS[shape];
	return {
		width: Math.max(1, Math.round(ratio >= 1 ? longest : longest * ratio)),
		height: Math.max(1, Math.round(ratio >= 1 ? longest / ratio : longest))
	};
}

/** How far from the middle of the screen the objects reach sideways, with a
 *  little room to spare: 0 is the middle, 1 the edge. */
function reachAcross({ camera, sceneRoot }: SceneEngine): number {
	const box = new THREE.Box3();
	const p = new THREE.Vector3();
	let far = 0;
	camera.updateMatrixWorld();
	for (const o of sceneRoot.children) {
		if (!o.visible || box.setFromObject(o).isEmpty()) continue;
		for (let i = 0; i < 8; i++) {
			p.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z);
			p.applyMatrix4(camera.matrixWorldInverse);
			if (p.z > -camera.near) return 1; // partly behind the camera
			far = Math.max(far, Math.abs(p.applyMatrix4(camera.projectionMatrix).x));
		}
	}
	return Math.min(1, far * 1.12);
}

/**
 * Draws the current view at any size, with the editor's own renderer and
 * camera so it matches the screen. In another shape it shows more round the
 * edges or loses empty space at the sides, and never cuts into an object you
 * could see whole. Everything it changes is put back before it returns, inside
 * the same frame, so nothing flickers.
 */
function drawPicture(engine: SceneEngine, opts: ImageOptions): HTMLCanvasElement {
	const { renderer, scene, sceneRoot, helpersGroup, shadowPlane } = engine;
	const { width, height } = opts;
	const undo: (() => void)[] = [];
	const setVisible = (o: THREE.Object3D, visible: boolean) => {
		if (o.visible === visible) return;
		o.visible = visible;
		undo.push(() => (o.visible = !visible));
	};
	const shot = document.createElement('canvas');
	shot.width = width;
	shot.height = height;
	const paper = shot.getContext('2d');
	if (!paper) throw new Error(TOO_LARGE);

	const camera = engine.camera.clone();
	camera.aspect = width / height;
	if (camera.aspect < engine.camera.aspect) {
		// Narrower than the screen, so the sides go. If that would cut into an
		// object, look wider until it doesn't.
		const half = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
		const needs = (half * engine.camera.aspect * reachAcross(engine)) / camera.aspect;
		camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(Math.max(half, needs)));
	}
	try {
		for (const o of scene.children) {
			if (o !== sceneRoot && o !== helpersGroup && !(o as THREE.Light).isLight) setVisible(o, false);
		}
		setVisible(helpersGroup, true);
		for (const o of helpersGroup.children) setVisible(o, o === shadowPlane && opts.shadow);

		if (opts.transparent) {
			const { background, fog } = scene;
			const clear = renderer.getClearColor(new THREE.Color());
			const alpha = renderer.getClearAlpha();
			scene.background = null;
			scene.fog = null; // it fades distant parts towards a background that isn't there
			renderer.setClearColor(0x000000, 0);
			undo.push(() => {
				scene.background = background;
				scene.fog = fog;
				renderer.setClearColor(clear, alpha);
			});
		}

		const ratio = renderer.getPixelRatio();
		const size = renderer.getSize(new THREE.Vector2());
		const tile = Math.min(PICTURE_TILE, renderer.capabilities.maxTextureSize);
		const w = Math.min(tile, width);
		const h = Math.min(tile, height);
		undo.push(() => {
			renderer.setPixelRatio(ratio);
			renderer.setSize(size.x, size.y, false);
		});
		renderer.setPixelRatio(1);
		renderer.setSize(w, h, false);

		for (let y = 0; y < height; y += h) {
			for (let x = 0; x < width; x += w) {
				camera.setViewOffset(width, height, x, y, w, h);
				renderer.render(scene, camera);
				// Copied out straight away: the WebGL canvas is only readable until
				// the browser next paints.
				paper.drawImage(renderer.domElement, x, y);
			}
		}
	} finally {
		for (const fn of undo.reverse()) fn();
		renderer.render(scene, engine.camera);
	}
	return shot;
}

const TOO_LARGE = 'That picture is too large for this browser. Try a smaller size.';

export async function exportImage(engine: SceneEngine, opts: ImageOptions): Promise<Blob> {
	// Let the button say it's busy first: drawing a big one holds everything up.
	await new Promise((done) => setTimeout(done, 40));
	const shot = drawPicture(engine, opts);
	const blob = await new Promise<Blob | null>((done) => shot.toBlob(done, 'image/png'));
	if (!blob) throw new Error(TOO_LARGE);
	return blob;
}

/** The same picture, small, for the export window. */
export function previewImage(engine: SceneEngine, opts: ImageOptions, longest: number): string {
	const by = longest / Math.max(opts.width, opts.height);
	return drawPicture(engine, {
		...opts,
		width: Math.max(1, Math.round(opts.width * by)),
		height: Math.max(1, Math.round(opts.height * by))
	}).toDataURL('image/png');
}

// ---- saving -----------------------------------------------------------------------

export function saveBlob(blob: Blob, filename: string) {
	const a = document.createElement('a');
	a.href = URL.createObjectURL(blob);
	a.download = filename;
	a.click();
	// Revoking in the same tick can cancel the download in some browsers.
	setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
