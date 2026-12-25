/**
 * The three.js half of Propsize. Owns the renderer/scene/camera, the sync
 * loop that reconciles `docStore.doc.nodes` (+ shared materials) with a live
 * THREE.Object3D graph, selection, CRUD, arrange tools, and both the drag
 * gizmo and orbit camera. Ported from the HTML prototype, which is why the
 * math here mirrors it closely — it already works.
 *
 * One instance is created per editor session (see the app route) and mounted
 * to a canvas holder element. UI components call its methods directly; the
 * few bits the template needs to read reactively are $state.
 */
import * as THREE from 'three';
import { docStore } from './document.svelte';
import { editorStore } from './editor.svelte';
import type { GizmoMode } from './editor.svelte';
import { GEO_DEFS, defaultGroundY, absorbScale, ABSORB_REASON, buildShape, shapeKey } from './geometry';
import { defaultMaterial, buildThreeMaterial, updateMaterialInPlace } from './materials';
import { randomPaletteColor } from './palette';
import { defaultTransform, f, round3, D2R, R2D } from './utils';
import { applyFollow, captureFollow, eulerQuat, quatDegrees, type Follow } from './link-follow';
import { shiftBox, snapAxis, snapMove, type SnapBox } from './snapping';
import { surfaceOf } from './surface';
import { marksNear, movedGrip, pickGrip, placedOf, restingTurn, turnToFit, type Grip, type Mark, type View } from './attach';
import { EdgeLines } from './edge-lines';
import { reflectByMetal } from './three-utils';
import { RepeatGhosts } from './repeat-ghosts';
import { GuidesView } from './guides-view';
import { SimpleOrbitControls } from './orbit-controls';
import { isGroup, isPrimitive, isImported, isAuthoredMesh } from './types';
import type { SceneNode, PrimitiveNode, GroupNode, ImportedNode, MeshNode, PrimitiveType, Asset, AssetSource, LinkParts, Vec3 } from './types';
import { importModel, normalizeImport, setImportRenderer, type ImportPart } from '../import/loaders';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { dataUrlToFile } from '../import/local-import';
import { dataUrlToPayload, geometryToPayload, payloadToDataUrl, payloadToGeometry, triangleCount } from './mesh-geom';
import {
	type BMesh,
	bmeshFromGeometry,
	bmeshToGeometry,
	cloneBMesh,
	extrudeFaces,
	insetFaces,
	loopCut,
	bevelEdges,
	mergeVerts,
	deleteFaces,
	deleteVerts,
	deleteEdges,
	applyDelta,
	averageNormal,
	edgeKey,
	edgesOf
} from './bmesh';
import {
	buildOverlay,
	syncOverlay,
	pickVertex,
	pickEdge,
	pickFace,
	selectedVertSet,
	parseEdge,
	selectionCentroid,
	grabWeights,
	worldToScreen
} from './model-overlay';
import type { EditSelectMode } from './editor.svelte';

type Axis = 'x' | 'y' | 'z';

/**
 * A detached deep copy of something that may be reactive state.
 *
 * structuredClone can't take a $state proxy — it throws "Proxy object could
 * not be cloned" — so anything read back out of the document (or out of a
 * $state field like the material clipboard) has to be snapshotted first.
 * Every material copy in here goes through this.
 */
/** Close enough to 1 that treating it as unscaled is honest. Scale values
 *  arrive from gizmo drags and matrix decomposition, so exact equality never
 *  holds even when nothing has actually changed. */
function near1(v: number) {
	return Math.abs(v - 1) < 1e-4;
}

function copyOf<T>(value: T): T {
	return structuredClone($state.snapshot(value)) as T;
}

function disposeObject3D(obj: THREE.Object3D) {
	// Imported models are clone(true) of a cached template, which SHARES its
	// geometry and materials with the template and with every other placement
	// of the same asset. Disposing those here would blank out copies that are
	// still on screen, so a clone is only detached, never disposed.
	if (obj.userData?.isAssetClone) {
		// The override material *is* owned by this clone (not the template), so
		// it's the one thing here that must be released.
		const om = obj.userData.overrideMaterial as THREE.MeshStandardMaterial | undefined;
		if (om) {
			if (om.map) om.map.dispose();
			om.dispose();
		}
		return;
	}
	obj.traverse((o) => {
		const mesh = o as THREE.Mesh;
		if (mesh.geometry) mesh.geometry.dispose();
		const mats = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : [];
		for (const mat of mats) {
			const m = mat as THREE.MeshStandardMaterial;
			if (m.map) m.map.dispose();
			m.dispose();
		}
	});
}
/** Take an object out of the scene and release whatever it owns. */
function detachObject3D(obj: THREE.Object3D) {
	obj.parent?.remove(obj);
	disposeObject3D(obj);
}
function countTris(obj: THREE.Object3D) {
	let tris = 0;
	obj.traverse((o) => {
		const m = o as THREE.Mesh;
		if (m.isMesh) {
			const g = m.geometry;
			tris += g.index ? g.index.count / 3 : (g.attributes.position?.count ?? 0) / 3;
		}
	});
	return Math.round(tris);
}
/** `obj`'s own bounding box, expressed in its own local frame (i.e. as if its
 *  position/rotation/scale were identity right now) — every descendant mesh's
 *  geometry bounds, mapped through its world matrix and back through the
 *  inverse of `obj`'s. Used to anchor one edge in place during a one-sided
 *  scale; for a single mesh this is just its geometry's own bounding box. */
function localBounds(obj: THREE.Object3D): THREE.Box3 {
	obj.updateWorldMatrix(true, true);
	const invRoot = obj.matrixWorld.clone().invert();
	const box = new THREE.Box3();
	const corner = new THREE.Vector3();
	obj.traverse((o) => {
		const mesh = o as THREE.Mesh;
		if (!mesh.isMesh || !mesh.geometry) return;
		if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
		const gb = mesh.geometry.boundingBox!;
		if (!isFinite(gb.min.x)) return;
		for (let i = 0; i < 8; i++) {
			corner
				.set(i & 1 ? gb.max.x : gb.min.x, i & 2 ? gb.max.y : gb.min.y, i & 4 ? gb.max.z : gb.min.z)
				.applyMatrix4(mesh.matrixWorld)
				.applyMatrix4(invRoot);
			box.expandByPoint(corner);
		}
	});
	return box;
}

// ---- gizmo geometry (module-level, shared across instances) ---------------
const AXIS_INFO = [
	{
		axis: 'x' as Axis,
		dir: new THREE.Vector3(1, 0, 0),
		color: 0xe0555f,
		rot: [0, 0, -Math.PI / 2],
		ring: [0, Math.PI / 2, 0]
	},
	{
		axis: 'y' as Axis,
		dir: new THREE.Vector3(0, 1, 0),
		color: 0x86c25c,
		rot: [0, 0, 0],
		ring: [Math.PI / 2, 0, 0]
	},
	{
		axis: 'z' as Axis,
		dir: new THREE.Vector3(0, 0, 1),
		color: 0x5b9de0,
		rot: [Math.PI / 2, 0, 0],
		ring: [0, 0, 0]
	}
];
const PLANE_INFO = [
	{ name: 'xy', normal: new THREE.Vector3(0, 0, 1), color: 0x5b9de0, pos: [0.26, 0.26, 0], rot: [0, 0, 0] },
	{
		name: 'yz',
		normal: new THREE.Vector3(1, 0, 0),
		color: 0xe0555f,
		pos: [0, 0.26, 0.26],
		rot: [0, Math.PI / 2, 0]
	},
	{
		name: 'zx',
		normal: new THREE.Vector3(0, 1, 0),
		color: 0x86c25c,
		pos: [0.26, 0, 0.26],
		rot: [-Math.PI / 2, 0, 0]
	}
];
const PLANE_NORMAL: Record<'xy' | 'yz' | 'zx', Axis> = { xy: 'z', yz: 'x', zx: 'y' };
function gzMat(hex: number, opacity = 0.95) {
	return new THREE.MeshBasicMaterial({
		color: hex,
		depthTest: false,
		transparent: true,
		opacity,
		side: THREE.DoubleSide
	});
}
function gzPick() {
	return new THREE.MeshBasicMaterial({ visible: false });
}

/** Where one dragged object stood when the drag began. Every frame is worked
 *  out from here, never from the last frame, so rounding can't build up. */
type DragTarget = {
	node: SceneNode;
	parent: THREE.Object3D;
	pos: Vec3;
	rot: Vec3;
	scale: Vec3;
	worldPos: THREE.Vector3;
	worldQ: THREE.Quaternion;
	localQ: THREE.Quaternion;
	parentQInv: THREE.Quaternion;
	centre: THREE.Vector3;
	localBox: THREE.Box3;
};
type ResizeFrame = {
	centre: THREE.Vector3;
	quat: THREE.Quaternion;
	size: THREE.Vector3;
	box: THREE.Box3;
	/** World point at -1/0/1 along each side of the box. */
	at: (s: Vec3) => THREE.Vector3;
};
type Drag = {
	kind: 'move' | 'rotate' | 'resize' | 'points';
	plane: THREE.Plane;
	origin: THREE.Vector3;
	p0: THREE.Vector3;
	axes: Axis[];
	rotAxis: THREE.Vector3 | null;
	sides: Vec3 | null;
	resizeAxis: Axis | null;
	frame: ResizeFrame | null;
	/** Attach: what's being held, what it's on, and everything it could land on. */
	grip: Grip | null;
	land: Grip | null;
	solid: THREE.Mesh[];
	/** Linked copies that turn along. Fitting to one of those would chase itself. */
	turning: Set<string>;
	/** Turning on the spot after a face was attached. */
	spin: boolean;
	fromBody: boolean;
	started: boolean;
	x0: number;
	y0: number;
	nodes: SceneNode[];
	targets: DragTarget[];
	follows: Follow[];
	box: SnapBox | null;
	others: SnapBox[];
	readout: string;
};

/** The ways To corners can mirror. */
const ACROSS: Record<'both' | 'x' | 'z', Axis[]> = { both: ['x', 'z'], x: ['x'], z: ['z'] };

const SIZE_NAME: Record<Axis, string> = { x: 'W', y: 'H', z: 'D' };
const signed = (v: number) => (v >= 0 ? '+' : '') + f(v);

/** World box measured from real vertices, so a turned object doesn't line up
 *  by the corners of a box bigger than itself. Dense imports use the quick one. */
function tightWorldBox(obj: THREE.Object3D): THREE.Box3 {
	obj.updateWorldMatrix(true, true);
	let verts = 0;
	obj.traverse((o) => {
		verts += ((o as THREE.Mesh).geometry?.getAttribute('position') as THREE.BufferAttribute | undefined)?.count ?? 0;
	});
	return new THREE.Box3().setFromObject(obj, verts < 20000);
}

export class SceneEngine {
	renderer!: THREE.WebGLRenderer;
	scene!: THREE.Scene;
	camera!: THREE.PerspectiveCamera;
	controls!: SimpleOrbitControls;
	raycaster = new THREE.Raycaster();
	mouse = new THREE.Vector2();
	sceneRoot!: THREE.Group;
	helpersGroup!: THREE.Group;
	gridHelper!: THREE.GridHelper;
	shadowPlane!: THREE.Mesh;
	hemiLight!: THREE.HemisphereLight;
	dirLight!: THREE.DirectionalLight;

	threeObjects = new Map<string, THREE.Object3D>();
	/** Outline per selected object, plus a cooler one on each of its linked copies. */
	selectionHelpers = new Map<string, THREE.LineSegments>();
	heldKeys = new Set<string>();

	/** Size of each selected top-level object, by id. Republished on every sync,
	 *  so the Size fields run live while something is being dragged. */
	selectionSizes = $state.raw<Record<string, Vec3>>({});
	/** The room the whole selection takes up, square to the world. */
	overallSize = $state.raw<Vec3 | null>(null);
	/** Triangles in the selection. */
	selectionTris = $state(0);
	modelSelCount = $state(0);
	modelVertCount = $state(0);
	modelFaceCount = $state(0);

	#holder: HTMLElement | null = null;
	#resizeObserver: ResizeObserver | null = null;
	#raf = 0;
	#syncScheduled = false;
	#disposed = false;

	#pmrem: THREE.PMREMGenerator | null = null;
	#envTexture: THREE.Texture | null = null;

	#gizmoGroup: THREE.Group | null = null;
	#gizmoParts = {} as Record<Exclude<GizmoMode, 'points'>, THREE.Group>;
	#gizmoHandles: Record<Exclude<GizmoMode, 'points'>, THREE.Object3D[]> = { translate: [], rotate: [], scale: [] };
	#drag: Drag | null = null;
	#guides = new GuidesView();
	#edges = new EdgeLines();
	#ghosts = new RepeatGhosts();
	/** Text that rides along with the cursor during a drag: distance, angle, size. */
	dragReadout = $state<{ x: number; y: number; text: string } | null>(null);
	/** Measurements drawn beside snap guides, in viewport pixels. */
	guideLabels = $state<{ x: number; y: number; text: string }[]>([]);
	/** What the last copy came from, so copying again repeats the same step. */
	#lastCopy: { from: string[]; to: string[]; link: LinkParts | null } | null = null;
	gizmoWasDragging = false;

	// ---- lifecycle ----------------------------------------------------------
	mount(holder: HTMLElement) {
		this.#holder = holder;
		this.scene = new THREE.Scene();
		this.scene.background = new THREE.Color(editorStore.bgColor);
		this.scene.fog = new THREE.Fog(editorStore.bgColor, 18, 55);

		this.camera = new THREE.PerspectiveCamera(45, 1, 0.05, 500);
		this.camera.position.set(6, 5, 8);

		this.renderer = new THREE.WebGLRenderer({
			antialias: true,
			// Keeps the last picture readable, so page-capture tools don't come
			// back with an empty view.
			preserveDrawingBuffer: true
		});
		this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
		this.renderer.shadowMap.enabled = true;
		this.renderer.shadowMap.type = THREE.PCFShadowMap;
		this.renderer.outputColorSpace = THREE.SRGBColorSpace;
		// Imported glTF/FBX materials are physically-based: a metallic surface
		// reflects its surroundings and emits nothing of its own, so with no
		// environment to reflect it renders black no matter how many lights are
		// in the scene. That is the single biggest reason imported models "lose
		// their colours". A neutral room IBL costs one render at mount and makes
		// PBR imports look the way they do in every other viewer.
		this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
		this.renderer.toneMappingExposure = 1.0;
		holder.appendChild(this.renderer.domElement);
		setImportRenderer(this.renderer);

		this.sceneRoot = new THREE.Group();
		this.sceneRoot.name = 'PropsizeRoot';
		this.scene.add(this.sceneRoot);

		this.helpersGroup = new THREE.Group();
		this.scene.add(this.helpersGroup);

		this.#pmrem = new THREE.PMREMGenerator(this.renderer);
		this.#envTexture = this.#pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
		// `environment` only — not `background`, which stays the flat studio
		// colour the user picked.
		this.scene.environment = this.#envTexture;
		// How much of it each mesh gets is set as it's drawn: see reflectByMetal.

		this.hemiLight = new THREE.HemisphereLight(0xdfe6ea, 0x2a2620, editorStore.ambientIntensity);
		this.scene.add(this.hemiLight);
		this.dirLight = new THREE.DirectionalLight(editorStore.lightColor, editorStore.lightIntensity);
		this.dirLight.castShadow = true;
		this.dirLight.shadow.mapSize.set(2048, 2048);
		this.dirLight.shadow.camera.left = -12;
		this.dirLight.shadow.camera.right = 12;
		this.dirLight.shadow.camera.top = 12;
		this.dirLight.shadow.camera.bottom = -12;
		this.dirLight.shadow.camera.far = 40;
		this.dirLight.shadow.bias = -0.0025;
		this.scene.add(this.dirLight);
		this.scene.add(this.dirLight.target);
		this.setLightAngle(editorStore.lightAzimuth, editorStore.lightElevation);

		this.gridHelper = new THREE.GridHelper(40, 40, 0x4a4d4f, 0x2a2d2f);
		this.gridHelper.visible = editorStore.showGrid;
		this.helpersGroup.add(this.gridHelper);

		this.shadowPlane = new THREE.Mesh(
			new THREE.PlaneGeometry(200, 200),
			new THREE.ShadowMaterial({ opacity: 0.32 })
		);
		this.shadowPlane.rotation.x = -Math.PI / 2;
		this.shadowPlane.receiveShadow = true;
		this.shadowPlane.visible = editorStore.showGrid;
		this.helpersGroup.add(this.shadowPlane);

		this.controls = new SimpleOrbitControls(this.camera, this.renderer.domElement, this.gizmoTryGrab);
		this.controls.target.set(0, 1.2, 0);

		this.#buildGizmo();
		this.helpersGroup.add(this.#guides.group, this.#edges.group, this.#ghosts.group);
		this.#buildSpinRing();

		this.#resizeObserver = new ResizeObserver(this.#onResize);
		this.#resizeObserver.observe(holder);
		this.#onResize();

		this.renderer.domElement.addEventListener('pointerdown', this.#onPointerDown);
		this.renderer.domElement.addEventListener('dblclick', this.#onDoubleClick);
		this.renderer.domElement.addEventListener('pointermove', this.#onHover);

		this.#raf = requestAnimationFrame(this.#tick);
	}

	dispose() {
		this.#disposed = true;
		if (this.#raf) cancelAnimationFrame(this.#raf);
		this.#resizeObserver?.disconnect();
		this.controls?.dispose();
		this.renderer?.domElement.removeEventListener('pointerdown', this.#onPointerDown);
		this.renderer?.domElement.removeEventListener('dblclick', this.#onDoubleClick);
		this.renderer?.domElement.removeEventListener('pointermove', this.#onHover);
		window.removeEventListener('pointermove', this.#onDragMove);
		window.removeEventListener('pointerup', this.#onDragUp);
		this.#guides.dispose();
		this.#edges.dispose();
		this.#ghosts.clear();
		window.removeEventListener('pointermove', this.#onMarqueeMove);
		window.removeEventListener('pointerup', this.#onMarqueeUp);
		this.threeObjects.forEach(disposeObject3D);
		this.threeObjects.clear();
		this.#disposeEditOverlay();
		// Every placement is gone by now, so the templates they shared can go
		// too; disposeObject3D skips clones precisely to leave these alive.
		this.#assetCache.forEach((tpl) => disposeObject3D(tpl));
		this.#assetCache.clear();
		this.#meshGeoCache.forEach((g) => g.dispose());
		this.#meshGeoCache.clear();
		setImportRenderer(null);
		this.#envTexture?.dispose();
		this.#pmrem?.dispose();
		this.#envTexture = null;
		this.#pmrem = null;
		this.renderer?.dispose();
		// Browsers cap live WebGL contexts (~16). Each visit to the editor makes
		// a new renderer, so without this, going back and forth in one tab
		// eventually loses the oldest context.
		this.renderer?.forceContextLoss();
		if (this.#holder) this.#holder.replaceChildren();
	}

	#onResize = () => {
		if (!this.#holder) return;
		const w = this.#holder.clientWidth,
			h = this.#holder.clientHeight;
		if (w === 0 || h === 0) return;
		this.camera.aspect = w / h;
		this.camera.updateProjectionMatrix();
		this.renderer.setSize(w, h);
	};

	#tick = () => {
		if (this.#disposed) return;
		this.#stepCamera();
		this.controls.update();
		this.#placeOutlines();
		this.#edges.update(this.sceneRoot, editorStore.showEdges && !editorStore.wireAll && !editorStore.isolatedId);
		this.#updateGizmoTransform();
		this.#updateGuideLabels();
		this.#syncEditSession();
		this.#updateCameraKeys();
		this.renderer.render(this.scene, this.camera);
		this.#raf = requestAnimationFrame(this.#tick);
	};

	// ---- viewport toggles -----------------------------------------------------
	toggleGrid() {
		editorStore.showGrid = !editorStore.showGrid;
		this.gridHelper.visible = editorStore.showGrid;
		this.shadowPlane.visible = editorStore.showGrid;
	}
	toggleWire() {
		editorStore.wireAll = !editorStore.wireAll;
		this.threeObjects.forEach((obj) => {
			const mesh = obj as THREE.Mesh;
			const mat = mesh.material as THREE.MeshStandardMaterial | undefined;
			if (mat) mat.wireframe = editorStore.wireAll || !!mat.wireframe;
		});
		this.requestSync();
	}
	setBgColor(hex: string) {
		editorStore.bgColor = hex;
		(this.scene.background as THREE.Color).set(hex);
		(this.scene.fog as THREE.Fog).color.set(hex);
	}
	setGizmoMode(mode: GizmoMode) {
		editorStore.gizmoMode = mode;
	}

	// ---- lighting -------------------------------------------------------------
	setLightIntensity(v: number) {
		editorStore.lightIntensity = v;
		this.dirLight.intensity = v;
	}
	setLightColor(hex: string) {
		editorStore.lightColor = hex;
		this.dirLight.color.set(hex);
	}
	setAmbientIntensity(v: number) {
		editorStore.ambientIntensity = v;
		this.hemiLight.intensity = v;
	}
	/** Repositions the key light on a sphere around the origin — azimuth swings
	 *  it around Y (0° = +X), elevation lifts it off the horizon. Distance is
	 *  fixed; it only ever existed to give the light somewhere to be, and the
	 *  shadow camera's frustum doesn't depend on it. */
	setLightAngle(azimuthDeg: number, elevationDeg: number) {
		editorStore.lightAzimuth = azimuthDeg;
		editorStore.lightElevation = elevationDeg;
		const az = D2R(azimuthDeg);
		const el = D2R(elevationDeg);
		const radius = 11.5;
		const horiz = Math.cos(el) * radius;
		this.dirLight.position.set(Math.cos(az) * horiz, Math.sin(el) * radius, Math.sin(az) * horiz);
		this.dirLight.target.position.set(0, 0, 0);
	}

	// ---- sync engine ----------------------------------------------------------
	requestSync() {
		if (this.#syncScheduled) return;
		this.#syncScheduled = true;
		requestAnimationFrame(() => {
			this.#syncScheduled = false;
			this.syncScene();
		});
	}

	#applyTransform(obj: THREE.Object3D, node: SceneNode) {
		const t = node.transform;
		obj.position.set(t.position.x, t.position.y, t.position.z);
		obj.rotation.set(D2R(t.rotation.x), D2R(t.rotation.y), D2R(t.rotation.z));
		obj.scale.set(t.scale.x, t.scale.y, t.scale.z);
	}

	syncScene() {
		if (!this.scene) return;
		const seen = new Set<string>();
		for (const node of docStore.doc.nodes) {
			seen.add(node.id);
			let obj = this.threeObjects.get(node.id);
			if (!obj) {
				obj = this.#createObject(node);
				obj.traverse((o) => {
					if ((o as THREE.Mesh).isMesh) o.onBeforeRender = reflectByMetal;
				});
				this.threeObjects.set(node.id, obj);
			} else {
				this.#updateExistingObject(obj, node);
			}
			obj.name = node.name;
			obj.visible = node.visible;
			this.#applyTransform(obj, node);
		}
		// reparent pass — every object exists by now, so lookups always resolve
		for (const node of docStore.doc.nodes) {
			const obj = this.threeObjects.get(node.id);
			if (!obj) continue;
			const desiredParent = node.parentId ? this.threeObjects.get(node.parentId) : this.sceneRoot;
			if (desiredParent && obj.parent !== desiredParent) desiredParent.add(obj);
		}
		// drop stale objects
		for (const [id, obj] of [...this.threeObjects]) {
			if (seen.has(id)) continue;
			detachObject3D(obj);
			this.threeObjects.delete(id);
		}
		this.#refreshSelectionHighlight();
		this.#updateSpecPlate();
		this.#applyIsolationLook();
		this.#syncEditSession();
	}

	/** Loaded + normalized model templates, keyed by assetId. Cloned per node
	 *  instance rather than reused directly, so N placements of one asset are
	 *  independent objects in the scene graph. */
	#assetCache = new Map<string, THREE.Object3D>();
	#pendingAssetLoads = new Set<string>();
	#meshGeoCache = new Map<string, THREE.BufferGeometry>();
	#meshGen = new Map<string, number>();
	#edit: {
		bmesh: BMesh;
		triToFace: number[];
		assetId: string;
		sig: string;
		overlay: THREE.Group;
		verts: Set<number>;
		edges: Set<string>;
		faces: Set<number>;
		grab: {
			startVerts: [number, number, number][];
			weights: number[];
			plane: THREE.Plane;
			p0: THREE.Vector3;
			axis: THREE.Vector3 | null;
			nodeId: string;
		} | null;
		pick: { x: number; y: number; additive: boolean; hit: { kind: EditSelectMode; id: string | number } | null } | null;
	} | null = null;
	#editConsumedClick = false;

	#geometryForMeshAsset(assetId: string): THREE.BufferGeometry | null {
		const cached = this.#meshGeoCache.get(assetId);
		if (cached) return cached;
		const asset = docStore.doc.assets[assetId];
		if (!asset || asset.kind !== 'mesh' || asset.source.type !== 'embedded') return null;
		const payload = dataUrlToPayload(asset.source.dataUrl);
		if (!payload) return null;
		const geo = payloadToGeometry(payload);
		this.#meshGeoCache.set(assetId, geo);
		if (!this.#meshGen.has(assetId)) this.#meshGen.set(assetId, 1);
		return geo;
	}

	#createObject(node: SceneNode): THREE.Object3D {
		if (isGroup(node)) {
			const g = new THREE.Group();
			g.userData.nodeId = node.id;
			g.userData.nodeKind = node.kind;
			return g;
		}
		if (isPrimitive(node)) {
			const geo = buildShape(node);
			const material = docStore.doc.materials[node.materialId] ?? defaultMaterial();
			const mat = buildThreeMaterial(material, editorStore.wireAll, this.#resolveTextureUrl);
			const mesh = new THREE.Mesh(geo, mat);
			mesh.userData.nodeId = node.id;
			mesh.userData.nodeKind = node.kind;
			mesh.userData.geoSig = shapeKey(node);
			mesh.castShadow = node.castShadow;
			mesh.receiveShadow = node.receiveShadow;
			return mesh;
		}
		if (isAuthoredMesh(node)) {
			const src = this.#geometryForMeshAsset(node.assetId);
			const geo = src ? src.clone() : new THREE.BoxGeometry(0.6, 0.6, 0.6);
			const material = docStore.doc.materials[node.materialId] ?? defaultMaterial();
			const mat = buildThreeMaterial(material, editorStore.wireAll, this.#resolveTextureUrl);
			const mesh = new THREE.Mesh(geo, mat);
			mesh.userData.nodeId = node.id;
			mesh.userData.nodeKind = node.kind;
			mesh.userData.meshAssetId = node.assetId;
			mesh.userData.meshGen = this.#meshGen.get(node.assetId) ?? 0;
			mesh.castShadow = node.castShadow;
			mesh.receiveShadow = node.receiveShadow;
			return mesh;
		}
		// Imported node. If its asset is already loaded (the normal case —
		// addImportedObject() seeds the cache in the same call that creates the
		// node), clone the template. Otherwise, for an embedded asset (its bytes
		// are saved right in the document) kick off a reload in the background —
		// this is what makes a re-opened session's imported models come back
		// without the user having to re-import them. Library-sourced assets
		// can't self-heal the same way (reconnecting a folder needs a user
		// gesture), so those still render the placeholder until the user
		// reopens the Model library panel.
		const template = this.#assetCache.get(node.assetId);
		if (!template) this.#tryAutoResolveEmbeddedAsset(node.assetId);
		const obj = template ? this.#buildImportedObject(template, node.part) : this.#placeholderObject();
		obj.userData.nodeId = node.id;
		obj.userData.nodeKind = node.kind;
		obj.userData.isPlaceholder = !template;
		obj.userData.isAssetClone = !!template;
		this.#applyMaterialOverride(obj, node);
		this.#applyShadowFlags(obj, node.castShadow, node.receiveShadow);
		return obj;
	}

	/**
	 * Clones the right content out of an imported template. A whole-model
	 * node clones the template directly, unchanged. A split-out part clones
	 * just its own child — matched by name first (stable across a re-import
	 * that reorders children), falling back to the index recorded at split
	 * time — and wraps it in an empty Group offset by `-part.center`.
	 *
	 * That wrapper matters because the sync loop only ever sets the *node's
	 * own* top-level object transform (from node.transform); it never touches
	 * anything nested inside. If the part's clone were used directly as the
	 * node's object, whatever position it originally had within the file
	 * would simply be overwritten by node.transform, discarding it — visibly
	 * fine for a part like an OBJ's, which starts at identity anyway, but
	 * it also means node.transform.position (== part.center, see
	 * addImportedObjectSplit) would BE the part's only position, with no
	 * memory of where it actually sat in the file. Wrapping means the child's
	 * original placement survives one level down, undisturbed by sync, while
	 * the wrapper's own origin — which node.transform drives, and which the
	 * gizmo pivots on — sits exactly at the part's own geometry centre.
	 */
	#buildImportedObject(template: THREE.Object3D, part: ImportedNode['part']): THREE.Object3D {
		if (!part) return template.clone(true);
		const source = template.children.find((c) => c.name === part.name) ?? template.children[part.index] ?? null;
		if (!source) return this.#placeholderObject();
		const inner = source.clone(true);
		inner.position.sub(new THREE.Vector3(part.center.x, part.center.y, part.center.z));
		const wrapper = new THREE.Group();
		wrapper.add(inner);
		return wrapper;
	}

	/**
	 * Paint every mesh in an imported subtree with a single document material.
	 * The clone shares its materials with the cached template, so we must
	 * assign a *new* material instance rather than mutate what's there —
	 * otherwise recolouring one placement would recolour every copy.
	 */
	#applyMaterialOverride(obj: THREE.Object3D, node: ImportedNode) {
		obj.userData.appliedOverride = node.materialOverride ?? null;
		if (!node.materialOverride) return;
		const spec = docStore.doc.materials[node.materialOverride];
		if (!spec) return;
		const mat = buildThreeMaterial(spec, editorStore.wireAll, this.#resolveTextureUrl);
		obj.userData.overrideMaterial = mat;
		obj.traverse((o) => {
			const mesh = o as THREE.Mesh;
			if (mesh.isMesh) mesh.material = mat;
		});
	}

	#placeholderObject(): THREE.Object3D {
		const mesh = new THREE.Mesh(
			new THREE.BoxGeometry(0.5, 0.5, 0.5),
			new THREE.MeshBasicMaterial({ color: 0xff00ff, wireframe: true })
		);
		return mesh;
	}

	/** Reloads an embedded asset's bytes in the background and populates the
	 *  cache when done, then resyncs so any node referencing it swaps its
	 *  placeholder for the real thing. Mirrors addImportedObject()'s
	 *  normalize-then-reset-to-identity convention so the template lands in
	 *  the same frame of reference the node's already-saved transform expects. */
	#resolveTextureUrl = (assetId: string): string | null => {
		const asset = docStore.doc.assets[assetId];
		if (!asset || asset.kind !== 'texture') return null;
		if (asset.source.type === 'embedded') return asset.source.dataUrl;
		if (asset.source.type === 'remote') return asset.source.url;
		return null;
	};

	#tryAutoResolveEmbeddedAsset(assetId: string) {
		if (this.#pendingAssetLoads.has(assetId) || this.#assetCache.has(assetId)) return;
		const asset = docStore.doc.assets[assetId];
		if (!asset || asset.kind !== 'model' || asset.source.type !== 'embedded') return;
		this.#pendingAssetLoads.add(assetId);
		const gen = this.#docGen;
		const file = dataUrlToFile(asset.source.dataUrl, asset.name, asset.format);
		importModel(file)
			.then((result) => {
				if (gen !== this.#docGen) return;
				normalizeImport(result.object);
				result.object.position.set(0, 0, 0);
				result.object.scale.set(1, 1, 1);
				this.#assetCache.set(assetId, result.object);
				this.requestSync();
			})
			.catch((e) => {
				console.error('Propsize: could not reload embedded asset', asset.name, e);
				if (gen === this.#docGen) editorStore.toast(`Could not read the model "${asset.name}", so it shows as a pink box`);
			})
			.finally(() => {
				if (gen === this.#docGen) this.#pendingAssetLoads.delete(assetId);
			});
	}

	#applyShadowFlags(obj: THREE.Object3D, cast: boolean, receive: boolean) {
		obj.traverse((o) => {
			const m = o as THREE.Mesh;
			if (m.isMesh) {
				m.castShadow = cast;
				m.receiveShadow = receive;
			}
		});
	}

	#updateExistingObject(obj: THREE.Object3D, node: SceneNode) {
		if (obj.userData.nodeKind && obj.userData.nodeKind !== node.kind) {
			detachObject3D(obj);
			this.threeObjects.delete(node.id);
			this.requestSync();
			return;
		}
		if (isPrimitive(node)) {
			const mesh = obj as THREE.Mesh;
			const sig = shapeKey(node);
			if (mesh.userData.geoSig !== sig) {
				mesh.geometry.dispose();
				mesh.geometry = buildShape(node);
				mesh.userData.geoSig = sig;
			}
			const material = docStore.doc.materials[node.materialId] ?? defaultMaterial();
			updateMaterialInPlace(mesh.material as THREE.MeshStandardMaterial, material, editorStore.wireAll, this.#resolveTextureUrl);
			mesh.castShadow = node.castShadow;
			mesh.receiveShadow = node.receiveShadow;
			return;
		}
		if (isAuthoredMesh(node)) {
			const mesh = obj as THREE.Mesh;
			const gen = this.#meshGen.get(node.assetId) ?? 0;
			if (mesh.userData.meshAssetId !== node.assetId || mesh.userData.meshGen !== gen) {
				const src = this.#geometryForMeshAsset(node.assetId);
				if (mesh.geometry) mesh.geometry.dispose();
				mesh.geometry = src ? src.clone() : new THREE.BoxGeometry(0.6, 0.6, 0.6);
				mesh.userData.meshAssetId = node.assetId;
				mesh.userData.meshGen = gen;
			}
			const material = docStore.doc.materials[node.materialId] ?? defaultMaterial();
			updateMaterialInPlace(
				mesh.material as THREE.MeshStandardMaterial,
				material,
				editorStore.wireAll,
				this.#resolveTextureUrl
			);
			mesh.castShadow = node.castShadow;
			mesh.receiveShadow = node.receiveShadow;
			return;
		}
		if (isImported(node)) {
			// A placeholder whose asset has since loaded (addImportedObject ran
			// again for the same assetId, e.g. a duplicate placed before the
			// original's load finished) — swap it out for the real thing.
			if (obj.userData.isPlaceholder && this.#assetCache.has(node.assetId)) {
				// Must leave the scene graph too, not just the id map — once it's
				// out of the map the stale-object pass can no longer see it, so
				// skipping this stranded the placeholder on screen alongside the
				// real model it was supposed to be replaced by.
				detachObject3D(obj);
				this.threeObjects.delete(node.id);
				this.requestSync(); // rebuilds it for real on the follow-up pass
				return;
			}
			// Turning an override on or off changes which materials the meshes
			// point at; rebuilding from the pristine template is the only way to
			// get the file's original materials back when it's switched off.
			if ((obj.userData.appliedOverride ?? null) !== (node.materialOverride ?? null)) {
				detachObject3D(obj);
				this.threeObjects.delete(node.id);
				this.requestSync();
				return;
			}
			if (node.materialOverride) {
				const spec = docStore.doc.materials[node.materialOverride];
				const mat = obj.userData.overrideMaterial as THREE.MeshStandardMaterial | undefined;
				if (spec && mat) updateMaterialInPlace(mat, spec, editorStore.wireAll, this.#resolveTextureUrl);
			}
			this.#applyShadowFlags(obj, node.castShadow, node.receiveShadow);
		}
	}

	// ---- selection --------------------------------------------------------
	setSelection(ids: string[]) {
		if (editorStore.isolatedId) {
			ids = [editorStore.isolatedId];
		}
		docStore.selectedIds = ids.filter((id) => docStore.node(id));
		// The selection outline and spec plate only repaint inside syncScene(),
		// which is otherwise only scheduled by document edits — without this a
		// selection made from the Hierarchy panel (or a plain click with no
		// drag) leaves both stuck on whatever was selected last until some
		// unrelated edit happens to trigger a sync.
		this.requestSync();
		this.#recenterOrbitOnSelection();
	}

	/** Re-anchors the orbit pivot to the new selection *without* moving the
	 *  camera itself — only orbiting or panning from here on revolves around
	 *  it. Matches Blender's "Orbit Around Selection", which is what the
	 *  Preferences → Navigation toggle of the same name switches on; off (the
	 *  default) leaves the pivot exactly where it was, as most 3D tools do
	 *  out of the box. (See `focusOnSelection`, bound to F/double-click, for
	 *  the version that actually reframes the camera onto the selection —
	 *  that one always runs, regardless of this setting.)
	 *  Selecting nothing leaves the pivot where it was. */
	#recenterOrbitOnSelection() {
		if (!editorStore.orbitAroundSelection || !docStore.selectedIds.length) return;
		const box = new THREE.Box3();
		let any = false;
		for (const id of docStore.selectedIds) {
			const obj = this.threeObjects.get(id);
			if (obj) {
				box.expandByObject(obj);
				any = true;
			}
		}
		if (!any) return;
		const center = box.getCenter(new THREE.Vector3());
		const offset = this.camera.position.clone().sub(center);
		this.controls.target.copy(center);
		this.controls.spherical.setFromVector3(offset);
		this.controls.spherical.radius = Math.max(
			this.controls.minDistance,
			Math.min(this.controls.maxDistance, this.controls.spherical.radius)
		);
	}
	toggleSelection(id: string) {
		if (docStore.selectedIds.includes(id)) this.setSelection(docStore.selectedIds.filter((x) => x !== id));
		else this.setSelection([...docStore.selectedIds, id]);
	}
	selectAllTopLevel() {
		this.setSelection(docStore.children(null).map((n) => n.id));
	}

	// ---- undo / redo --------------------------------------------------------
	// docStore.undo()/redo() replace `doc` with a restored snapshot, which
	// Svelte reactivity propagates fine to the Inspector/Hierarchy (they read
	// docStore.doc directly). The three.js scene is imperative, though, and
	// only ever updates via requestSync() — so a bare docStore.undo() call
	// updates the document but leaves stale meshes on screen until some
	// unrelated edit happens to trigger a sync. Route through here instead.
	undo() {
		docStore.undo();
		if (editorStore.isolatedId && !docStore.node(editorStore.isolatedId)) this.exitIsolation(false);
		this.requestSync();
	}
	redo() {
		docStore.redo();
		if (editorStore.isolatedId && !docStore.node(editorStore.isolatedId)) this.exitIsolation(false);
		this.requestSync();
	}

	/**
	 * Call after swapping in a whole *different* document (Load session,
	 * Import JSON) — as opposed to undo/redo, which restore a snapshot of the
	 * *same* document's history where a given id always names the same kind
	 * of node. Two unrelated documents both number their nodes from "n1", so
	 * without this the id-keyed `threeObjects` cache reuses a stale object of
	 * the wrong kind (e.g. treats a leftover Group as a Mesh) and crashes the
	 * next sync. Clearing it forces every object to rebuild fresh.
	 */
	resetSceneObjects() {
		this.threeObjects.forEach(detachObject3D);
		this.threeObjects.clear();
		this.selectionHelpers.forEach((line) => {
			this.helpersGroup.remove(line);
			(line.material as THREE.Material).dispose();
		});
		this.selectionHelpers.clear();
		// Asset ids ("a5") repeat from one document to the next, so a cached
		// model kept across a load would show up as the wrong object.
		this.#docGen++;
		this.#assetCache.forEach((tpl) => disposeObject3D(tpl));
		this.#assetCache.clear();
		this.#meshGeoCache.forEach((g) => g.dispose());
		this.#meshGeoCache.clear();
		this.#meshGen.clear();
		this.#pendingAssetLoads.clear();
		this.#lastCopy = null;
		this.#clipboard = [];
		this.exitIsolation(false);
		this.requestSync();
	}
	/** Goes up with every document load, so a model still being read for the
	 *  last document can tell it's no longer wanted. */
	#docGen = 0;

	#clearIsolationDim(mesh: THREE.Mesh) {
		const clone = mesh.userData.dimClone as THREE.Material | undefined;
		const orig = mesh.userData.dimOrig as THREE.Material | THREE.Material[] | undefined;
		if (!clone) return;
		clone.dispose();
		if (orig) mesh.material = orig;
		mesh.userData.dimClone = null;
		mesh.userData.dimOrig = null;
	}

	#applyIsolationLook() {
		const iso = editorStore.isolatedId;
		if (iso && !docStore.node(iso)) {
			editorStore.isolatedId = null;
		}
		const isolated = editorStore.isolatedId;
		for (const [id, obj] of this.threeObjects) {
			const dim = !!isolated && id !== isolated;
			obj.traverse((o) => {
				const mesh = o as THREE.Mesh;
				if (!mesh.isMesh) return;
				this.#clearIsolationDim(mesh);
				if (!dim) return;
				const orig = mesh.material;
				const src = Array.isArray(orig) ? orig[0] : orig;
				if (!src) return;
				const clone = src.clone();
				clone.transparent = true;
				clone.opacity = 0.14;
				clone.depthWrite = false;
				mesh.userData.dimOrig = orig;
				mesh.userData.dimClone = clone;
				mesh.material = clone;
			});
		}
	}

	exitIsolation(toast = true) {
		if (!editorStore.isolatedId) return;
		editorStore.isolatedId = null;
		editorStore.isolationTool = 'model';
		editorStore.editSelectMode = 'vertex';
		this.#disposeEditOverlay();
		this.requestSync();
		if (toast) editorStore.toast('Back to the scene');
	}

	async isolateSelection() {
		if (editorStore.isolatedId) {
			this.exitIsolation();
			return;
		}
		const roots = docStore.selectionRoots();
		if (roots.length !== 1) {
			editorStore.toast('Select one object to edit its points');
			return;
		}
		let node = roots[0];
		if (isGroup(node)) {
			editorStore.toast('Pick one piece of the group first (double-click it)');
			return;
		}
		if (isPrimitive(node)) {
			if (docStore.isLocked(node.id)) {
				editorStore.toast('Unlock it first');
				return;
			}
			const label = GEO_DEFS[node.type].label;
			const choice = await editorStore.prompt({
				title: `Edit the points of "${node.name}"?`,
				body: `It stops being an adjustable ${label.toLowerCase()}, so its shape sliders go away. Size, position and colour still work, and undo brings the ${label.toLowerCase()} back.`,
				choices: [
					{ label: 'Cancel', value: 'cancel' },
					{ label: 'Edit points', value: 'ok', primary: true }
				]
			});
			if (choice !== 'ok') return;
			const converted = this.convertPrimitiveToMesh(node);
			if (!converted) return;
			node = converted;
		}
		editorStore.isolatedId = node.id;
		editorStore.isolationTool = 'model';
		this.setSelection([node.id]);
		this.focusOnSelection();
		this.requestSync();
	}

	convertPrimitiveToMesh(node: PrimitiveNode): MeshNode | null {
		const live = this.threeObjects.get(node.id) as THREE.Mesh | undefined;
		const raw = live?.isMesh ? live.geometry : buildShape(node);
		const baked = bmeshToGeometry(bmeshFromGeometry(raw));
		const payload = geometryToPayload(baked.geometry);
		const assetId = docStore.newId('mesh');
		const asset: Asset = {
			id: assetId,
			name: `${node.name} mesh`,
			kind: 'mesh',
			format: 'meshjson',
			source: { type: 'embedded', dataUrl: payloadToDataUrl(payload) }
		};
		const verts = baked.geometry.getAttribute('position').count;
		const meshNode: MeshNode = {
			id: node.id,
			name: node.name,
			parentId: node.parentId,
			visible: node.visible,
			locked: node.locked,
			dataLink: node.dataLink,
			transform: { ...node.transform, position: { ...node.transform.position }, rotation: { ...node.transform.rotation }, scale: { ...node.transform.scale } },
			kind: 'mesh',
			assetId,
			materialId: node.materialId,
			castShadow: node.castShadow,
			receiveShadow: node.receiveShadow,
			stats: { vertices: verts, triangles: triangleCount(payload) }
		};
		docStore.mark(null);
		docStore.doc.assets[assetId] = asset;
		this.#meshGeoCache.set(assetId, baked.geometry);
		this.#meshGen.set(assetId, 1);
		const i = docStore.doc.nodes.findIndex((n) => n.id === node.id);
		if (i < 0) return null;
		docStore.doc.nodes[i] = meshNode;
		const obj = this.threeObjects.get(node.id);
		if (obj) {
			detachObject3D(obj);
			this.threeObjects.delete(node.id);
		}
		if (meshNode.dataLink) {
			const stats = meshNode.stats;
			for (const n of [...docStore.doc.nodes]) {
				if (n.id === meshNode.id || n.dataLink !== meshNode.dataLink || !isPrimitive(n)) continue;
				const sibling: MeshNode = {
					id: n.id,
					name: n.name,
					parentId: n.parentId,
					visible: n.visible,
					locked: n.locked,
					dataLink: n.dataLink,
					transform: {
						...n.transform,
						position: { ...n.transform.position },
						rotation: { ...n.transform.rotation },
						scale: { ...n.transform.scale }
					},
					kind: 'mesh',
					assetId,
					materialId: n.materialId,
					castShadow: n.castShadow,
					receiveShadow: n.receiveShadow,
					stats: { ...stats }
				};
				const si = docStore.doc.nodes.findIndex((x) => x.id === n.id);
				if (si >= 0) docStore.doc.nodes[si] = sibling;
				const so = this.threeObjects.get(n.id);
				if (so) {
					detachObject3D(so);
					this.threeObjects.delete(n.id);
				}
			}
		}
		this.syncScene();
		return meshNode;
	}

	#modelling(): boolean {
		return (
			!!editorStore.isolatedId &&
			editorStore.isolationTool === 'model' &&
			!!this.#edit
		);
	}

	#disposeEditOverlay() {
		if (!this.#edit) return;
		this.#edit.overlay.parent?.remove(this.#edit.overlay);
		this.#edit.overlay.traverse((o) => {
			const m = o as THREE.Mesh;
			if (m.geometry) m.geometry.dispose();
			const mat = (m as THREE.Mesh).material;
			if (mat && !Array.isArray(mat) && 'dispose' in mat) (mat as THREE.Material).dispose();
		});
		this.#edit = null;
		this.modelSelCount = 0;
		this.modelVertCount = 0;
		this.modelFaceCount = 0;
	}

	#assetSig(assetId: string): string {
		const asset = docStore.doc.assets[assetId];
		if (!asset || asset.source.type !== 'embedded') return assetId;
		const d = asset.source.dataUrl;
		return assetId + ':' + d.length + ':' + d.slice(d.length - 24);
	}

	#syncEditSession() {
		const iso = editorStore.isolatedId;
		const node = iso ? docStore.node(iso) : null;
		if (!iso || !node || !isAuthoredMesh(node) || editorStore.isolationTool !== 'model') {
			if (this.#edit) this.#edit.overlay.visible = false;
			if (!iso || !node || !isAuthoredMesh(node)) this.#disposeEditOverlay();
			return;
		}
		const sig = this.#assetSig(node.assetId);
		const obj = this.threeObjects.get(node.id);
		if (!this.#edit || this.#edit.assetId !== node.assetId || this.#edit.sig !== sig) {
			const src = this.#geometryForMeshAsset(node.assetId);
			if (!src) return;
			const overlay = this.#edit?.overlay ?? buildOverlay({ verts: [], faces: [] });
			if (this.#edit && this.#edit.assetId !== node.assetId) {
				this.#edit.overlay.parent?.remove(this.#edit.overlay);
			}
			const bm = bmeshFromGeometry(src);
			const baked = bmeshToGeometry(bm);
			this.#edit = {
				bmesh: bm,
				triToFace: baked.triToFace,
				assetId: node.assetId,
				sig,
				overlay,
				verts: new Set(),
				edges: new Set(),
				faces: new Set(),
				grab: null,
				pick: null
			};
			const live = obj as THREE.Mesh | undefined;
			if (live?.isMesh) {
				live.geometry.dispose();
				live.geometry = baked.geometry.clone();
			} else {
				baked.geometry.dispose();
			}
		}
		if (obj && this.#edit.overlay.parent !== obj) obj.add(this.#edit.overlay);
		this.#edit.overlay.visible = true;
		this.#paintEditOverlay();
	}

	#paintEditOverlay() {
		if (!this.#edit) return;
		syncOverlay(
			this.#edit.overlay,
			this.#edit.bmesh,
			editorStore.editSelectMode,
			this.#edit.verts,
			this.#edit.edges,
			this.#edit.faces
		);
		this.modelSelCount =
			editorStore.editSelectMode === 'vertex'
				? this.#edit.verts.size
				: editorStore.editSelectMode === 'edge'
					? this.#edit.edges.size
					: this.#edit.faces.size;
		this.modelVertCount = this.#edit.bmesh.verts.length;
		this.modelFaceCount = this.#edit.bmesh.faces.length;
	}

	#coreVerts(): Set<number> {
		if (!this.#edit) return new Set();
		return selectedVertSet(
			this.#edit.bmesh,
			editorStore.editSelectMode,
			this.#edit.verts,
			this.#edit.edges,
			this.#edit.faces
		);
	}

	hasModelSelection() {
		return this.modelSelCount > 0;
	}

	clearModelSelection() {
		if (!this.#edit) return;
		this.#edit.verts.clear();
		this.#edit.edges.clear();
		this.#edit.faces.clear();
		this.#paintEditOverlay();
	}

	setEditSelectMode(mode: EditSelectMode) {
		editorStore.editSelectMode = mode;
		this.#paintEditOverlay();
	}

	selectAllModel() {
		if (!this.#edit) return;
		this.#edit.verts = new Set(this.#edit.bmesh.verts.map((_, i) => i));
		this.#edit.edges = new Set();
		for (const [a, b] of edgesOf(this.#edit.bmesh)) this.#edit.edges.add(edgeKey(a, b));
		this.#edit.faces = new Set(this.#edit.bmesh.faces.map((_, i) => i));
		if (editorStore.editSelectMode === 'vertex') {
			this.#edit.edges.clear();
			this.#edit.faces.clear();
		} else if (editorStore.editSelectMode === 'edge') {
			this.#edit.verts.clear();
			this.#edit.faces.clear();
		} else {
			this.#edit.verts.clear();
			this.#edit.edges.clear();
		}
		this.#paintEditOverlay();
	}

	#commitMesh(opts?: { coalesce?: string }) {
		if (!this.#edit) return;
		const node = editorStore.isolatedId ? docStore.node(editorStore.isolatedId) : null;
		if (!node || !isAuthoredMesh(node)) return;
		if (opts?.coalesce) docStore.mark(opts.coalesce);
		else docStore.mark(null);
		const baked = bmeshToGeometry(this.#edit.bmesh);
		const payload = geometryToPayload(baked.geometry);
		const asset = docStore.doc.assets[node.assetId];
		if (asset && asset.source.type === 'embedded') {
			// Replace the source object rather than mutating its dataUrl in
			// place: undo entries hold these by reference (see
			// DocumentStore.#snapshot), so an in-place edit would silently
			// rewrite the mesh bytes inside every earlier history step too,
			// making undo of a model edit a no-op.
			asset.source = { type: 'embedded', dataUrl: payloadToDataUrl(payload) };
		}
		const old = this.#meshGeoCache.get(node.assetId);
		if (old && old !== baked.geometry) old.dispose();
		this.#meshGeoCache.set(node.assetId, baked.geometry);
		this.#meshGen.set(node.assetId, (this.#meshGen.get(node.assetId) ?? 0) + 1);
		this.#edit.triToFace = baked.triToFace;
		this.#edit.sig = this.#assetSig(node.assetId);
		node.stats = { vertices: this.#edit.bmesh.verts.length, triangles: triangleCount(payload) };
		this.syncLinked(node);
		const live = this.threeObjects.get(node.id) as THREE.Mesh | undefined;
		if (live?.isMesh) {
			live.geometry.dispose();
			live.geometry = baked.geometry.clone();
			live.userData.meshGen = this.#meshGen.get(node.assetId);
		}
		this.#paintEditOverlay();
		this.requestSync();
	}

	#applyLivePositions() {
		if (!this.#edit) return;
		const node = editorStore.isolatedId ? docStore.node(editorStore.isolatedId) : null;
		if (!node) return;
		const live = this.threeObjects.get(node.id) as THREE.Mesh | undefined;
		const geo = live?.geometry;
		const pos = geo?.getAttribute('position');
		if (!geo || !pos || pos.count !== this.#edit.bmesh.verts.length) {
			this.#commitMesh({ coalesce: 'model-grab' });
			return;
		}
		for (let i = 0; i < this.#edit.bmesh.verts.length; i++) {
			const v = this.#edit.bmesh.verts[i];
			pos.setXYZ(i, v[0], v[1], v[2]);
		}
		pos.needsUpdate = true;
		geo.computeVertexNormals();
		this.#paintEditOverlay();
	}

	#editPointerDown(e: PointerEvent): boolean {
		if (!this.#edit) this.#syncEditSession();
		if (!this.#edit || this.#edit.grab) return false;
		const hit = this.#pickAt(e);
		if (!hit) return false;
		this.#editConsumedClick = true;
		this.#edit.pick = {
			x: e.clientX,
			y: e.clientY,
			additive: e.shiftKey || e.ctrlKey || e.metaKey,
			hit
		};
		window.addEventListener('pointermove', this.#onEditPickMove);
		window.addEventListener('pointerup', this.#onEditPickUp);
		return true;
	}

	#onEditPickMove = (e: PointerEvent) => {
		const p = this.#edit?.pick;
		if (!p || !this.#edit) return;
		if (p.additive) return;
		if (Math.hypot(e.clientX - p.x, e.clientY - p.y) < 5) return;
		window.removeEventListener('pointermove', this.#onEditPickMove);
		window.removeEventListener('pointerup', this.#onEditPickUp);
		if (p.hit && !this.#hitSelected(p.hit)) this.#applyPick(p.hit, false);
		this.#edit.pick = null;
		this.#beginGrab(e, false);
	};

	#onEditPickUp = () => {
		window.removeEventListener('pointermove', this.#onEditPickMove);
		window.removeEventListener('pointerup', this.#onEditPickUp);
		const p = this.#edit?.pick;
		if (!this.#edit) return;
		this.#edit.pick = null;
		if (p?.hit) this.#applyPick(p.hit, p.additive);
	};

	#pickAt(e: PointerEvent) {
		if (!this.#edit) return null;
		const node = editorStore.isolatedId ? docStore.node(editorStore.isolatedId) : null;
		if (!node) return null;
		const obj = this.threeObjects.get(node.id);
		if (!obj) return null;
		const rect = this.renderer.domElement.getBoundingClientRect();
		const sx = e.clientX - rect.left;
		const sy = e.clientY - rect.top;
		const mode = editorStore.editSelectMode;
		if (mode === 'vertex') {
			const id = pickVertex(this.#edit.bmesh, obj, this.camera, sx, sy, rect.width, rect.height);
			return id === null ? null : { kind: mode, id };
		}
		if (mode === 'edge') {
			const id = pickEdge(this.#edit.bmesh, obj, this.camera, sx, sy, rect.width, rect.height);
			return id === null ? null : { kind: mode, id };
		}
		this.raycaster.setFromCamera(this.#pointerNDC(e), this.camera);
		const id = pickFace(this.raycaster, obj, this.#edit.triToFace);
		return id === null ? null : { kind: mode, id };
	}

	#applyPick(hit: { kind: EditSelectMode; id: string | number }, additive: boolean) {
		if (!this.#edit) return;
		if (!additive) {
			this.#edit.verts.clear();
			this.#edit.edges.clear();
			this.#edit.faces.clear();
		}
		if (hit.kind === 'vertex') {
			const i = hit.id as number;
			if (this.#edit.verts.has(i) && additive) this.#edit.verts.delete(i);
			else this.#edit.verts.add(i);
		} else if (hit.kind === 'edge') {
			const k = hit.id as string;
			if (this.#edit.edges.has(k) && additive) this.#edit.edges.delete(k);
			else this.#edit.edges.add(k);
		} else {
			const i = hit.id as number;
			if (this.#edit.faces.has(i) && additive) this.#edit.faces.delete(i);
			else this.#edit.faces.add(i);
		}
		this.#paintEditOverlay();
	}

	#hitSelected(hit: { kind: EditSelectMode; id: string | number }) {
		if (!this.#edit) return false;
		if (hit.kind === 'vertex') return this.#edit.verts.has(hit.id as number);
		if (hit.kind === 'edge') return this.#edit.edges.has(hit.id as string);
		return this.#edit.faces.has(hit.id as number);
	}

	#beginGrab(e: PointerEvent, alongNormal: boolean) {
		if (!this.#edit) return false;
		const core = this.#coreVerts();
		if (!core.size) return false;
		const node = editorStore.isolatedId ? docStore.node(editorStore.isolatedId) : null;
		if (!node) return false;
		const obj = this.threeObjects.get(node.id);
		if (!obj) return false;
		obj.updateWorldMatrix(true, false);
		const local = selectionCentroid(this.#edit.bmesh, core);
		const origin = local.clone().applyMatrix4(obj.matrixWorld);
		let axis: THREE.Vector3 | null = null;
		if (alongNormal && editorStore.editSelectMode === 'face' && this.#edit.faces.size) {
			axis = averageNormal(this.#edit.bmesh, [...this.#edit.faces]).transformDirection(
				obj.matrixWorld
			);
			axis.normalize();
		}
		const plane = axis
			? new THREE.Plane().setFromNormalAndCoplanarPoint(
					new THREE.Vector3().crossVectors(axis, this.camera.getWorldDirection(new THREE.Vector3())).cross(axis).normalize(),
					origin
				)
			: this.#cameraFacingPlane(origin);
		this.raycaster.setFromCamera(this.#pointerNDC(e), this.camera);
		const p0 = new THREE.Vector3();
		if (!this.raycaster.ray.intersectPlane(plane, p0)) return false;
		docStore.mark('model-grab');
		this.#edit.grab = {
			startVerts: this.#edit.bmesh.verts.map((v) => [v[0], v[1], v[2]] as [number, number, number]),
			weights: grabWeights(
				this.#edit.bmesh,
				core,
				editorStore.modelProportional,
				editorStore.modelPropRadius
			),
			plane,
			p0,
			axis,
			nodeId: node.id
		};
		this.gizmoWasDragging = true;
		window.addEventListener('pointermove', this.#onEditGrabMove);
		window.addEventListener('pointerup', this.#onEditGrabUp);
		return true;
	}

	#onEditGrabMove = (e: PointerEvent) => {
		const grab = this.#edit?.grab;
		if (!grab || !this.#edit) return;
		const obj = this.threeObjects.get(grab.nodeId);
		if (!obj) return;
		this.raycaster.setFromCamera(this.#pointerNDC(e), this.camera);
		const p = new THREE.Vector3();
		if (!this.raycaster.ray.intersectPlane(grab.plane, p)) return;
		let worldDelta = p.clone().sub(grab.p0);
		if (grab.axis) worldDelta = grab.axis.clone().multiplyScalar(worldDelta.dot(grab.axis));
		obj.updateWorldMatrix(true, false);
		const o = obj.worldToLocal(grab.p0.clone());
		const n = obj.worldToLocal(grab.p0.clone().add(worldDelta));
		let dx = n.x - o.x;
		let dy = n.y - o.y;
		let dz = n.z - o.z;
		if (editorStore.snapEnabled) {
			dx = editorStore.snapVal(dx);
			dy = editorStore.snapVal(dy);
			dz = editorStore.snapVal(dz);
		}
		for (let i = 0; i < this.#edit.bmesh.verts.length; i++) {
			const w = grab.weights[i];
			const s = grab.startVerts[i];
			this.#edit.bmesh.verts[i] = [s[0] + dx * w, s[1] + dy * w, s[2] + dz * w];
		}
		this.#applyLivePositions();
	};

	#onEditGrabUp = () => {
		window.removeEventListener('pointermove', this.#onEditGrabMove);
		window.removeEventListener('pointerup', this.#onEditGrabUp);
		if (this.#edit) this.#edit.grab = null;
		this.#commitMesh({ coalesce: 'model-grab' });
	};

	startModelGrab() {
		if (!this.#modelling() || !this.#coreVerts().size) {
			editorStore.toast('Select something to move');
			return;
		}
		const rect = this.renderer.domElement.getBoundingClientRect();
		const fake = {
			clientX: rect.left + rect.width / 2,
			clientY: rect.top + rect.height / 2
		} as PointerEvent;
		this.#beginGrab(fake, editorStore.editSelectMode === 'face');
		editorStore.toast('Move — drag, release to confirm');
	}

	modelExtrude() {
		if (!this.#ensureFaces('Extrude')) return;
		docStore.mark(null);
		const caps = extrudeFaces(this.#edit!.bmesh, [...this.#edit!.faces], 0);
		this.#edit!.faces = new Set(caps);
		this.#commitMesh();
		this.startModelGrab();
	}

	modelInset(amount = 0.2) {
		if (!this.#ensureFaces('Inset')) return;
		docStore.mark(null);
		insetFaces(this.#edit!.bmesh, [...this.#edit!.faces], amount);
		this.#commitMesh();
		editorStore.toast('Inset');
	}

	modelLoopCut() {
		if (!this.#edit) return;
		if (editorStore.editSelectMode !== 'edge' || this.#edit.edges.size !== 1) {
			editorStore.toast('Select one edge, then loop cut');
			return;
		}
		const [a, b] = parseEdge([...this.#edit.edges][0]);
		docStore.mark(null);
		if (!loopCut(this.#edit.bmesh, a, b, 0.5)) {
			editorStore.toast('Loop cut needs a ring of quads');
			return;
		}
		this.clearModelSelection();
		this.#commitMesh();
		editorStore.toast('Loop cut');
	}

	modelBevel(amount = 0.15) {
		if (!this.#edit) return;
		const edges =
			editorStore.editSelectMode === 'edge'
				? [...this.#edit.edges].map(parseEdge)
				: editorStore.editSelectMode === 'face'
					? [...this.#edit.faces].flatMap((fi) => {
							const f = this.#edit!.bmesh.faces[fi];
							const e: [number, number][] = [];
							for (let i = 0; i < f.length; i++) e.push([f[i], f[(i + 1) % f.length]]);
							return e;
						})
					: [];
		if (!edges.length) {
			editorStore.toast('Select edges (or faces) to bevel');
			return;
		}
		docStore.mark(null);
		bevelEdges(this.#edit.bmesh, edges, amount);
		this.clearModelSelection();
		this.#commitMesh();
		editorStore.toast('Bevel');
	}

	modelMerge() {
		if (!this.#edit) return;
		const verts = [...this.#coreVerts()];
		if (verts.length < 2) {
			editorStore.toast('Select at least two vertices to merge');
			return;
		}
		docStore.mark(null);
		if (!mergeVerts(this.#edit.bmesh, verts)) return;
		this.clearModelSelection();
		this.#commitMesh();
		editorStore.toast('Merged');
	}

	modelDelete() {
		if (!this.#edit || !this.hasModelSelection()) {
			editorStore.toast('Select something to delete');
			return;
		}
		const backup = cloneBMesh(this.#edit.bmesh);
		docStore.mark(null);
		let ok = false;
		if (editorStore.editSelectMode === 'face') ok = deleteFaces(this.#edit.bmesh, [...this.#edit.faces]);
		else if (editorStore.editSelectMode === 'edge')
			ok = deleteEdges(this.#edit.bmesh, [...this.#edit.edges].map(parseEdge));
		else ok = deleteVerts(this.#edit.bmesh, [...this.#edit.verts]);
		if (!ok) {
			this.#edit.bmesh = backup;
			editorStore.toast("Can't delete the last faces");
			return;
		}
		this.clearModelSelection();
		this.#commitMesh();
		editorStore.toast('Deleted');
	}

	#ensureFaces(op: string): boolean {
		if (!this.#edit) return false;
		if (editorStore.editSelectMode !== 'face' || !this.#edit.faces.size) {
			editorStore.toast(`${op} needs a face selection (3)`);
			return false;
		}
		return true;
	}

	/**
	 * Push everything a link group shares — shape *and* paint — from `source`
	 * onto its fellow members, and return how many were changed.
	 *
	 * Membership is symmetric, so this runs from whichever copy you happened
	 * to edit; there is no privileged original. Transform is pointedly not
	 * included: two instances that couldn't be moved apart would be pointless.
	 */
	propagateLinked(source: SceneNode): number {
		if (!source.dataLink) return 0;
		const link = source.dataLink;
		const parts = docStore.linkPartsOf(source);
		let touched = 0;
		for (const n of docStore.doc.nodes) {
			if (n.id === source.id || n.dataLink !== link) continue;
			if (isPrimitive(source) && isPrimitive(n)) {
				if (parts.shape) {
					// Type can drift if a member was converted; re-point it so the
					// group can't silently split in half.
					n.type = source.type;
					n.geometry = copyOf(source.geometry);
				}
				if (parts.material) n.materialId = source.materialId;
			} else if (isAuthoredMesh(source) && isAuthoredMesh(n)) {
				if (parts.shape) {
					n.assetId = source.assetId;
					n.stats = { ...source.stats };
				}
				if (parts.material) n.materialId = source.materialId;
			} else if (isImported(source) && isImported(n)) {
				if (parts.material) n.materialOverride = source.materialOverride;
				if (parts.shape) {
					n.assetId = source.assetId;
					n.part = source.part
						? { index: source.part.index, name: source.part.name, center: { ...source.part.center } }
						: null;
				}
			} else {
				continue;
			}
			touched++;
		}
		return touched;
	}

	/**
	 * The one way to change where objects sit, how they're turned or how big
	 * they are, apart from a live drag. Linked copies follow whatever `edit`
	 * does. Mark history before calling.
	 *
	 * `anchored` means a change in position here is only a side effect of a
	 * resize or a turn, so it should travel with it.
	 */
	transform(nodes: SceneNode[], edit: () => void, anchored = true) {
		const follows = captureFollow(nodes);
		edit();
		this.noticeLinkedEdit(applyFollow(follows, anchored));
		this.requestSync();
	}

	/** Change what a link group shares, for this object and anything inside it. */
	setLinkParts(node: SceneNode, patch: Partial<LinkParts>) {
		if (!node.dataLink) return;
		docStore.mark(null);
		const next = { ...docStore.linkPartsOf(node), ...patch };
		for (const n of [node, ...docStore.descendants(node.id)]) {
			if (!n.dataLink) continue;
			docStore.setLinkParts(n, next);
			this.propagateLinked(n);
		}
		editorStore.linkDefaults = { ...next, position: editorStore.linkDefaults.position };
		editorStore.persistSettings();
		this.requestSync();
	}

	/** Link things that already exist. The last one picked leads: the others
	 *  take its shape and colour, and keep their own place, size and turn. */
	linkSelection() {
		const nodes = this.#editableRoots();
		const lead = docStore.node(docStore.selectedIds[docStore.selectedIds.length - 1]);
		if (!lead || nodes.length < 2) {
			editorStore.toast('Select two or more objects to link');
			return;
		}
		const like = nodes.filter((n) => n.id !== lead.id && n.kind === lead.kind && !isGroup(n));
		if (!like.length) {
			editorStore.toast('Only objects of the same kind can be linked');
			return;
		}
		docStore.mark(null);
		if (!lead.dataLink) {
			lead.dataLink = docStore.newId('link');
			lead.linkParts = { ...editorStore.linkDefaults };
		}
		for (const n of like) {
			n.dataLink = lead.dataLink;
			n.linkParts = { ...docStore.linkPartsOf(lead) };
			n.linkFlip = null;
		}
		docStore.tidyLinks();
		this.propagateLinked(lead);
		this.requestSync();
		editorStore.toast(`${like.length + 1} objects now follow each other`);
	}

	selectLinked(node: SceneNode) {
		if (node.dataLink) this.setSelection(docStore.linkGroup(node.dataLink).map((n) => n.id));
	}

	/**
	 * Say — at most once every few seconds, so a slider drag doesn't machine-gun
	 * the toast — that the edit just made reached the rest of the link group.
	 * The Inspector carries the standing explanation; this is the nudge for
	 * someone who is dragging a slider and hasn't looked at the panel.
	 */
	#lastLinkNoticeAt = 0;
	noticeLinkedEdit(count: number) {
		if (count <= 0) return;
		const now = Date.now();
		if (now - this.#lastLinkNoticeAt < 4000) return;
		this.#lastLinkNoticeAt = now;
		editorStore.toast(`${count} linked ${count === 1 ? 'copy' : 'copies'} followed`);
	}

	/** Convenience for UI edit handlers: propagate, then notify. */
	syncLinked(node: SceneNode) {
		this.noticeLinkedEdit(this.propagateLinked(node));
	}

	/**
	 * Break one object out of its link group. Deliberately a single explicit
	 * act covering both halves of the link — shape and paint — because a link
	 * that's half-broken is the confusing state, not a useful one.
	 */
	unlinkNode(node: SceneNode) {
		if (!node.dataLink) {
			editorStore.toast('This object is already independent');
			return;
		}
		docStore.mark(null);
		const others = docStore.unlink(node);
		// A linked group's pieces are linked one by one, so let go of those too.
		for (const d of docStore.descendants(node.id)) docStore.unlink(d);
		this.requestSync();
		editorStore.toast(
			others > 0 ? `${node.name} no longer follows the other ${others}` : `${node.name} is on its own now`
		);
	}

	#outlineGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1));

	#refreshSelectionHighlight() {
		this.selectionHelpers.forEach((line) => {
			this.helpersGroup.remove(line);
			(line.material as THREE.Material).dispose();
		});
		this.selectionHelpers.clear();
		if (editorStore.isolatedId) return;
		const picked = new Set(docStore.selectedIds);
		const linked = new Set<string>();
		for (const id of picked) {
			const n = docStore.node(id);
			if (n?.dataLink) for (const m of docStore.linkGroup(n.dataLink)) if (!picked.has(m.id)) linked.add(m.id);
		}
		const add = (id: string, color: number, opacity: number) => {
			const obj = this.threeObjects.get(id);
			if (!obj) return;
			const line = new THREE.LineSegments(
				this.#outlineGeo,
				new THREE.LineBasicMaterial({ color, transparent: true, opacity, toneMapped: false })
			);
			line.matrixAutoUpdate = false;
			const box = localBounds(obj);
			line.userData.box = box;
			line.visible = !box.isEmpty();
			this.helpersGroup.add(line);
			this.selectionHelpers.set(id, line);
		};
		for (const id of linked) add(id, 0x8fb3d1, 0.75);
		for (const id of picked) add(id, 0xf0b36c, 1);
	}

	/** The outline is the object's own box, so it turns with the object. */
	#placeOutlines() {
		const c = new THREE.Vector3(), z = new THREE.Vector3(), box = new THREE.Matrix4();
		const still = new THREE.Quaternion();
		for (const [id, line] of this.selectionHelpers) {
			const obj = this.threeObjects.get(id);
			if (!obj || !line.visible) continue;
			const b = line.userData.box as THREE.Box3;
			box.compose(b.getCenter(c), still, b.getSize(z).addScalar(0.002));
			line.matrix.multiplyMatrices(obj.matrixWorld, box);
			line.matrixWorldNeedsUpdate = true;
		}
	}

	#updateGuideLabels() {
		const labels = this.#guides.labels;
		if (!labels.length) {
			if (this.guideLabels.length) this.guideLabels = [];
			return;
		}
		this.guideLabels = labels
			.map((l) => ({ ...this.#screenOf(l.at), text: l.text }))
			.filter((l) => l.z <= 1)
			.map(({ x, y, text }) => ({ x, y, text }));
	}

	/**
	 * Map a raycast hit back to the node that owns it. A primitive is a single
	 * Mesh carrying its own nodeId, but an imported model is a whole subtree
	 * whose nodeId lives on the root — the ray hits a *child* mesh with no id
	 * of its own. Walk up to the nearest tagged ancestor so imported models
	 * are clickable in the viewport.
	 */
	#nodeIdFor(obj: THREE.Object3D): string | null {
		let cur: THREE.Object3D | null = obj;
		while (cur && cur !== this.sceneRoot) {
			const id = cur.userData?.nodeId as string | undefined;
			if (id) return id;
			cur = cur.parent;
		}
		return null;
	}

	/** Hidden objects shouldn't be clickable — three's raycaster doesn't check
	 *  `visible` for objects handed to it directly, and an imported model can
	 *  be hidden by its parent rather than on the mesh itself. */
	#isEffectivelyVisible(obj: THREE.Object3D): boolean {
		let cur: THREE.Object3D | null = obj;
		while (cur && cur !== this.sceneRoot) {
			if (!cur.visible) return false;
			cur = cur.parent;
		}
		return true;
	}

	/**
	 * Which object a click on `id` means. Groups behave as one thing: the
	 * first click takes the whole group, and once you're working inside a
	 * group, clicks pick its pieces. `deep` goes straight to the piece.
	 */
	#clickTarget(id: string, deep: boolean): string {
		if (deep) return id;
		const chain: string[] = [];
		let cur = docStore.node(id);
		while (cur) {
			chain.unshift(cur.id);
			cur = cur.parentId ? docStore.node(cur.parentId) : undefined;
		}
		// Work out the group being worked in from what's selected now.
		for (const sid of docStore.selectedIds) {
			const parent = docStore.node(sid)?.parentId;
			const at = parent ? chain.indexOf(parent) : -1;
			if (at >= 0 && at + 1 < chain.length) return chain[at + 1];
		}
		return chain[0];
	}

	/** Double-click steps one level into a group. */
	#onDoubleClick = (e: MouseEvent) => {
		if (editorStore.isolatedId) return;
		const id = this.#pickMeshes(e as PointerEvent);
		if (!id) return;
		const chain: string[] = [];
		let cur = docStore.node(id);
		while (cur) {
			chain.unshift(cur.id);
			cur = cur.parentId ? docStore.node(cur.parentId) : undefined;
		}
		const at = chain.findIndex((c) => docStore.selectedIds.includes(c));
		this.setSelection([chain[Math.min(at + 1, chain.length - 1)]]);
	};

	/** Set by the viewport: opens the right-click menu at a screen position. */
	onContextMenu: ((x: number, y: number) => void) | null = null;

	#onPointerDown = (e: PointerEvent) => {
		if (e.button === 1) return;
		const startX = e.clientX,
			startY = e.clientY;
		const button = e.button;
		const up = (ev: PointerEvent) => {
			// Listen on window, not the canvas: releasing the button outside the
			// viewport (very easy to do now that shift-drag box-selects) meant
			// this never fired and never unregistered, so handlers piled up and
			// all fired together on some later click.
			window.removeEventListener('pointerup', up);
			// Both the drag tools and the marquee release on window and register
			// before this handler does, so by the time we get here they've
			// already flagged that this pointerup closed a drag, not a click.
			if (this.gizmoWasDragging) {
				this.gizmoWasDragging = false;
				return;
			}
			const moved = Math.hypot(ev.clientX - startX, ev.clientY - startY);
			if (moved > 4) return; // was an orbit or pan drag
			const id = this.#pickMeshes(ev);
			if (editorStore.isolatedId) {
				if (button !== 0) return;
				if (this.#edit && !this.#editConsumedClick && !(ev.shiftKey || ev.ctrlKey || ev.metaKey)) {
					this.clearModelSelection();
				}
				this.#editConsumedClick = false;
				return;
			}
			const target = id ? this.#clickTarget(id, ev.metaKey || ev.ctrlKey) : null;
			if (button === 2) {
				// Right-click acts on what's under it, unless that's already
				// part of a bigger selection.
				if (target && !this.#selectedRootUnder(id)) this.setSelection([target]);
				else if (!target) this.setSelection([]);
				this.onContextMenu?.(ev.clientX, ev.clientY);
				return;
			}
			if (target) {
				if (ev.shiftKey) this.toggleSelection(target);
				else this.setSelection([target]);
			} else if (!ev.shiftKey) {
				this.setSelection([]);
			}
		};
		window.addEventListener('pointerup', up);
	};

	focusOnSelection = () => {
		const ids = docStore.selectedIds.length ? docStore.selectedIds : docStore.children(null).map((n) => n.id);
		if (!ids.length) return;
		const box = new THREE.Box3();
		let any = false;
		for (const id of ids) {
			const obj = this.threeObjects.get(id);
			if (obj) {
				box.expandByObject(obj);
				any = true;
			}
		}
		if (!any) return;
		const center = box.getCenter(new THREE.Vector3());
		const size = box.getSize(new THREE.Vector3()).length();
		this.#flyTo({ target: center, radius: Math.max(this.controls.minDistance, size * 1.7) });
	};

	// ---- camera moves -----------------------------------------------------------
	#cam: { t: number; from: { t: THREE.Vector3; r: number; th: number; ph: number }; to: { t: THREE.Vector3; r: number; th: number; ph: number } } | null = null;

	#flyTo(to: { target?: THREE.Vector3; radius?: number; theta?: number; phi?: number }) {
		const s = this.controls.spherical;
		let th = to.theta ?? s.theta;
		// Go the short way round.
		while (th - s.theta > Math.PI) th -= Math.PI * 2;
		while (th - s.theta < -Math.PI) th += Math.PI * 2;
		const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
		this.#cam = {
			t: still ? 1 : 0,
			from: { t: this.controls.target.clone(), r: s.radius, th: s.theta, ph: s.phi },
			to: { t: to.target ?? this.controls.target.clone(), r: to.radius ?? s.radius, th, ph: to.phi ?? s.phi }
		};
	}
	#stepCamera() {
		const c = this.#cam;
		if (!c) return;
		c.t = Math.min(1, c.t + 1 / 14);
		const k = 1 - Math.pow(1 - c.t, 3);
		const mix = (a: number, b: number) => a + (b - a) * k;
		this.controls.target.lerpVectors(c.from.t, c.to.t, k);
		this.controls.spherical.set(mix(c.from.r, c.to.r), mix(c.from.ph, c.to.ph), mix(c.from.th, c.to.th));
		if (c.t >= 1) this.#cam = null;
	}
	/** Look from a standard side. */
	setView(side: 'front' | 'back' | 'left' | 'right' | 'top' | 'corner') {
		const flat = Math.PI / 2;
		const views = {
			front: [0, flat], back: [Math.PI, flat], right: [flat, flat], left: [-flat, flat], top: [0, 0.0601], corner: [0.65, 1.05]
		} as const;
		this.#flyTo({ theta: views[side][0], phi: views[side][1] });
	}
	zoomBy(factor: number) {
		const r = this.controls.spherical.radius * factor;
		this.#flyTo({ radius: Math.max(this.controls.minDistance, Math.min(this.controls.maxDistance, r)) });
	}

	// ---- spec plate ---------------------------------------------------------
	#updateSpecPlate() {
		const sizes: Record<string, Vec3> = {};
		let tris = 0;
		for (const n of docStore.selectionRoots().slice(0, 300)) {
			const o = this.threeObjects.get(n.id);
			if (!o) continue;
			o.updateWorldMatrix(true, true);
			tris += countTris(o);
			const d = this.dimensionsOf(n);
			if (d) sizes[n.id] = { x: d.x, y: d.y, z: d.z };
		}
		this.selectionSizes = sizes;
		this.selectionTris = tris;
		const all = new THREE.Box3();
		for (const n of docStore.selectionRoots().slice(0, 300)) {
			const b = this.worldBoxOf(n);
			if (b && !b.isEmpty()) all.union(b);
		}
		const { x, y, z } = all.getSize(new THREE.Vector3());
		this.overallSize = all.isEmpty() ? null : { x, y, z };
		this.#drawGhosts();
	}

	// ---- CRUD ---------------------------------------------------------------
	addPrimitive(type: PrimitiveType) {
		if (editorStore.isolatedId) {
			editorStore.toast('Press Esc to finish editing points first');
			return;
		}
		docStore.mark(null);
		const sel = docStore.selectedIds;
		const soleSelected = sel.length === 1 ? docStore.node(sel[0]) : undefined;
		const parentId = soleSelected && isGroup(soleSelected) ? soleSelected.id : null;
		const materialId = docStore.newId('m');
		docStore.doc.materials[materialId] = defaultMaterial(randomPaletteColor());
		const node: PrimitiveNode = {
			id: docStore.newId(),
			parentId,
			name: docStore.nextName(GEO_DEFS[type].label),
			kind: 'primitive',
			type,
			visible: true,
			locked: false,
			dataLink: null,
			transform: {
				...defaultTransform(),
				position: { x: 0, y: defaultGroundY(type), z: 0 }
			},
			geometry: { ...GEO_DEFS[type].defaults },
			materialId,
			castShadow: true,
			receiveShadow: true
		};
		docStore.doc.nodes.push(node);
		// Synchronous, not requestSync() — setSelection() below needs node.id
		// to already resolve in threeObjects if "Orbit around selection" is on,
		// not next-frame (see the same note on duplicateSelection()).
		this.syncScene();
		// The store's own copy: the one pushed above is no longer what's live.
		this.#settle(docStore.node(node.id)!);
		this.setSelection([node.id]);
	}

	/** Put a new object where the view is looking, on the ground, stepping
	 *  sideways until it isn't inside something. */
	#settle(node: SceneNode) {
		const b = this.worldBoxOf(node);
		if (!b || b.isEmpty()) return;
		const others = this.#snapTargets([node], []);
		const look = this.controls.target;
		const goal = new THREE.Vector3(Math.round(look.x * 2) / 2, 0, Math.round(look.z * 2) / 2);
		const c = b.getCenter(new THREE.Vector3());
		b.translate(new THREE.Vector3(goal.x - c.x, -b.min.y, goal.z - c.z));
		const width = b.max.x - b.min.x;
		for (let i = 0; i < 60; i++) {
			const hit = others.find(
				(t) => t.min.x < b.max.x && t.max.x > b.min.x && t.min.y < b.max.y && t.max.y > b.min.y && t.min.z < b.max.z && t.max.z > b.min.z
			);
			if (!hit) break;
			b.translate(new THREE.Vector3(hit.max.x - b.min.x + Math.max(0.2, width * 0.2), 0, 0));
		}
		const now = this.worldBoxOf(node)!;
		for (const a of ['x', 'y', 'z'] as Axis[]) this.nudgeWorld(node, a, b.min[a] - now.min[a]);
		this.syncScene();
	}

	addGroup() {
		if (editorStore.isolatedId) {
			editorStore.toast('Press Esc to finish editing points first');
			return;
		}
		docStore.mark(null);
		const node: GroupNode = {
			id: docStore.newId(),
			parentId: null,
			name: docStore.nextName('Group'),
			kind: 'group',
			visible: true,
			locked: false,
			dataLink: null,
			transform: defaultTransform()
		};
		docStore.doc.nodes.push(node);
		this.syncScene();
		this.setSelection([node.id]);
	}

	/**
	 * Register a freshly-loaded model (already run through normalizeImport())
	 * as an Asset + ImportedNode. normalizeImport() bakes a centered/grounded
	 * position and a uniform scale directly onto `object`; we lift those into
	 * node.transform — the single source of truth the sync loop re-applies
	 * every frame — and reset the cached template to identity, so cloning it
	 * for further placements doesn't double-apply the offset.
	 */
	addImportedObject(
		object: THREE.Object3D,
		meta: { name: string; format: Asset['format']; source: AssetSource; stats: { meshes: number; triangles: number } }
	) {
		if (editorStore.isolatedId) {
			editorStore.toast('Press Esc to finish editing points first');
			return;
		}
		docStore.mark(null);

		const groundedY = object.position.y;
		const scale = { x: object.scale.x, y: object.scale.y, z: object.scale.z };
		object.position.set(0, 0, 0);
		object.scale.set(1, 1, 1);

		const assetId = docStore.newId('a');
		const asset: Asset = { id: assetId, name: meta.name, kind: 'model', format: meta.format, source: meta.source };
		docStore.doc.assets[assetId] = asset;
		this.#assetCache.set(assetId, object);

		const sel = docStore.selectedIds;
		const soleSelected = sel.length === 1 ? docStore.node(sel[0]) : undefined;
		const parentId = soleSelected && isGroup(soleSelected) ? soleSelected.id : null;

		const node: ImportedNode = {
			id: docStore.newId(),
			parentId,
			name: meta.name,
			kind: 'imported',
			assetId,
			materialOverride: null,
			visible: true,
			locked: false,
			dataLink: null,
			transform: {
				position: {
					x: 0,
					y: round3(groundedY),
					z: 0
				},
				rotation: { x: 0, y: 0, z: 0 },
				scale
			},
			castShadow: true,
			receiveShadow: true,
			stats: meta.stats,
			part: null
		};
		docStore.doc.nodes.push(node);
		this.syncScene();
		this.#settle(docStore.node(node.id)!);
		this.setSelection([node.id]);
		editorStore.toast('Added ' + meta.name);
	}

	/**
	 * Same asset-registration as addImportedObject(), but for a model the user
	 * chose to bring in as separate objects: one Asset + cached template as
	 * before, but a GroupNode carrying the normalize/ground transform, with
	 * one ImportedNode per part underneath it at identity local transform.
	 * Because three.js composes parent*child transforms, the group renders
	 * identically to a merged import — the parts are just independently
	 * selectable, movable and recolourable now.
	 */
	addImportedObjectSplit(
		object: THREE.Object3D,
		parts: ImportPart[],
		meta: { name: string; format: Asset['format']; source: AssetSource; stats: { meshes: number; triangles: number } }
	) {
		if (editorStore.isolatedId) {
			editorStore.toast('Press Esc to finish editing points first');
			return;
		}
		docStore.mark(null);

		const groundedY = object.position.y;
		const scale = { x: object.scale.x, y: object.scale.y, z: object.scale.z };
		object.position.set(0, 0, 0);
		object.scale.set(1, 1, 1);

		const assetId = docStore.newId('a');
		const asset: Asset = { id: assetId, name: meta.name, kind: 'model', format: meta.format, source: meta.source };
		docStore.doc.assets[assetId] = asset;
		this.#assetCache.set(assetId, object);

		const sel = docStore.selectedIds;
		const soleSelected = sel.length === 1 ? docStore.node(sel[0]) : undefined;
		const parentId = soleSelected && isGroup(soleSelected) ? soleSelected.id : null;
		const siblingCount = docStore.children(parentId).length;

		const groupNode: GroupNode = {
			id: docStore.newId(),
			parentId,
			name: meta.name,
			kind: 'group',
			visible: true,
			locked: false,
			dataLink: null,
			transform: {
				position: {
					x: round3((siblingCount % 4) * 1.4 - 2),
					y: round3(groundedY),
					z: round3(Math.floor(siblingCount / 4) * 1.4)
				},
				rotation: { x: 0, y: 0, z: 0 },
				scale
			}
		};
		docStore.doc.nodes.push(groupNode);

		for (const part of parts) {
			const node: ImportedNode = {
				id: docStore.newId(),
				parentId: groupNode.id,
				name: part.name,
				kind: 'imported',
				assetId,
				materialOverride: null,
				visible: true,
				locked: false,
			dataLink: null,
				// Pivoting the node at the part's own geometry centre (rather than
				// identity, i.e. the whole file's shared origin) is what gives it a
				// sane rotate/scale gizmo — see #buildImportedObject() for the other
				// half of this: the wrapper that keeps the part rendering exactly
				// where it originally sat once its own origin has moved like this.
				transform: { ...defaultTransform(), position: { ...part.center } },
				castShadow: true,
				receiveShadow: true,
				stats: part.stats,
				part: { index: part.index, name: part.name, center: part.center }
			};
			docStore.doc.nodes.push(node);
		}
		this.syncScene();
		this.setSelection([groupNode.id]);
		editorStore.toast(`Added ${meta.name} as ${parts.length} objects`);
	}

	// ---- asset registry (used by the model library to restore models) -------
	hasAsset(assetId: string) {
		return this.#assetCache.has(assetId);
	}

	/**
	 * Install a freshly re-loaded model as the template for an asset that
	 * already has nodes pointing at it (the restore-after-reload path, as
	 * opposed to addImportedObject() which also creates a node). Normalizes
	 * then resets to identity so the template sits in the same frame of
	 * reference the nodes' already-saved transforms expect.
	 */
	registerRestoredAsset(assetId: string, object: THREE.Object3D) {
		normalizeImport(object);
		object.position.set(0, 0, 0);
		object.scale.set(1, 1, 1);
		this.#assetCache.set(assetId, object);
		this.requestSync();
	}

	/** Start overriding an imported model's materials with one editable
	 *  document material, so a model that arrived unpainted (or just wrong)
	 *  can be recoloured without touching the source file. */
	enableMaterialOverride(node: ImportedNode) {
		if (node.materialOverride) return;
		docStore.mark(null);
		const id = docStore.newId('m');
		docStore.doc.materials[id] = defaultMaterial('#b7b0a6');
		node.materialOverride = id;
		this.requestSync();
	}

	/** Drop the override and go back to the materials in the source file. */
	clearMaterialOverride(node: ImportedNode) {
		if (!node.materialOverride) return;
		docStore.mark(null);
		node.materialOverride = null;
		this.requestSync();
	}

	/** Assets referenced by imported nodes whose geometry isn't loaded in this
	 *  session — i.e. the ones currently drawn as placeholder boxes. */
	missingAssetIds(): string[] {
		const missing = new Set<string>();
		for (const node of docStore.doc.nodes) {
			if (isImported(node) && !this.#assetCache.has(node.assetId)) missing.add(node.assetId);
		}
		return [...missing];
	}

	deleteSelection() {
		const ids = docStore.selectedIds.filter((id) => !docStore.isLocked(id));
		if (!ids.length) {
			if (docStore.selectedIds.length) editorStore.toast('Selection is locked');
			return;
		}
		docStore.mark(null);
		docStore.remove(ids);
		this.requestSync();
	}

	selectGroupContents() {
		const next: string[] = [];
		for (const id of docStore.selectedIds) {
			const n = docStore.node(id);
			if (n && isGroup(n)) {
				for (const d of docStore.descendants(id)) next.push(d.id);
			} else {
				next.push(id);
			}
		}
		if (!next.length) {
			editorStore.toast('This group is empty');
			return;
		}
		this.setSelection(next);
	}

	materialUserCount(id: string): number {
		let n = 0;
		for (const node of docStore.doc.nodes) {
			if ((isPrimitive(node) || isAuthoredMesh(node)) && node.materialId === id) n++;
			else if (isImported(node) && node.materialOverride === id) n++;
		}
		return n;
	}

	#editableRoots() {
		return docStore.selectionRoots().filter((n) => !docStore.isLocked(n.id));
	}

	/** Selection roots the size tools may change. Locked objects are left
	 *  alone, the same as every other arrange tool; when nothing is left the
	 *  user is told why rather than the click doing nothing. */
	#sizeTargets(): SceneNode[] | null {
		const roots = docStore.selectionRoots();
		if (!roots.length) return null;
		const free = roots.filter((n) => !docStore.isLocked(n.id));
		if (!free.length) {
			editorStore.toast(roots.length === 1 ? `${roots[0].name} is locked` : 'Everything selected is locked');
			return null;
		}
		return free;
	}

	/** Bounding-box width of a live object, used to space duplicates apart. */
	widthOf(id: string): number {
		const o = this.threeObjects.get(id);
		if (!o) return 0.5;
		o.updateWorldMatrix(true, true);
		const s = new THREE.Box3().setFromObject(o).getSize(new THREE.Vector3());
		return isFinite(s.x) && s.x > 0.01 ? s.x : 0.5;
	}

	/**
	 * Copy the selection. The first copy lands beside the original. Move it
	 * where you want it and copy again, and the next one takes the same step,
	 * so a fence or a staircase is one placement and a few key presses.
	 */
	duplicateSelection(linked = false) {
		if (editorStore.isolatedId) {
			editorStore.toast('Go back to the scene (Esc) to copy');
			return;
		}
		// Roots only. Copying a group *and* something inside it would clone that
		// child twice: once with its parent, once on its own.
		const roots = docStore.selectionRoots();
		if (!roots.length) return;
		const last = this.#lastCopy;
		const again =
			!!last && last.to.length === roots.length && last.to.every((id) => roots.some((r) => r.id === id)) &&
			last.from.every((id) => docStore.node(id));
		const from = again ? last!.to : roots.map((n) => n.id);
		const link = linked ? { ...editorStore.linkDefaults } : null;
		docStore.mark(null);
		const to: string[] = [];
		from.forEach((id, i) => {
			const node = docStore.node(id)!;
			// Repeating a linked copy keeps making linked copies.
			const nid = docStore.duplicate(id, link ?? (again ? last!.link : null));
			if (!nid) return;
			const copy = docStore.node(nid)!;
			if (again) this.#repeatStep(docStore.node(last!.from[i])!, node, copy);
			else {
				const w = Math.max(0.1, this.widthOf(id));
				const step = editorStore.snapEnabled ? Math.max(editorStore.snapStep, Math.ceil(w / editorStore.snapStep) * editorStore.snapStep) : w * 1.15;
				copy.transform.position.x = round3(node.transform.position.x + step);
			}
			to.push(nid);
		});
		this.#lastCopy = { from, to, link: link ?? (again ? last!.link : null) };
		this.syncScene();
		this.setSelection(to);
		const n = to.length;
		if (again) editorStore.toast('Same step again');
		else editorStore.toast(linked ? `Linked ${n === 1 ? 'copy' : 'copies'} made` : `${n === 1 ? 'Copy' : n + ' copies'} made`);
	}

	/** Put `c` as far past `b` as `b` is past `a`, turning included. */
	#repeatStep(a: SceneNode, b: SceneNode, c: SceneNode) {
		const mat = (n: SceneNode) => {
			const t = n.transform;
			return new THREE.Matrix4().compose(
				new THREE.Vector3(t.position.x, t.position.y, t.position.z), eulerQuat(t.rotation), new THREE.Vector3(1, 1, 1)
			);
		};
		const step = mat(b).multiply(mat(a).invert());
		const p = new THREE.Vector3(), q = new THREE.Quaternion();
		step.multiply(mat(b)).decompose(p, q, new THREE.Vector3());
		c.transform.position = { x: round3(p.x), y: round3(p.y), z: round3(p.z) };
		c.transform.rotation = quatDegrees(q);
	}

	/** Copies in a line: `gap` is the clear space between them. */
	repeatInLine(count: number, axis: Axis, gap: number, linked: boolean) {
		const roots = this.#editableRoots();
		if (!roots.length || count < 2) return;
		const step = this.#lineStep(roots, axis, gap);
		if (step === null) return;
		this.#repeat(roots, count, linked, (copy, i) => this.nudgeWorld(copy, axis, step * i));
	}
	/** From one copy to the next: its own size plus the gap. A gap below zero
	 *  runs the other way. */
	#lineStep(roots: SceneNode[], axis: Axis, gap: number): number | null {
		const box = new THREE.Box3();
		for (const n of roots) {
			const b = this.worldBoxOf(n);
			if (b && !b.isEmpty()) box.union(b);
		}
		return box.isEmpty() ? null : (box.max[axis] - box.min[axis] + Math.abs(gap)) * (gap < 0 ? -1 : 1);
	}

	/** Copies around a circle through the original, turned to face the middle. */
	repeatInCircle(count: number, radius: number, linked: boolean) {
		const roots = this.#editableRoots();
		if (!roots.length || count < 2) return;
		this.#repeat(roots, count, linked, (copy, i) => {
			const obj = this.threeObjects.get(copy.id);
			if (!obj) return;
			const a = (i / count) * Math.PI * 2;
			const dq = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), a);
			const parent = obj.parent ?? this.sceneRoot;
			const at = obj.getWorldPosition(new THREE.Vector3());
			const middle = at.clone().sub(new THREE.Vector3(0, 0, radius));
			const local = parent.worldToLocal(at.sub(middle).applyQuaternion(dq).add(middle));
			const pq = parent.getWorldQuaternion(new THREE.Quaternion()).invert();
			copy.transform.position = { x: round3(local.x), y: round3(local.y), z: round3(local.z) };
			copy.transform.rotation = quatDegrees(pq.multiply(dq).multiply(obj.getWorldQuaternion(new THREE.Quaternion())));
		});
	}

	#repeat(roots: SceneNode[], count: number, linked: boolean, place: (copy: SceneNode, i: number) => void) {
		docStore.mark(null);
		const link = linked ? { ...editorStore.linkDefaults } : null;
		const all = roots.map((n) => n.id);
		for (const root of roots) {
			const made: string[] = [];
			for (let i = 1; i < count; i++) {
				const id = docStore.duplicate(root.id, link);
				if (id) made.push(id);
			}
			this.syncScene();
			made.forEach((id, i) => {
				const n = docStore.node(id)!;
				place(n, i + 1);
			});
			all.push(...made);
		}
		this.syncScene();
		this.setSelection(all);
	}

	/** Shapes that look the same reflected along an axis don't need a negative
	 *  scale to be mirrored; turning them the other way is enough. */
	#symmetric(n: SceneNode, axis: Axis): boolean {
		if (!isPrimitive(n)) return false;
		switch (n.type) {
			case 'box': case 'sphere': case 'capsule': case 'octa': case 'plane': case 'circle': case 'ring': case 'torus': case 'tube':
				return true;
			case 'cylinder':
				return axis !== 'y' || n.geometry.radiusTop === n.geometry.radiusBottom;
			case 'cone': case 'lathe': case 'star':
				return axis !== 'y';
			case 'wedge': case 'stairs':
				return axis === 'z';
			default:
				return false;
		}
	}

	/** Reflect a node in its parent's space across the plane `axis = at`. */
	#reflect(n: SceneNode, axis: Axis, at: number) {
		const t = n.transform;
		t.position[axis] = round3(2 * at - t.position[axis]);
		const q = eulerQuat(t.rotation);
		q.set(axis === 'x' ? q.x : -q.x, axis === 'y' ? q.y : -q.y, axis === 'z' ? q.z : -q.z, q.w);
		t.rotation = quatDegrees(q);
		if (this.#symmetric(n, axis)) {
			const flip = { x: 1, y: 1, z: 1, ...(n.linkFlip ?? {}) };
			flip[axis] *= -1;
			n.linkFlip = flip;
		} else t.scale[axis] = round3(-t.scale[axis]);
	}

	/**
	 * The table-leg move. With a top and one leg selected, puts a copy of the
	 * leg on every matching side of the top. The copies stay linked, position
	 * included, so pulling one leg in pulls all of them in.
	 */
	copyAcross(axes: Axis[]) {
		const plan = this.#acrossPlan(axes);
		if (!plan.pieces.length) {
			editorStore.toast(plan.why);
			return;
		}
		docStore.mark(null);
		const made: string[] = [];
		for (const { node, mid, flips } of plan.pieces) {
			const link: LinkParts = { ...editorStore.linkDefaults, shape: true, size: true, rotation: true, position: true };
			if (node.dataLink) docStore.setLinkParts(node, { ...docStore.linkPartsOf(node), position: true });
			for (const flip of flips) {
				const id = docStore.duplicate(node.id, link);
				if (!id) continue;
				const copy = docStore.node(id)!;
				for (const a of flip) this.#reflect(copy, a, mid[a]);
				made.push(id);
			}
		}
		this.syncScene();
		this.setSelection([plan.pieces[0].node.id]);
		editorStore.gizmoMode = 'translate';
		editorStore.toast(`${made.length} linked ${made.length === 1 ? 'copy' : 'copies'} placed. Edit one and they all change`);
	}

	/** Which pieces get mirrored across the biggest thing selected, and which ways. */
	#acrossPlan(axes: Axis[]): { pieces: { node: SceneNode; mid: THREE.Vector3; flips: Axis[][] }[]; why: string } {
		const sized = docStore.selectionRoots()
			.map((n) => ({ n, b: this.worldBoxOf(n) }))
			.filter((x): x is { n: SceneNode; b: THREE.Box3 } => !!x.b && !x.b.isEmpty());
		if (sized.length < 2) return { pieces: [], why: 'Select the piece to copy and the bigger thing it belongs to' };
		const area = (b: THREE.Box3) => (b.max.x - b.min.x) * (b.max.z - b.min.z);
		sized.sort((a, b) => area(b.b) - area(a.b));
		const middle = sized[0].b.getCenter(new THREE.Vector3());
		const pieces = [];
		for (const { n, b } of sized.slice(1)) {
			const c = b.getCenter(new THREE.Vector3());
			// A piece already on the centre line has nothing to mirror there.
			const use = axes.filter((a) => Math.abs(c[a] - middle[a]) > 0.01);
			const flips: Axis[][] = [];
			for (let mask = 1; mask < 1 << use.length; mask++) flips.push(use.filter((_, i) => mask & (1 << i)));
			const parent = this.threeObjects.get(n.id)!.parent ?? this.sceneRoot;
			if (flips.length) pieces.push({ node: n, mid: parent.worldToLocal(middle.clone()), flips });
		}
		return { pieces, why: pieces.length ? '' : 'That piece is already in the middle' };
	}

	// ---- repeat: what it's about to make -------------------------------------------
	/** How many copies the open Repeat panel would make. */
	repeatCount = $state(0);
	/** Why it would make none. */
	repeatWhy = $state('');

	runRepeat() {
		const r = editorStore.repeat;
		if (r.how === 'line') this.repeatInLine(r.many, r.axis, r.gap, r.linked);
		else if (r.how === 'circle') this.repeatInCircle(r.many, r.radius, r.linked);
		else this.copyAcross([...ACROSS[r.across]]);
	}

	/** See-through copies while the Repeat panel is open. Redrawn after every
	 *  change, so they follow the original if you move it. */
	#drawGhosts() {
		const r = editorStore.repeat;
		if (!r.open || editorStore.isolatedId) {
			if (this.#ghosts.group.children.length) this.#ghosts.clear();
			return;
		}
		const roots = this.#editableRoots();
		const items: { meshes: THREE.Mesh[]; places: THREE.Matrix4[] }[] = [];
		this.repeatWhy = roots.length ? '' : 'Select something to repeat';
		if (r.how === 'corners') {
			const plan = this.#acrossPlan([...ACROSS[r.across]]);
			this.repeatWhy = plan.why;
			for (const { node, mid, flips } of plan.pieces) {
				const parent = (this.threeObjects.get(node.id)!.parent ?? this.sceneRoot).matrixWorld;
				const back = parent.clone().invert();
				const places = flips.map((flip) => {
					const m = new THREE.Matrix4();
					for (const a of flip) {
						const i = 'xyz'.indexOf(a);
						m.elements[i * 5] = -1;
						m.elements[12 + i] = 2 * mid[a];
					}
					return m.premultiply(parent).multiply(back);
				});
				items.push({ meshes: this.#meshesIn([node]), places });
			}
		} else if (r.how === 'line') {
			const step = this.#lineStep(roots, r.axis, r.gap);
			const places = Array.from({ length: step === null ? 0 : r.many - 1 }, (_, i) => {
				const v = new THREE.Vector3();
				v[r.axis] = step! * (i + 1);
				return new THREE.Matrix4().makeTranslation(v);
			});
			if (roots.length) items.push({ meshes: this.#meshesIn(roots), places });
		} else
			for (const n of roots) {
				const middle = this.threeObjects.get(n.id)!.getWorldPosition(new THREE.Vector3()).sub(new THREE.Vector3(0, 0, r.radius));
				const places = Array.from({ length: r.many - 1 }, (_, i) =>
					new THREE.Matrix4().makeRotationY(((i + 1) / r.many) * Math.PI * 2)
						.premultiply(new THREE.Matrix4().makeTranslation(middle))
						.multiply(new THREE.Matrix4().makeTranslation(middle.clone().negate()))
				);
				items.push({ meshes: this.#meshesIn([n]), places });
			}
		this.repeatCount = r.how === 'corners' ? items.reduce((n, i) => n + i.places.length, 0) : roots.length * (r.many - 1);
		this.#ghosts.show(items);
	}
	refreshRepeat() {
		if (this.scene) this.#drawGhosts();
	}

	#clipboard: string[] = [];
	copyToClipboard() {
		this.#clipboard = docStore.selectionRoots().map((n) => n.id);
		if (this.#clipboard.length) editorStore.toast('Copied');
	}
	paste() {
		const ids = this.#clipboard.filter((id) => docStore.node(id));
		if (!ids.length) {
			editorStore.toast('Nothing to paste');
			return;
		}
		docStore.mark(null);
		const to = ids.map((id) => docStore.duplicate(id)).filter((id): id is string => !!id);
		for (const id of to) {
			const p = docStore.node(id)!.transform.position;
			p.x = round3(p.x + 0.25);
			p.z = round3(p.z + 0.25);
		}
		this.syncScene();
		this.setSelection(to);
	}

	setVisible(ids: string[], visible: boolean) {
		if (!ids.length) return;
		docStore.mark(null);
		for (const id of ids) {
			const n = docStore.node(id);
			if (n) n.visible = visible;
		}
		this.requestSync();
	}
	showAll() {
		this.setVisible(docStore.doc.nodes.filter((n) => !n.visible).map((n) => n.id), true);
	}
	toggleLock() {
		const nodes = docStore.selectionRoots();
		if (!nodes.length) return;
		docStore.mark(null);
		const lock = !nodes.every((n) => n.locked);
		for (const n of nodes) n.locked = lock;
		this.requestSync();
		editorStore.toast(lock ? 'Locked' : 'Unlocked');
	}

	groupSelection() {
		const sel = docStore.selectedIds;
		if (sel.length < 1) return;
		docStore.mark(null);
		this.syncScene(); // matrices must be current before we read them
		const soleParent = docStore.node(sel[0])?.parentId ?? null;
		const parentObj = soleParent ? this.threeObjects.get(soleParent) : this.sceneRoot;
		if (!parentObj) return;
		parentObj.updateMatrixWorld(true);

		const centroid = new THREE.Vector3();
		let count = 0;
		for (const id of sel) {
			const obj = this.threeObjects.get(id);
			if (obj) {
				const wp = new THREE.Vector3();
				obj.getWorldPosition(wp);
				centroid.add(wp);
				count++;
			}
		}
		if (count) centroid.divideScalar(count);

		const groupNode: GroupNode = {
			id: docStore.newId(),
			parentId: soleParent,
			name: docStore.nextName('Group'),
			kind: 'group',
			visible: true,
			locked: false,
			dataLink: null,
			transform: { ...defaultTransform(), position: { x: centroid.x, y: centroid.y, z: centroid.z } }
		};
		docStore.doc.nodes.push(groupNode);

		const parentWorldMatrix = parentObj.matrixWorld.clone();
		const trueGroupWorld = new THREE.Matrix4().multiplyMatrices(
			parentWorldMatrix,
			new THREE.Matrix4().compose(centroid, new THREE.Quaternion(), new THREE.Vector3(1, 1, 1))
		);
		const groupWorldInverse = new THREE.Matrix4().copy(trueGroupWorld).invert();

		for (const id of sel) {
			const node = docStore.node(id);
			const obj = this.threeObjects.get(id);
			if (!node || !obj) continue;
			const childWorld = obj.matrixWorld.clone();
			const localMatrix = new THREE.Matrix4().multiplyMatrices(groupWorldInverse, childWorld);
			const pos = new THREE.Vector3(),
				quat = new THREE.Quaternion(),
				scl = new THREE.Vector3();
			localMatrix.decompose(pos, quat, scl);
			const euler = new THREE.Euler().setFromQuaternion(quat, 'XYZ');
			node.transform.position = { x: pos.x, y: pos.y, z: pos.z };
			node.transform.rotation = { x: R2D(euler.x), y: R2D(euler.y), z: R2D(euler.z) };
			node.transform.scale = { x: scl.x, y: scl.y, z: scl.z };
			node.parentId = groupNode.id;
		}
		// Synchronous, not requestSync() — see the same note in
		// duplicateSelection(): setSelection() below needs groupNode.id to
		// already resolve in threeObjects, not next-frame.
		this.syncScene();
		this.setSelection([groupNode.id]);
		editorStore.toast(`Grouped ${sel.length} object(s)`);
	}

	ungroupSelection() {
		if (docStore.selectedIds.length !== 1) return;
		const groupNode = docStore.node(docStore.selectedIds[0]);
		if (!groupNode || !isGroup(groupNode)) return;
		docStore.mark(null);
		this.syncScene();
		const groupObj = this.threeObjects.get(groupNode.id);
		if (!groupObj) return;
		groupObj.updateMatrixWorld(true);
		const newParentId = groupNode.parentId;
		const newParentObj = newParentId ? this.threeObjects.get(newParentId) : this.sceneRoot;
		if (!newParentObj) return;
		newParentObj.updateMatrixWorld(true);
		const newParentInverse = new THREE.Matrix4().copy(newParentObj.matrixWorld).invert();

		const children = docStore.children(groupNode.id);
		const childIds = children.map((c) => c.id);
		for (const node of children) {
			const obj = this.threeObjects.get(node.id);
			if (!obj) continue;
			const childWorld = obj.matrixWorld.clone();
			const localMatrix = new THREE.Matrix4().multiplyMatrices(newParentInverse, childWorld);
			const pos = new THREE.Vector3(),
				quat = new THREE.Quaternion(),
				scl = new THREE.Vector3();
			localMatrix.decompose(pos, quat, scl);
			const euler = new THREE.Euler().setFromQuaternion(quat, 'XYZ');
			node.transform.position = { x: pos.x, y: pos.y, z: pos.z };
			node.transform.rotation = { x: R2D(euler.x), y: R2D(euler.y), z: R2D(euler.z) };
			node.transform.scale = { x: scl.x, y: scl.y, z: scl.z };
			node.parentId = newParentId;
		}
		docStore.doc.nodes = docStore.doc.nodes.filter((n) => n.id !== groupNode.id);
		// Synchronous — the children just got new world transforms above, and
		// setSelection() below reads current object positions to recentre the
		// orbit pivot; requestSync() wouldn't apply those until next frame.
		this.syncScene();
		this.setSelection(childIds);
		editorStore.toast('Ungrouped');
	}

	isAncestorOf(ancestorId: string, id: string) {
		let n = docStore.node(id);
		while (n && n.parentId) {
			if (n.parentId === ancestorId) return true;
			n = docStore.node(n.parentId);
		}
		return false;
	}

	/**
	 * Move a whole set of nodes at once — what a hierarchy drag actually does,
	 * since dragging one row of a multi-selection is meant to carry the rest.
	 *
	 * `beforeId` places them among their new siblings (null = last), so this
	 * covers both "drop into that group" and "drop between these two rows".
	 * Anything already inside the moving set is skipped: a subtree travels with
	 * its root, and a node can't become its own descendant.
	 *
	 * World positions are preserved across the reparent, so nothing visibly
	 * jumps — that needs a sync in the middle to get the new parent matrices.
	 */
	moveNodes(ids: string[], newParentId: string | null, beforeId: string | null = null) {
		const moving = docStore
			.rootsOf(ids)
			.filter((n) => n.id !== newParentId && !(newParentId && this.isAncestorOf(n.id, newParentId)));
		if (!moving.length) return;

		const sameParent = moving.every((n) => (n.parentId ?? null) === (newParentId ?? null));
		if (sameParent && beforeId === null) return;

		docStore.mark(null);
		const worlds = new Map<string, THREE.Matrix4>();
		for (const n of moving) {
			const obj = this.threeObjects.get(n.id);
			if (!obj) continue;
			obj.updateWorldMatrix(true, false);
			worlds.set(n.id, obj.matrixWorld.clone());
		}

		for (const n of moving) {
			n.parentId = newParentId;
			docStore.moveInOrder(n.id, beforeId);
		}

		this.syncScene();
		let sheared = 0;
		for (const n of moving) {
			const world = worlds.get(n.id);
			if (!world) continue;
			const obj = this.threeObjects.get(n.id);
			const parent = obj?.parent ?? this.sceneRoot;
			const res = this.#localTransformIn(world, parent);
			n.transform = res.transform;
			if (res.sheared) sheared++;
		}

		this.requestSync();
		if (sheared) {
			editorStore.toast(
				`Moved \u2014 but ${sheared === 1 ? 'one object' : sheared + ' objects'} changed shape: a rotated object can't keep its exact form under a non-uniformly scaled parent`
			);
		} else {
			editorStore.toast(moving.length === 1 ? 'Moved in hierarchy' : `Moved ${moving.length} objects`);
		}
	}

	/**
	 * Express a world matrix in `parentObj`'s space as a position/rotation/scale
	 * triple.
	 *
	 * Reparenting is an organizational act, not a spatial one: dragging a row in
	 * the tree must not move the object on screen. That means the *whole* matrix
	 * has to make the trip. Capturing world position alone (what this used to do)
	 * left rotation and scale as raw local values, so a child dragged out of a
	 * rotated group kept its old local rotation while inheriting the new parent's
	 * on top of it, and visibly jumped by the difference between the two.
	 *
	 * Same maths as groupSelection(), which already got this right.
	 */
	#localTransformIn(world: THREE.Matrix4, parentObj: THREE.Object3D) {
		parentObj.updateWorldMatrix(true, false);
		const local = new THREE.Matrix4().copy(parentObj.matrixWorld).invert().multiply(world);
		const pos = new THREE.Vector3();
		const quat = new THREE.Quaternion();
		const scl = new THREE.Vector3();
		local.decompose(pos, quat, scl);
		const euler = new THREE.Euler().setFromQuaternion(quat, 'XYZ');
		// A position/rotation/scale triple cannot express shear, and shear is
		// exactly what a rotated object under a non-uniformly scaled parent
		// needs. decompose() approximates silently in that case, so recompose
		// and compare: if the round trip doesn't land back where it started,
		// the object really did change shape and the caller should say so.
		const rebuilt = new THREE.Matrix4().compose(pos, quat, scl);
		let sheared = false;
		for (let i = 0; i < 16; i++) {
			if (Math.abs(rebuilt.elements[i] - local.elements[i]) > 1e-3) {
				sheared = true;
				break;
			}
		}
		return {
			transform: {
				position: { x: round3(pos.x), y: round3(pos.y), z: round3(pos.z) },
				rotation: { x: round3(R2D(euler.x)), y: round3(R2D(euler.y)), z: round3(R2D(euler.z)) },
				scale: { x: round3(scl.x), y: round3(scl.y), z: round3(scl.z) }
			},
			sheared
		};
	}

	/** One reparent path, not two. This used to carry its own copy of the
	 *  world-transform maths, and its own copy of the bug in it. */
	reparentNode(id: string, newParentId: string | null) {
		this.moveNodes([id], newParentId);
	}

	// ---- dimensions -----------------------------------------------------------
	/**
	 * The node's bounding box in its *own* local space — its own transform
	 * removed, its children's kept. Multiplied by the node's scale this is what
	 * a person means by "how big is this thing", which is why it is the basis
	 * for the Dimensions field rather than the world box.
	 *
	 * The world box is the wrong number for that job: rotate a 1x1x1 box by 45
	 * degrees and its world box grows to 1.41 wide without the object changing
	 * size at all. Measuring along the object's own axes keeps the reading
	 * stable under rotation, which matches what Blender's N-panel shows.
	 */
	localSizeOf(node: SceneNode): THREE.Vector3 | null {
		const obj = this.threeObjects.get(node.id);
		if (!obj) return null;
		obj.updateWorldMatrix(true, true);
		const toLocal = new THREE.Matrix4().copy(obj.matrixWorld).invert();
		const box = new THREE.Box3();
		obj.traverse((o) => {
			const mesh = o as THREE.Mesh;
			if (!(mesh as unknown as { isMesh?: boolean }).isMesh || !mesh.geometry) return;
			if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
			const b = mesh.geometry.boundingBox;
			if (!b) return;
			box.union(
				b.clone().applyMatrix4(new THREE.Matrix4().multiplyMatrices(toLocal, mesh.matrixWorld))
			);
		});
		if (box.isEmpty()) return null;
		return box.getSize(new THREE.Vector3());
	}

	/** What the Dimensions field shows: local size scaled by the node's own
	 *  scale. Null when the node has no drawable geometry (an empty group). */
	dimensionsOf(node: SceneNode): THREE.Vector3 | null {
		const local = this.localSizeOf(node);
		if (!local) return null;
		const t = node.transform.scale;
		return new THREE.Vector3(
			local.x * Math.abs(t.x),
			local.y * Math.abs(t.y),
			local.z * Math.abs(t.z)
		);
	}

	/**
	 * Drive one axis to an exact size by solving for scale. This is the whole
	 * point of the field: you know the number you want, so type it instead of
	 * working out the factor that produces it.
	 *
	 * Sign is preserved so a mirrored object stays mirrored, and a zero-extent
	 * axis (a plane has no thickness) is left alone rather than dividing by it.
	 */
	setDimension(nodes: SceneNode[], axis: Axis, value: number) {
		if (!Number.isFinite(value) || value <= 0) return;
		const sized = nodes.filter((n) => !docStore.isLocked(n.id) && (this.dimensionsOf(n)?.[axis] ?? 0) > 1e-6);
		if (!sized.length) {
			editorStore.toast(nodes.some((n) => docStore.isLocked(n.id)) ? 'Locked' : 'Flat on that side, so there is nothing to stretch');
			return;
		}
		docStore.mark(`dim:${axis}`);
		this.transform(sized, () => {
			for (const n of sized) this.#stretch(n, axis, value / this.dimensionsOf(n)![axis]);
		});
	}

	/**
	 * Multiply one axis' size by `k`, keeping the side picked in "Grow from"
	 * where it is. Sides paired in the Size row change by the same ratio.
	 */
	#stretch(node: SceneNode, axis: Axis, k: number, alone = false) {
		if (!Number.isFinite(k) || k <= 0) return;
		const obj = this.threeObjects.get(node.id);
		if (!obj) return;
		const box = localBounds(obj);
		if (box.isEmpty()) return;
		const c = box.getCenter(new THREE.Vector3());
		const h = box.getSize(new THREE.Vector3()).multiplyScalar(0.5);
		const t = node.transform;
		const s0 = { ...t.scale };
		const axes: Axis[] = alone ? [axis] : editorStore.linkedSizeAxes(axis);
		const shift = new THREE.Vector3();
		for (const a of axes) {
			t.scale[a] = round3(s0[a] * k);
			const from = editorStore.growFrom[a] * (s0[a] < 0 ? -1 : 1);
			shift[a] = (c[a] + h[a] * from) * (s0[a] - t.scale[a]);
		}
		shift.applyQuaternion(eulerQuat(t.rotation));
		t.position = {
			x: round3(t.position.x + shift.x),
			y: round3(t.position.y + shift.y),
			z: round3(t.position.z + shift.z)
		};
	}

	/** Type a position, turn or raw scale. Linked copies follow. */
	setTransform(nodes: SceneNode[], key: 'position' | 'rotation' | 'scale', axis: Axis, v: number) {
		if (!Number.isFinite(v)) return;
		docStore.mark(`${key}:${axis}`);
		this.transform(nodes, () => {
			for (const n of nodes) {
				if (key === 'scale' && !v) continue;
				if (key === 'rotation') this.#turnInPlace(n, () => (n.transform.rotation[axis] = v));
				else n.transform[key][axis] = v;
			}
		}, key !== 'position');
	}

	/** Turn something about its own middle, whatever point its file or outline
	 *  happens to call the origin. Same as dragging the ring. */
	#turnInPlace(n: SceneNode, edit: () => void) {
		const obj = this.threeObjects.get(n.id);
		const box = obj ? localBounds(obj) : null;
		const q0 = eulerQuat(n.transform.rotation);
		edit();
		if (!box || box.isEmpty()) return;
		const s = n.transform.scale;
		const c = box.getCenter(new THREE.Vector3());
		c.set(c.x * s.x, c.y * s.y, c.z * s.z);
		if (c.lengthSq() < 1e-8) return;
		const d = c.clone().applyQuaternion(q0).sub(c.applyQuaternion(eulerQuat(n.transform.rotation)));
		const p = n.transform.position;
		n.transform.position = { x: round3(p.x + d.x), y: round3(p.y + d.y), z: round3(p.z + d.z) };
	}

	/**
	 * Fold each selected primitive's scale into its own geometry parameters and
	 * reset the scale to 1. Blender's Apply Scale, except a parametric
	 * primitive can carry the result as a bigger number instead of baking it
	 * into mesh data, so the shape stays editable and the exported constructor
	 * arguments stay honest.
	 *
	 * Primitives that cannot express the scale they were given are left exactly
	 * as they are and named in the toast, rather than being quietly
	 * approximated into a slightly wrong shape.
	 */
	applyScaleToSelection() {
		const targets = this.#sizeTargets();
		if (!targets) return;
		const skipped: string[] = [];
		let applied = 0;
		let marked = false;
		for (const node of targets) {
			const s = node.transform.scale;
			if (near1(Math.abs(s.x)) && near1(Math.abs(s.y)) && near1(Math.abs(s.z))) continue;
			if (!isPrimitive(node)) {
				skipped.push(`${node.name} is ${isGroup(node) ? 'a group' : 'not parametric'}`);
				continue;
			}
			const geo = copyOf(node.geometry);
			// Mirroring stays in the scale; only the size is folded in.
			const mag = { x: Math.abs(s.x), y: Math.abs(s.y), z: Math.abs(s.z) };
			const fail = absorbScale(node.type, geo, mag);
			if (fail) {
				skipped.push(`${node.name} ${ABSORB_REASON[fail]}`);
				continue;
			}
			// Marked here, not up front, so "nothing to apply" doesn't
			// leave an empty step on the undo stack.
			if (!marked) docStore.mark(null);
			marked = true;
			node.geometry = geo;
			node.transform.scale = { x: s.x < 0 ? -1 : 1, y: s.y < 0 ? -1 : 1, z: s.z < 0 ? -1 : 1 };
			// Copies share the new, bigger shape, so take the same amount back
			// out of their scale: nobody changes size on screen.
			if (docStore.linkPartsOf(node).shape) {
				for (const m of docStore.linkGroup(node.dataLink)) {
					if (m.id === node.id) continue;
					const ms = m.transform.scale;
					m.transform.scale = { x: round3(ms.x / mag.x), y: round3(ms.y / mag.y), z: round3(ms.z / mag.z) };
				}
			}
			this.propagateLinked(node);
			applied++;
		}
		this.requestSync();
		if (!applied && !skipped.length) {
			editorStore.toast('Nothing to apply — scale is already 1');
		} else if (!skipped.length) {
			editorStore.toast(`Applied scale to ${applied} object${applied === 1 ? '' : 's'}`);
		} else {
			editorStore.toast(
				`${applied ? `Applied to ${applied}. ` : ''}Skipped: ${skipped.slice(0, 2).join('; ')}${skipped.length > 2 ? ` (+${skipped.length - 2} more)` : ''}`
			);
		}
	}

	/** Read a size off the object that already fits, so it can be put on the
	 *  one that has to fit beside it. */
	copyDimensionsFrom(node: SceneNode) {
		const d = this.dimensionsOf(node);
		if (!d) {
			editorStore.toast(`${node.name} has no measurable size`);
			return;
		}
		editorStore.dimensionClipboard = {
			x: round3(d.x),
			y: round3(d.y),
			z: round3(d.z),
			from: node.name
		};
		editorStore.toast(`Copied ${round3(d.x)} x ${round3(d.y)} x ${round3(d.z)} from ${node.name}`);
	}

	/** Paste only the axes that are ticked — matching a cylinder's radius
	 *  without also forcing its height is the common case, not the exception. */
	pasteDimensionsToSelection(axes: { x: boolean; y: boolean; z: boolean }) {
		const clip = editorStore.dimensionClipboard;
		if (!clip) return;
		if (!axes.x && !axes.y && !axes.z) {
			editorStore.toast('Pick at least one axis to paste');
			return;
		}
		const targets = this.#sizeTargets();
		if (!targets) return;
		docStore.mark(null);
		let n = 0;
		this.transform(targets, () => {
			for (const node of targets) {
				const d = this.dimensionsOf(node);
				if (!d) continue;
				for (const a of ['x', 'y', 'z'] as Axis[]) if (axes[a] && d[a] > 1e-6) this.#stretch(node, a, clip[a] / d[a], true);
				n++;
			}
		});
		this.requestSync();
		editorStore.toast(n ? `Sized ${n} object${n === 1 ? '' : 's'} to match ${clip.from}` : 'Nothing resized');
	}

	/**
	 * Round each selected object's dimensions to the nearest snap step. The
	 * point is kit pieces that actually tile: a palisade section measured at
	 * 1.97 units leaves a seam every time it repeats, and no amount of careful
	 * placement fixes a length that isn't a whole number of steps.
	 */
	roundDimensionsToStep() {
		const step = editorStore.snapStep;
		if (!(step > 0)) return;
		const targets = this.#sizeTargets();
		if (!targets) return;
		docStore.mark(null);
		let n = 0;
		this.transform(targets, () => {
			for (const node of targets) {
				const d = this.dimensionsOf(node);
				if (!d) continue;
				let touched = false;
				for (const a of ['x', 'y', 'z'] as Axis[]) {
					if (d[a] <= 1e-6) continue;
					// Never round a real object down to nothing.
					const goal = Math.max(step, Math.round(d[a] / step) * step);
					if (near1(goal / d[a])) continue;
					this.#stretch(node, a, goal / d[a], true);
					touched = true;
				}
				if (touched) n++;
			}
		});
		if (!n) docStore.undo();
		this.requestSync();
		editorStore.toast(
			n ? `Rounded ${n} object${n === 1 ? '' : 's'} to ${step}-unit steps` : `Already on ${step}-unit steps`
		);
	}

	// ---- world-space helpers --------------------------------------------------
	/** Same, from each mesh's own box. For things worked out on every frame. */
	#quickBox(node: SceneNode): THREE.Box3 | null {
		const obj = this.threeObjects.get(node.id);
		if (!obj) return null;
		obj.updateWorldMatrix(true, true);
		return new THREE.Box3().setFromObject(obj);
	}
	worldBoxOf(node: SceneNode): THREE.Box3 | null {
		const obj = this.threeObjects.get(node.id);
		if (!obj) return null;
		return tightWorldBox(obj);
	}

	/** Translate a node by a world-space delta, correcting for parent rotation. */
	nudgeWorld(node: SceneNode, axis: Axis, delta: number) {
		if (!delta) return;
		const obj = this.threeObjects.get(node.id);
		if (!obj) return;
		const parent = obj.parent || this.sceneRoot;
		parent.updateWorldMatrix(true, false);
		const world = new THREE.Vector3();
		world[axis] = delta;
		const a = parent.worldToLocal(new THREE.Vector3(0, 0, 0));
		const b = parent.worldToLocal(world);
		node.transform.position.x = round3(node.transform.position.x + (b.x - a.x));
		node.transform.position.y = round3(node.transform.position.y + (b.y - a.y));
		node.transform.position.z = round3(node.transform.position.z + (b.z - a.z));
	}

	// ---- arrangement tools ------------------------------------------------
	alignSelection(axis: Axis, mode: 'min' | 'center' | 'max') {
		const roots = docStore.selectionRoots();
		if (roots.length < 2) {
			editorStore.toast('Select at least two objects');
			return;
		}
		const movable = roots.filter((n) => !docStore.isLocked(n.id));
		if (!movable.length) {
			editorStore.toast('Selection is locked');
			return;
		}
		docStore.mark(null);
		const items = roots.map((n) => ({ n, b: this.worldBoxOf(n) })).filter((x) => x.b);
		const valOf = (b: THREE.Box3) =>
			mode === 'min' ? b.min[axis] : mode === 'max' ? b.max[axis] : (b.min[axis] + b.max[axis]) / 2;
		const vals = items.map((x) => valOf(x.b!));
		const target =
			mode === 'min'
				? Math.min(...vals)
				: mode === 'max'
					? Math.max(...vals)
					: vals.reduce((a, b) => a + b, 0) / vals.length;
		this.transform(movable, () => {
			items.forEach((x, i) => {
				if (!docStore.isLocked(x.n.id)) this.nudgeWorld(x.n, axis, target - vals[i]);
			});
		}, false);
	}

	/** The clear space between neighbours along an axis, when it's the same
	 *  all the way along. Null when it varies, or there's nothing to measure. */
	spacingOf(axis: Axis): number | null {
		const items = docStore.selectionRoots()
			.map((n) => this.worldBoxOf(n))
			.filter((b): b is THREE.Box3 => !!b && !b.isEmpty())
			.sort((a, b) => a.min[axis] + a.max[axis] - b.min[axis] - b.max[axis]);
		if (items.length < 2) return null;
		const gaps = items.slice(1).map((b, i) => b.min[axis] - items[i].max[axis]);
		return gaps.every((g) => Math.abs(g - gaps[0]) < 2e-3) ? round3(gaps[0]) : null;
	}

	/**
	 * Same clear space between every neighbour, like Tidy up in a layout tool.
	 * Give `gap` to set the space; leave it out to share what's already there
	 * between the first and the last.
	 */
	distributeSelection(axis: Axis, gap?: number) {
		const roots = docStore.selectionRoots();
		const items = roots
			.map((n) => ({ n, b: this.worldBoxOf(n) }))
			.filter((x): x is { n: SceneNode; b: THREE.Box3 } => !!x.b && !x.b.isEmpty())
			.sort((a, b) => a.b.min[axis] + a.b.max[axis] - b.b.min[axis] - b.b.max[axis]);
		if (items.length < (gap === undefined ? 3 : 2)) {
			editorStore.toast(gap === undefined ? 'Select three or more objects to space out' : 'Select two or more objects');
			return;
		}
		const size = (x: { b: THREE.Box3 }) => x.b.max[axis] - x.b.min[axis];
		const span = items[items.length - 1].b.max[axis] - items[0].b.min[axis];
		const room = gap ?? (span - items.reduce((sum, x) => sum + size(x), 0)) / (items.length - 1);
		docStore.mark(gap === undefined ? null : 'gap:' + axis);
		this.transform(items.map((x) => x.n), () => {
			let at = items[0].b.min[axis];
			for (const x of items) {
				if (!docStore.isLocked(x.n.id)) this.nudgeWorld(x.n, axis, at - x.b.min[axis]);
				at += size(x) + room;
			}
		}, false);
	}

	/** Let go: each object falls until it lands on whatever is under it, or
	 *  the ground. */
	dropDown() {
		const roots = this.#editableRoots();
		if (!roots.length) return;
		if (editorStore.dropAxis !== 'y') return this.dropToGround();
		docStore.mark(null);
		const onto = this.#settleDown(roots);
		editorStore.toast(onto ? `Resting on ${onto}` : 'On the ground');
	}
	/** Lower each onto whatever is under it. Returns the name of the last thing landed on. */
	#settleDown(roots: SceneNode[]): string | undefined {
		const below = this.#snapTargets(roots, []);
		let onto: string | undefined;
		this.transform(roots, () => {
			for (const n of roots) {
				const b = this.worldBoxOf(n);
				if (!b || b.isEmpty()) continue;
				let floor = 0;
				for (const t of below) {
					const over = t.min.x < b.max.x - 1e-3 && t.max.x > b.min.x + 1e-3 && t.min.z < b.max.z - 1e-3 && t.max.z > b.min.z + 1e-3;
					if (over && t.max.y <= b.min.y + 1e-3 && t.max.y > floor) {
						floor = t.max.y;
						onto = t.name;
					}
				}
				this.nudgeWorld(n, 'y', floor - b.min.y);
			}
		}, false);
		return onto;
	}

	/** Turn each thing the least it takes to rest on a flat side, then drop it. */
	layFlat() {
		const roots = this.#editableRoots();
		if (!roots.length) {
			editorStore.toast(docStore.selectedIds.length ? 'Selection is locked' : 'Nothing selected');
			return;
		}
		const down = new THREE.Vector3();
		down[editorStore.dropAxis] = -1;
		const turns = roots
			.map((n) => ({ n, turn: restingTurn(this.#meshesIn([n]), down) }))
			.filter((t): t is { n: SceneNode; turn: THREE.Quaternion } => !!t.turn);
		if (!turns.length) {
			editorStore.toast('Nothing flat to rest on');
			return;
		}
		docStore.mark(null);
		const nodes = turns.map((t) => t.n);
		this.transform(nodes, () => {
			for (const { n, turn } of turns) {
				const [t] = this.#targetsFor([n]);
				if (t) this.#placeTurned([t], turn, t.centre, t.centre);
			}
		});
		for (const n of nodes) {
			const obj = this.threeObjects.get(n.id);
			if (obj) this.#applyTransform(obj, n);
		}
		let where = 'the ground';
		if (editorStore.dropAxis === 'y') where = this.#settleDown(nodes) ?? where;
		else
			this.transform(nodes, () => {
				for (const n of nodes) {
					const b = this.worldBoxOf(n);
					if (b) this.nudgeWorld(n, editorStore.dropAxis, -b.min[editorStore.dropAxis]);
				}
			}, false);
		const left = roots.length - nodes.length;
		editorStore.toast(left ? `Flat on ${where}. ${left} had no flat side` : `Flat on ${where}`);
	}

	dropToGround() {
		const roots = this.#editableRoots();
		if (!roots.length) {
			editorStore.toast(docStore.selectedIds.length ? 'Selection is locked' : 'Nothing selected');
			return;
		}
		const axis = editorStore.dropAxis;
		docStore.mark(null);
		this.transform(roots, () => {
			roots.forEach((n) => {
				const b = this.worldBoxOf(n);
				if (b) this.nudgeWorld(n, axis, -b.min[axis]);
			});
		}, false);
		editorStore.toast(`Dropped to ${axis.toUpperCase()} = 0`);
	}

	randomizeSelection() {
		const roots = this.#editableRoots();
		if (!roots.length) return;
		docStore.mark(null);
		roots.forEach((n) => {
			n.transform.rotation.y = round3(n.transform.rotation.y + (Math.random() * 2 - 1) * 180);
			n.transform.rotation.x = round3(n.transform.rotation.x + (Math.random() * 2 - 1) * 12);
			n.transform.rotation.z = round3(n.transform.rotation.z + (Math.random() * 2 - 1) * 12);
			const s = 1 + (Math.random() * 2 - 1) * 0.18;
			n.transform.scale.x = round3(n.transform.scale.x * s);
			n.transform.scale.y = round3(n.transform.scale.y * s);
			n.transform.scale.z = round3(n.transform.scale.z * s);
		});
		this.requestSync();
	}

	resetTransform(kind: 'position' | 'rotation' | 'scale') {
		const roots = this.#editableRoots();
		if (!roots.length) return;
		docStore.mark(null);
		this.transform(roots, () => {
			roots.forEach((n) => {
				if (kind === 'rotation') this.#turnInPlace(n, () => (n.transform.rotation = { x: 0, y: 0, z: 0 }));
				else if (kind === 'scale') n.transform.scale = { x: 1, y: 1, z: 1 };
				else n.transform.position = { x: 0, y: 0, z: 0 };
			});
		}, kind !== 'position');
	}

	/**
	 * Flip across a plane. Plane XY has normal Z, so it mirrors Z; position is
	 * mirrored about the selection's own centre, orientation conjugated by the
	 * reflection, and the normal axis of scale negated so geometry itself flips.
	 */
	flipAcross(plane: 'xy' | 'yz' | 'zx') {
		const normal = PLANE_NORMAL[plane];
		const roots = this.#editableRoots();
		if (!roots.length) {
			editorStore.toast(docStore.selectedIds.length ? 'Selection is locked' : 'Nothing selected');
			return;
		}
		docStore.mark(null);
		const box = new THREE.Box3();
		let any = false;
		roots.forEach((n) => {
			const o = this.threeObjects.get(n.id);
			if (o) {
				o.updateWorldMatrix(true, true);
				box.expandByObject(o);
				any = true;
			}
		});
		const centre = any ? box.getCenter(new THREE.Vector3()) : new THREE.Vector3();

		roots.forEach((n) => {
			const o = this.threeObjects.get(n.id);
			if (o) {
				o.updateWorldMatrix(true, false);
				const wp = o.getWorldPosition(new THREE.Vector3());
				this.nudgeWorld(n, normal, 2 * (centre[normal] - wp[normal]));
			}
			const r = n.transform.rotation;
			const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(D2R(r.x), D2R(r.y), D2R(r.z), 'XYZ'));
			if (normal === 'x') q.set(q.x, -q.y, -q.z, q.w);
			else if (normal === 'y') q.set(-q.x, q.y, -q.z, q.w);
			else q.set(-q.x, -q.y, q.z, q.w);
			const e = new THREE.Euler().setFromQuaternion(q, 'XYZ');
			n.transform.rotation = { x: round3(R2D(e.x)), y: round3(R2D(e.y)), z: round3(R2D(e.z)) };
			n.transform.scale[normal] = round3(-n.transform.scale[normal]);
		});
		this.requestSync();
		editorStore.toast('Flipped across ' + plane.toUpperCase());
	}

	// ---- material clipboard -------------------------------------------------
	// Only PrimitiveNode carries a materialId (ImportedNode keeps its file's
	// own materials, out of scope for this pass), so these narrow with
	// isPrimitive rather than the broader isMeshNode.
	copyMaterialFrom(node: SceneNode) {
		if (!isPrimitive(node) && !isAuthoredMesh(node)) return;
		const mat = docStore.doc.materials[node.materialId];
		if (!mat) return;
		editorStore.materialClipboard = copyOf(mat);
		editorStore.toast('Material copied');
	}

	pasteMaterialToSelection() {
		if (!editorStore.materialClipboard) {
			editorStore.toast('Copy a material first');
			return;
		}
		const meshes = docStore.selectionMeshes(true).filter((n) => isPrimitive(n) || isAuthoredMesh(n)) as (PrimitiveNode | MeshNode)[];
		if (!meshes.length) {
			editorStore.toast('No meshes selected');
			return;
		}
		docStore.mark(null);
		for (const n of meshes) {
			const id = docStore.newId('m');
			docStore.doc.materials[id] = copyOf(editorStore.materialClipboard);
			n.materialId = id;
		}
		this.requestSync();
		editorStore.toast('Material pasted to ' + meshes.length);
	}

	/** Batch material edit: mutates each distinct material entry touched by
	 *  `meshes` exactly once, so nodes sharing a materialId stay in sync. */
	batchEditMaterial(meshes: PrimitiveNode[], mutate: (id: string) => void) {
		const seen = new Set<string>();
		for (const n of meshes) {
			if (seen.has(n.materialId)) continue;
			seen.add(n.materialId);
			mutate(n.materialId);
		}
		this.requestSync();
	}

	/** Give a node its own material entry, breaking any sharing link. */
	unlinkMaterial(node: PrimitiveNode | MeshNode) {
		const current = docStore.doc.materials[node.materialId];
		if (!current) return;
		docStore.mark(null);
		const id = docStore.newId('m');
		docStore.doc.materials[id] = copyOf(current);
		node.materialId = id;
		this.requestSync();
		editorStore.toast('Now it has its own surface');
	}

	/**
	 * Give every object that shares a material its own copy.
	 *
	 * Sharing a materialId is deliberate — it's how a duplicated crate stays in
	 * sync with its original, one edit repainting them all. But a model that
	 * arrived as a single authored document often points dozens of parts at one
	 * material, and then recolouring a door repaints the whole tower. This
	 * breaks every shared link in one pass so each part is independently
	 * paintable.
	 *
	 * Within each group of sharers the first keeps the original entry, so no
	 * material is left orphaned. Objects that already had a material to
	 * themselves are untouched. Returns how many objects were detached.
	 */
	unshareAllMaterials(): number {
		// Collect a setter per user rather than the node, so primitives and an
		// imported node's override material can be handled in one pass.
		const users = new Map<string, ((id: string) => void)[]>();
		const add = (matId: string, apply: (id: string) => void) => {
			const list = users.get(matId) ?? [];
			list.push(apply);
			users.set(matId, list);
		};
		for (const n of docStore.doc.nodes) {
			if (isPrimitive(n) || isAuthoredMesh(n)) add(n.materialId, (id) => (n.materialId = id));
			else if (isImported(n) && n.materialOverride) add(n.materialOverride, (id) => (n.materialOverride = id));
		}

		let detached = 0;
		for (const [matId, appliers] of users) {
			const source = docStore.doc.materials[matId];
			if (!source || appliers.length < 2) continue;
			for (const apply of appliers.slice(1)) {
				if (!detached) docStore.mark(null); // one history entry for the whole pass
				const id = docStore.newId('m');
				// A fresh copy each time — sharing one object here would just
				// re-link everything we're trying to unshare.
				docStore.doc.materials[id] = copyOf(source);
				apply(id);
				detached++;
			}
		}
		if (detached) this.requestSync();
		return detached;
	}

	/** How many objects would `unshareAllMaterials()` detach — drives the
	 *  button's tooltip so the user knows what they're about to change. */
	sharedMaterialCount(): number {
		const counts = new Map<string, number>();
		for (const n of docStore.doc.nodes) {
			const id =
				isPrimitive(n) || isAuthoredMesh(n) ? n.materialId : isImported(n) ? n.materialOverride : null;
			if (id) counts.set(id, (counts.get(id) ?? 0) + 1);
		}
		let shared = 0;
		for (const c of counts.values()) if (c > 1) shared += c - 1;
		return shared;
	}

	// ---- keyboard nudge -------------------------------------------------------
	nudgeByKey(e: KeyboardEvent) {
		const roots = this.#editableRoots();
		if (!roots.length) return;
		const map: Record<string, [Axis, number]> = {
			ArrowLeft: ['x', -1],
			ArrowRight: ['x', 1],
			ArrowUp: ['z', -1],
			ArrowDown: ['z', 1]
		};
		const entry = map[e.key];
		if (!entry) return;
		e.preventDefault();
		let [axis, sign] = entry;
		if (e.shiftKey) {
			axis = 'y';
			sign = e.key === 'ArrowUp' || e.key === 'ArrowRight' ? 1 : -1;
		}
		const step = editorStore.snapEnabled ? editorStore.snapStep : 0.1;
		docStore.mark('nudge:' + axis);
		this.transform(roots, () => {
			roots.forEach((n) => this.nudgeWorld(n, axis, sign * step));
		}, false);
	}

	// ---- WASD camera --------------------------------------------------------
	#WORLD_UP = new THREE.Vector3(0, 1, 0);
	#updateCameraKeys() {
		if (!this.heldKeys.size || !this.controls) return;
		const sph = this.controls.spherical;
		if (this.heldKeys.has('shift')) {
			if (this.heldKeys.has('a')) sph.theta += 0.028;
			if (this.heldKeys.has('d')) sph.theta -= 0.028;
			if (this.heldKeys.has('w')) sph.phi = Math.max(0.06, sph.phi - 0.02);
			if (this.heldKeys.has('s')) sph.phi = Math.min(Math.PI - 0.06, sph.phi + 0.02);
			return;
		}
		const forward = new THREE.Vector3();
		this.camera.getWorldDirection(forward);
		forward.y = 0;
		if (forward.lengthSq() < 1e-6) return;
		forward.normalize();
		const right = new THREE.Vector3().crossVectors(forward, this.#WORLD_UP).normalize();
		const dir = new THREE.Vector3();
		if (this.heldKeys.has('w')) dir.add(forward);
		if (this.heldKeys.has('s')) dir.sub(forward);
		if (this.heldKeys.has('d')) dir.add(right);
		if (this.heldKeys.has('a')) dir.sub(right);
		if (dir.lengthSq() < 1e-6) return;
		this.controls.target.addScaledVector(dir.normalize(), sph.radius * 0.018);
	}

	// ---- gizmo: build -------------------------------------------------------
	#buildGizmo() {
		const gizmoGroup = new THREE.Group();
		gizmoGroup.visible = false;
		this.helpersGroup.add(gizmoGroup);
		this.#gizmoGroup = gizmoGroup;

		// Move: one arrow per axis, always on the side facing you (the whole
		// part is mirrored per axis in #updateGizmoTransform), plus three
		// squares for moving on two axes at once.
		const tG = new THREE.Group();
		AXIS_INFO.forEach((a) => {
			const arm = new THREE.Group();
			const mat = gzMat(a.color);
			const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.78, 8), mat);
			shaft.position.y = 0.45;
			shaft.renderOrder = 999;
			const tip = new THREE.Mesh(new THREE.ConeGeometry(0.055, 0.17, 16), mat);
			tip.position.y = 0.92;
			tip.renderOrder = 999;
			const pick = new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.095, 0.94, 6), gzPick());
			pick.position.y = 0.58;
			pick.userData = { moveAxes: [a.axis], paint: mat };
			arm.add(shaft, tip, pick);
			arm.rotation.set(a.rot[0], a.rot[1], a.rot[2]);
			tG.add(arm);
			this.#gizmoHandles.translate.push(pick);
		});
		PLANE_INFO.forEach((p) => {
			const mat = gzMat(p.color, 0.38);
			const quad = new THREE.Mesh(new THREE.PlaneGeometry(0.2, 0.2), mat);
			quad.position.set(p.pos[0], p.pos[1], p.pos[2]);
			quad.rotation.set(p.rot[0], p.rot[1], p.rot[2]);
			quad.renderOrder = 999;
			quad.userData = { moveAxes: p.name === 'xy' ? ['x', 'y'] : p.name === 'yz' ? ['y', 'z'] : ['x', 'z'], paint: mat };
			tG.add(quad);
			this.#gizmoHandles.translate.push(quad);
		});

		const rG = new THREE.Group();
		AXIS_INFO.forEach((a) => {
			const mat = gzMat(a.color);
			const ring = new THREE.Mesh(new THREE.TorusGeometry(0.86, 0.011, 8, 72), mat);
			ring.rotation.set(a.ring[0], a.ring[1], a.ring[2]);
			ring.renderOrder = 999;
			const pick = new THREE.Mesh(new THREE.TorusGeometry(0.86, 0.065, 6, 40), gzPick());
			pick.rotation.set(a.ring[0], a.ring[1], a.ring[2]);
			pick.userData = { rotAxis: a.dir, paint: mat };
			rG.add(ring, pick);
			this.#gizmoHandles.rotate.push(pick);
		});

		// Resize: a knob on each face and each corner of the object's own box.
		// They're placed every frame, so the handle you see is on the side it
		// moves, and the opposite side is the one that stays put.
		const sG = new THREE.Group();
		const knobGeo = new THREE.BoxGeometry(0.1, 0.1, 0.1);
		AXIS_INFO.forEach((a) => {
			for (const s of [1, -1]) {
				const mat = gzMat(a.color, 1);
				const knob = new THREE.Mesh(knobGeo, mat);
				knob.renderOrder = 999;
				const pick = new THREE.Mesh(new THREE.SphereGeometry(0.11, 8, 6), gzPick());
				const sides = { x: 0, y: 0, z: 0 };
				sides[a.axis] = s;
				pick.userData = { sides, resizeAxis: a.axis, paint: mat };
				knob.add(pick);
				sG.add(knob);
				this.#gizmoHandles.scale.push(pick);
			}
		});
		const cornerGeo = new THREE.SphereGeometry(0.05, 14, 10);
		for (let i = 0; i < 8; i++) {
			const mat = gzMat(0xf3e3c8, 1);
			const knob = new THREE.Mesh(cornerGeo, mat);
			knob.renderOrder = 999;
			const pick = new THREE.Mesh(new THREE.SphereGeometry(0.095, 8, 6), gzPick());
			pick.userData = { sides: { x: i & 1 ? 1 : -1, y: i & 2 ? 1 : -1, z: i & 4 ? 1 : -1 }, resizeAxis: null, paint: mat };
			knob.add(pick);
			sG.add(knob);
			this.#gizmoHandles.scale.push(pick);
		}

		this.#gizmoParts = { translate: tG, rotate: rG, scale: sG };
		gizmoGroup.add(tG, rG, sG);
	}

	/** The tool in force right now: holding the corner-snap key borrows it. */
	#activeTool(): GizmoMode {
		return this.pointsHeld ? 'points' : editorStore.gizmoMode;
	}

	#updateGizmoTransform() {
		const gizmoGroup = this.#gizmoGroup;
		if (!gizmoGroup) return;
		const mode = this.#activeTool();
		const roots = editorStore.isolatedId ? [] : this.#editableRoots();
		const frame = roots.length ? this.#resizeFrame(roots) : null;
		this.#placeSpinRing(mode);
		if (!this.#drag) this.#lightIdle(mode, roots);
		if (!frame || mode === 'points') {
			gizmoGroup.visible = false;
			return;
		}

		const pivot = frame.centre;
		gizmoGroup.position.copy(pivot);
		gizmoGroup.visible = true;
		const k = Math.max(0.05, this.camera.position.distanceTo(pivot) * 0.15);
		gizmoGroup.scale.setScalar(k);
		const { translate, rotate, scale } = this.#gizmoParts;
		translate.visible = mode === 'translate';
		rotate.visible = mode === 'rotate';
		scale.visible = mode === 'scale';
		if (translate.visible && !this.#drag) {
			const to = this.camera.position.clone().sub(pivot);
			translate.scale.set(to.x < 0 ? -1 : 1, to.y < 0 ? -1 : 1, to.z < 0 ? -1 : 1);
		}
		if (scale.visible) {
			for (const pick of this.#gizmoHandles.scale) {
				const knob = pick.parent!;
				const s = pick.userData.sides as Vec3;
				const axis = pick.userData.resizeAxis as Axis | null;
				// Flat shapes have nothing to stretch on their thin side.
				knob.visible = axis ? frame.size[axis] > 1e-4 : Math.min(frame.size.x, frame.size.y) > 1e-4 || frame.size.z > 1e-4;
				knob.position.copy(frame.at(s)).sub(pivot).divideScalar(k);
				knob.quaternion.copy(frame.quat);
			}
		}
	}

	/**
	 * The box the resize handles sit on. One object: its own box, turned the
	 * way it's turned. Several: the box around them all, square to the world.
	 */
	#resizeFrame(roots: SceneNode[]) {
		if (roots.length === 1) {
			const obj = this.threeObjects.get(roots[0].id);
			if (!obj) return null;
			const box = localBounds(obj);
			if (box.isEmpty()) {
				// An empty group still needs somewhere to hold its move arrows.
				const p = obj.getWorldPosition(new THREE.Vector3());
				return { centre: p, quat: new THREE.Quaternion(), size: new THREE.Vector3(), box, at: () => p.clone() };
			}
			const c = box.getCenter(new THREE.Vector3());
			const h = box.getSize(new THREE.Vector3()).multiplyScalar(0.5);
			// A copy: during a drag the object itself is what's changing.
			const m = obj.matrixWorld.clone();
			const at = (s: Vec3) => new THREE.Vector3(c.x + h.x * s.x, c.y + h.y * s.y, c.z + h.z * s.z).applyMatrix4(m);
			const size = new THREE.Vector3(
				at({ x: 1, y: 0, z: 0 }).distanceTo(at({ x: -1, y: 0, z: 0 })),
				at({ x: 0, y: 1, z: 0 }).distanceTo(at({ x: 0, y: -1, z: 0 })),
				at({ x: 0, y: 0, z: 1 }).distanceTo(at({ x: 0, y: 0, z: -1 }))
			);
			return { centre: c.clone().applyMatrix4(m), quat: obj.getWorldQuaternion(new THREE.Quaternion()), size, box, at };
		}
		const box = new THREE.Box3();
		for (const n of roots) {
			const b = this.#quickBox(n);
			if (b && !b.isEmpty()) box.union(b);
		}
		if (box.isEmpty()) return null;
		const c = box.getCenter(new THREE.Vector3());
		const size = box.getSize(new THREE.Vector3());
		const at = (s: Vec3) => new THREE.Vector3(c.x + (size.x / 2) * s.x, c.y + (size.y / 2) * s.y, c.z + (size.z / 2) * s.z);
		return { centre: c, quat: new THREE.Quaternion(), size, box, at };
	}

	#pointerNDC(e: PointerEvent) {
		const rect = this.renderer.domElement.getBoundingClientRect();
		return new THREE.Vector2(
			((e.clientX - rect.left) / rect.width) * 2 - 1,
			-((e.clientY - rect.top) / rect.height) * 2 + 1
		);
	}
	#cameraFacingPlane(origin: THREE.Vector3) {
		const n = this.camera.getWorldDirection(new THREE.Vector3()).negate();
		return new THREE.Plane().setFromNormalAndCoplanarPoint(n, origin);
	}
	/** World size of `px` screen pixels at `at`. */
	#pxToWorld(px: number, at: THREE.Vector3) {
		const dist = this.camera.position.distanceTo(at);
		const h = this.renderer.domElement.clientHeight || 1;
		return (px * dist * 2 * Math.tan(D2R(this.camera.fov) / 2)) / h;
	}
	#screenOf(p: THREE.Vector3) {
		const dom = this.renderer.domElement;
		return worldToScreen(p, this.camera, dom.clientWidth, dom.clientHeight);
	}
	#localPointer(e: PointerEvent) {
		const r = this.renderer.domElement.getBoundingClientRect();
		return { x: e.clientX - r.left, y: e.clientY - r.top };
	}

	// ---- gizmo: what's under the pointer --------------------------------------
	#pickMeshes(e: PointerEvent): string | null {
		this.raycaster.setFromCamera(this.#pointerNDC(e), this.camera);
		const meshes: THREE.Object3D[] = [];
		this.sceneRoot.traverse((o) => {
			if ((o as THREE.Mesh).isMesh && this.#isEffectivelyVisible(o)) meshes.push(o);
		});
		const hits = this.raycaster.intersectObjects(meshes, false);
		if (!hits.length) return null;
		this.#hitPoint.copy(hits[0].point);
		return this.#nodeIdFor(hits[0].object);
	}
	#hitPoint = new THREE.Vector3();

	#pickHandle(e: PointerEvent): THREE.Object3D | null {
		const mode = this.#activeTool();
		if (!this.#gizmoGroup?.visible || mode === 'points') return null;
		this.raycaster.setFromCamera(this.#pointerNDC(e), this.camera);
		const live = this.#gizmoHandles[mode].filter((h) => mode !== 'scale' || h.parent!.visible);
		const hits = this.raycaster.intersectObjects(live, false);
		return hits.length ? hits[0].object : null;
	}

	// ---- attach ----------------------------------------------------------------------
	#hoverPaint: THREE.MeshBasicMaterial | null = null;
	#hoverGrip: Grip | null = null;
	#pointer = { x: -1e4, y: -1e4 };
	/** Held-key version of the Attach tool. */
	pointsHeld = false;
	/** One side of the selection to light up, while you're choosing it in the panel. */
	hintSide: { axis: Axis; side: number } | null = null;

	#meshesIn(nodes: SceneNode[]): THREE.Mesh[] {
		const out: THREE.Mesh[] = [];
		for (const n of nodes) {
			const obj = this.threeObjects.get(n.id);
			if (!obj || !this.#isEffectivelyVisible(obj)) continue;
			obj.updateWorldMatrix(true, true);
			obj.traverseVisible((o) => {
				if ((o as THREE.Mesh).isMesh) out.push(o as THREE.Mesh);
			});
		}
		return out;
	}
	#view(at = this.#pointer): View {
		const dom = this.renderer.domElement;
		return { camera: this.camera, width: dom.clientWidth, height: dom.clientHeight, ...at };
	}
	/** What Attach may pick up: the selection, or anything if nothing is selected. */
	#holdable(): THREE.Mesh[] {
		return this.#meshesIn(
			docStore.selectedIds.length ? this.#editableRoots() : docStore.children(null).filter((n) => !docStore.isLocked(n.id))
		);
	}
	#gripUnder(e: PointerEvent): Grip | null {
		const own = this.#holdable();
		if (!own.length) return null;
		return pickGrip(this.#view(this.#localPointer(e)), own, this.#meshesIn(docStore.children(null)), editorStore.attachTo, null);
	}

	/** What's drawn when nothing is being dragged. Rebuilt only when it changes. */
	#idle: unknown[] = [];
	#lightIdle(mode: GizmoMode, roots: SceneNode[]) {
		const same = (next: unknown[]) => {
			const was = this.#idle;
			this.#idle = next;
			return was.length === next.length && was.every((v, i) => v === next[i]);
		};
		if (this.hintSide && roots.length) {
			const { axis, side } = this.hintSide;
			this.#idle = [NaN];
			this.#guides.marks([], [], true, 1, 0);
			this.#guides.light(roots.map((n) => this.#sideOf(n, axis, side)).filter((g): g is Grip => !!g));
			return;
		}
		if (mode !== 'points' || editorStore.isolatedId) {
			if (!same([])) this.#guides.clear();
			return;
		}
		const hover = this.#hoverGrip;
		const own = docStore.selectedIds.length ? this.#holdable() : hover?.mesh ? [hover.mesh] : [];
		const spots = own.map(placedOf);
		const kinds = editorStore.attachTo;
		const crowded = spots.reduce((n, p) => n + p.marks.length, 0) > 400;
		// The view matters too when only the marks near the cursor are shown.
		const near = crowded ? [this.#pointer.x, this.#pointer.y, this.camera.position.x, this.camera.position.y, this.camera.position.z] : [];
		if (same([hover, kinds, this.camera.fov, this.renderer.domElement.clientHeight, ...near, ...spots])) return;
		const list = crowded
			? marksNear(this.#view(), hover?.mesh ? [hover.mesh] : own, kinds, 140, null, 400)
			: spots.flatMap((p) => p.marks.filter((m) => kinds[m.kind]));
		this.#guides.marks(list, hover ? [{ kind: hover.kind, at: hover.at }] : [], false, this.renderer.getPixelRatio(), this.#markLift());
		this.#guides.light(hover ? [hover] : []);
	}
	/** How far to bring marks forward, as a share of their distance: about the
	 *  width of one on screen. */
	#markLift() {
		return (12 * 2 * Math.tan(D2R(this.camera.fov) / 2)) / (this.renderer.domElement.clientHeight || 1);
	}

	/** One side of an object's own box, or its middle, as something to light up. */
	#sideOf(node: SceneNode, axis: Axis, side: number): Grip | null {
		const frame = this.#resizeFrame([node]);
		if (!frame || frame.box.isEmpty()) return null;
		const [u, v] = (['x', 'y', 'z'] as Axis[]).filter((a) => a !== axis);
		const at = (a: number, b: number) => {
			const s = { x: 0, y: 0, z: 0 };
			s[axis] = side;
			s[u] = a;
			s[v] = b;
			return frame.at(s);
		};
		const [p, q, r, t] = [at(-1, -1), at(1, -1), at(1, 1), at(-1, 1)];
		return {
			kind: 'corner', at: p, middle: false, dir: null, into: [], normal: null, mesh: null,
			fill: [p, q, r, p, r, t], lines: [p, q, q, r, r, t, t, p]
		};
	}

	// A ring around the spot where a face was just attached, for turning it
	// without lifting it off.
	#spinRing = new THREE.Group();
	#spinPick: THREE.Mesh | null = null;
	#spin: { axis: THREE.Vector3; origin: THREE.Vector3; ids: string[]; pose: string } | null = null;

	#buildSpinRing() {
		const mat = gzMat(0xf0b36c);
		const ring = new THREE.Mesh(new THREE.TorusGeometry(1, 0.014, 8, 96), mat);
		const notches: THREE.Vector3[] = [];
		for (let i = 0; i < 24; i++) {
			const a = (i / 24) * Math.PI * 2, long = i % 6 ? 0.07 : 0.14;
			notches.push(new THREE.Vector3(Math.cos(a), Math.sin(a), 0), new THREE.Vector3(Math.cos(a) * (1 - long), Math.sin(a) * (1 - long), 0));
		}
		const marks = new THREE.LineSegments(
			new THREE.BufferGeometry().setFromPoints(notches),
			new THREE.LineBasicMaterial({ color: 0xf0b36c, transparent: true, depthTest: false, toneMapped: false })
		);
		this.#spinPick = new THREE.Mesh(new THREE.TorusGeometry(1, 0.13, 6, 48), gzPick());
		this.#spinPick.userData = { paint: mat };
		ring.renderOrder = marks.renderOrder = 1005;
		this.#spinRing.add(ring, marks, this.#spinPick);
		this.#spinRing.visible = false;
		this.helpersGroup.add(this.#spinRing);
	}
	#poseOf(ids: string[]) {
		return JSON.stringify(ids.map((id) => docStore.node(id)?.transform));
	}
	#placeSpinRing(mode: GizmoMode) {
		const s = this.#spin;
		// Anything else moving it, undo included, means the ring no longer fits.
		if (s && !this.#drag && (s.ids.join() !== docStore.selectedIds.join() || this.#poseOf(s.ids) !== s.pose)) this.#spin = null;
		const show = !!this.#spin && mode === 'points' && (!this.#drag || this.#drag.spin);
		this.#spinRing.visible = show;
		if (!show) return;
		const { axis, origin } = this.#spin!;
		this.#spinRing.position.copy(origin);
		this.#spinRing.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), axis);
		this.#spinRing.scale.setScalar(this.#pxToWorld(78, origin));
	}
	#onSpinRing(e: PointerEvent): boolean {
		if (!this.#spinRing.visible || !this.#spinPick) return false;
		this.raycaster.setFromCamera(this.#pointerNDC(e), this.camera);
		return this.raycaster.intersectObject(this.#spinPick, false).length > 0;
	}

	/** Light up whatever a press would grab, and say so with the cursor. */
	#onHover = (e: PointerEvent) => {
		if (this.#drag || e.buttons) return;
		const dom = this.renderer.domElement;
		let cursor = '';
		let paint: THREE.MeshBasicMaterial | null = null;
		this.#hoverGrip = null;
		this.#pointer = this.#localPointer(e);
		if (!editorStore.isolatedId && this.#activeTool() === 'points') {
			if (this.#onSpinRing(e)) paint = this.#spinPick!.userData.paint as THREE.MeshBasicMaterial;
			else this.#hoverGrip = this.#gripUnder(e);
			if (paint || this.#hoverGrip) cursor = 'grab';
		} else if (!editorStore.isolatedId && docStore.selectedIds.length) {
			const h = this.#pickHandle(e);
			if (h) {
				paint = h.userData.paint as THREE.MeshBasicMaterial;
				cursor = 'grab';
			} else if (this.#selectedRootUnder(this.#pickMeshes(e))) cursor = 'move';
		}
		if (this.#hoverPaint !== paint) {
			if (this.#hoverPaint) this.#hoverPaint.color.setHex(this.#hoverPaint.userData.hex as number);
			if (paint) {
				paint.userData.hex ??= paint.color.getHex();
				paint.color.setHex(0xffffff);
			}
			this.#hoverPaint = paint;
		}
		if (dom.style.cursor !== cursor) dom.style.cursor = cursor;
	};

	/** The selected, unlocked root that `id` is (or is part of). */
	#selectedRootUnder(id: string | null): SceneNode | null {
		if (!id) return null;
		const roots = new Set(this.#editableRoots().map((n) => n.id));
		let cur = docStore.node(id);
		while (cur) {
			if (roots.has(cur.id)) return cur;
			cur = cur.parentId ? docStore.node(cur.parentId) : undefined;
		}
		return null;
	}

	// ---- gizmo: drag ------------------------------------------------------------
	/** Called from the orbit controls' pointerdown before it commits to an
	 *  orbit drag; returns true if something was grabbed instead. */
	gizmoTryGrab = (e: PointerEvent): boolean => {
		if (editorStore.isolatedId && editorStore.isolationTool === 'model') {
			if (e.shiftKey) this.#beginMarquee(e, true);
			return this.#editPointerDown(e);
		}
		if (editorStore.isolatedId || this.#drag) return false;

		if (this.#activeTool() === 'points') {
			if (this.#onSpinRing(e)) {
				this.gizmoWasDragging = true;
				const { axis, origin } = this.#spin!;
				return this.#beginDrag(e, {
					kind: 'rotate', spin: true, origin: origin.clone(), rotAxis: axis.clone(),
					plane: new THREE.Plane().setFromNormalAndCoplanarPoint(axis, origin)
				});
			}
			const grip = this.#gripUnder(e);
			if (grip) return this.#beginAttach(e, grip);
		}
		const h = this.#pickHandle(e);
		if (h) return this.#beginHandleDrag(e, h);

		// Dragging something you've already selected moves it, the way it does
		// in any drawing tool. Anything else still turns the view.
		if (!(e.metaKey || e.ctrlKey) && this.#selectedRootUnder(this.#pickMeshes(e))) {
			return this.#beginBodyDrag(e);
		}
		if (e.shiftKey) {
			this.#beginMarquee(e, false);
			return true;
		}
		return false;
	};

	#targetsFor(nodes: SceneNode[]): DragTarget[] {
		const out: DragTarget[] = [];
		for (const node of nodes) {
			const obj = this.threeObjects.get(node.id);
			if (!obj) continue;
			const parent = obj.parent ?? this.sceneRoot;
			obj.updateWorldMatrix(true, true);
			const box = this.worldBoxOf(node);
			const worldPos = obj.getWorldPosition(new THREE.Vector3());
			out.push({
				node,
				parent,
				pos: { ...node.transform.position },
				rot: { ...node.transform.rotation },
				scale: { ...node.transform.scale },
				worldPos,
				worldQ: obj.getWorldQuaternion(new THREE.Quaternion()),
				localQ: obj.quaternion.clone(),
				parentQInv: parent.getWorldQuaternion(new THREE.Quaternion()).invert(),
				centre: box && !box.isEmpty() ? box.getCenter(new THREE.Vector3()) : worldPos.clone(),
				localBox: localBounds(obj)
			});
		}
		return out;
	}

	/** Boxes the moving things can line up with: every visible object and group
	 *  that isn't moving itself. */
	#snapTargets(moving: SceneNode[], follows: Follow[]): SnapBox[] {
		const skip = new Set<string>();
		const add = (n: SceneNode) => {
			skip.add(n.id);
			for (const d of docStore.descendants(n.id)) skip.add(d.id);
		};
		for (const n of moving) {
			add(n);
			let up = n.parentId ? docStore.node(n.parentId) : undefined;
			while (up) {
				skip.add(up.id);
				up = up.parentId ? docStore.node(up.parentId) : undefined;
			}
		}
		for (const fo of follows) for (const m of fo.members) if (m.followPosition) add(m.node);
		const out: SnapBox[] = [];
		for (const [id, obj] of this.threeObjects) {
			if (skip.has(id) || out.length > 500 || !this.#isEffectivelyVisible(obj)) continue;
			const b = tightWorldBox(obj);
			if (b.isEmpty()) continue;
			out.push({ min: b.min, max: b.max, name: docStore.node(id)?.name });
		}
		return out;
	}

	#beginDrag(e: PointerEvent, partial: Pick<Drag, 'kind' | 'plane' | 'origin'> & Partial<Drag>): boolean {
		const nodes = partial.nodes ?? this.#editableRoots();
		if (!nodes.length) return false;
		const p0 = new THREE.Vector3();
		this.raycaster.setFromCamera(this.#pointerNDC(e), this.camera);
		if (partial.kind !== 'points' && !this.raycaster.ray.intersectPlane(partial.plane, p0)) return false;
		this.#drag = {
			axes: [], rotAxis: null, sides: null, resizeAxis: null, frame: null, grip: null, land: null, solid: [], turning: new Set(), spin: false,
			fromBody: false, started: false, x0: e.clientX, y0: e.clientY,
			nodes, targets: [], follows: [], box: null, others: [], p0, readout: '',
			...partial
		};
		window.addEventListener('pointermove', this.#onDragMove);
		window.addEventListener('pointerup', this.#onDragUp);
		return true;
	}

	#beginHandleDrag(e: PointerEvent, h: THREE.Object3D): boolean {
		const d = h.userData;
		// A press on a handle is never a click on what's behind it.
		this.gizmoWasDragging = true;
		const origin = this.#gizmoGroup!.position.clone();
		const alongPlane = (dir: THREE.Vector3, through: THREE.Vector3) => {
			const view = this.camera.position.clone().sub(through).normalize();
			const n = new THREE.Vector3().crossVectors(dir, view).cross(dir);
			if (n.lengthSq() < 1e-6) n.set(0, 1, 0);
			return new THREE.Plane().setFromNormalAndCoplanarPoint(n.normalize(), through);
		};
		if (d.rotAxis) {
			const rotAxis = (d.rotAxis as THREE.Vector3).clone();
			return this.#beginDrag(e, {
				kind: 'rotate', origin, rotAxis,
				plane: new THREE.Plane().setFromNormalAndCoplanarPoint(rotAxis.clone(), origin)
			});
		}
		if (d.sides) {
			const frame = this.#resizeFrame(this.#editableRoots());
			if (!frame) return false;
			const at = frame.at(d.sides as Vec3);
			const axis = d.resizeAxis as Axis | null;
			const dir = at.clone().sub(frame.centre).normalize();
			return this.#beginDrag(e, {
				kind: 'resize', origin: at, frame, sides: d.sides as Vec3, resizeAxis: axis,
				plane: axis ? alongPlane(dir, at) : this.#cameraFacingPlane(at)
			});
		}
		const axes = d.moveAxes as Axis[];
		const plane =
			axes.length === 1
				? alongPlane(AXIS_INFO.find((a) => a.axis === axes[0])!.dir.clone(), origin)
				: new THREE.Plane().setFromNormalAndCoplanarPoint(
						AXIS_INFO.find((a) => !axes.includes(a.axis))!.dir.clone(), origin);
		return this.#beginDrag(e, { kind: 'move', origin, axes, plane });
	}

	/** Slide along the floor, or up and down a wall when you're looking
	 *  across the floor rather than at it. */
	#beginBodyDrag(e: PointerEvent): boolean {
		const origin = this.#hitPoint.clone();
		const look = this.camera.getWorldDirection(new THREE.Vector3());
		const flat = Math.abs(look.y) > 0.22;
		const across: Axis = Math.abs(look.x) > Math.abs(look.z) ? 'z' : 'x';
		const normal = flat ? new THREE.Vector3(0, 1, 0) : across === 'z' ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 0, 1);
		return this.#beginDrag(e, {
			kind: 'move', origin, fromBody: true,
			axes: flat ? ['x', 'z'] : [across, 'y'],
			plane: new THREE.Plane().setFromNormalAndCoplanarPoint(normal, origin)
		});
	}

	#beginAttach(e: PointerEvent, grip: Grip): boolean {
		let nodes: SceneNode[] | undefined;
		if (docStore.selectedIds.length) {
			// A press just outside the shape, on a corner, isn't a click on
			// whatever is behind it.
			this.gizmoWasDragging = !this.#selectedRootUnder(this.#pickMeshes(e));
		} else {
			const id = grip.mesh && this.#nodeIdFor(grip.mesh);
			const node = id ? docStore.node(this.#clickTarget(id, false)) : undefined;
			if (!node) return false;
			nodes = [node];
		}
		return this.#beginDrag(e, { kind: 'points', origin: grip.at.clone(), grip, plane: this.#cameraFacingPlane(grip.at), ...(nodes ? { nodes } : {}) });
	}

	/** First real movement: this is where the undo step is taken, so a press
	 *  that turns out to be a click leaves no trace. */
	#startDrag(e: PointerEvent) {
		const drag = this.#drag!;
		drag.started = true;
		this.gizmoWasDragging = true;
		docStore.mark(null);
		// Attach can pick up something that wasn't selected yet.
		if (!docStore.selectedIds.length) docStore.selectedIds = drag.nodes.map((n) => n.id);
		if (e.altKey && (drag.kind === 'move' || drag.kind === 'points')) {
			const from = drag.nodes.map((n) => n.id);
			const to = from.map((id) => docStore.duplicate(id, null)).filter((id): id is string => !!id);
			this.syncScene();
			docStore.selectedIds = to;
			this.#lastCopy = { from, to, link: null };
			drag.nodes = to.map((id) => docStore.node(id)!);
		}
		drag.follows = captureFollow(drag.nodes);
		drag.targets = this.#targetsFor(drag.nodes);
		const box = new THREE.Box3();
		for (const t of drag.targets) {
			const b = tightWorldBox(this.threeObjects.get(t.node.id)!);
			if (!b.isEmpty()) box.union(b);
		}
		drag.box = box.isEmpty() ? null : { min: box.min, max: box.max };
		drag.others = this.#snapTargets(drag.nodes, drag.follows);
		if (drag.kind === 'points') {
			const members = drag.follows.flatMap((fo) => fo.members);
			const own = new Set(this.#meshesIn([...drag.nodes, ...members.filter((m) => m.followPosition).map((m) => m.node)]));
			drag.solid = this.#meshesIn(docStore.children(null)).filter((m) => !own.has(m));
			for (const m of members) for (const n of [m.node, ...docStore.descendants(m.node.id)]) drag.turning.add(n.id);
		}
		this.renderer.domElement.style.cursor = 'grabbing';
	}

	#onDragMove = (e: PointerEvent) => {
		const drag = this.#drag;
		if (!drag) return;
		if (!drag.started) {
			if (Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) < 4) return;
			this.#startDrag(e);
		}
		this.raycaster.setFromCamera(this.#pointerNDC(e), this.camera);
		// Holding Cmd/Ctrl lets go of every snap, for when it's being too helpful.
		const free = e.metaKey || e.ctrlKey;
		let anchored = false;
		if (drag.kind === 'points') this.#dragAttach(drag, e, free);
		else {
			const p = new THREE.Vector3();
			if (!this.raycaster.ray.intersectPlane(drag.plane, p)) return;
			if (drag.kind === 'move') this.#dragMove(drag, p, e.shiftKey, free);
			else if (drag.kind === 'rotate') anchored = this.#dragRotate(drag, p, e.shiftKey, free);
			else anchored = this.#dragResize(drag, e, p, free);
		}
		applyFollow(drag.follows, anchored);
		this.dragReadout = drag.readout ? { ...this.#localPointer(e), text: drag.readout } : null;
		this.requestSync();
	};

	/** Shift every target by one world-space step, keeping their arrangement. */
	#placeTargets(targets: DragTarget[], delta: THREE.Vector3) {
		for (const t of targets) {
			const local = t.parent.worldToLocal(t.worldPos.clone().add(delta));
			t.node.transform.position = { x: round3(local.x), y: round3(local.y), z: round3(local.z) };
		}
	}

	#dragMove(drag: Drag, p: THREE.Vector3, straight: boolean, free: boolean) {
		const raw = p.sub(drag.p0);
		let axes = drag.axes;
		if (straight && axes.length > 1) axes = [Math.abs(raw[axes[0]]) >= Math.abs(raw[axes[1]]) ? axes[0] : axes[1]];
		const delta = new THREE.Vector3();
		for (const a of axes) delta[a] = raw[a];

		const settled = new Set<Axis>();
		this.#guides.clearLines();
		if (editorStore.smartSnap && !free && drag.box) {
			const reach = this.#pxToWorld(9, drag.origin);
			const snap = snapMove(shiftBox(drag.box, delta), drag.others, axes, reach);
			for (const a of snap.hit) {
				delta[a] += snap.delta[a];
				settled.add(a);
			}
			this.#guides.show(snap.guides);
		}
		if (editorStore.snapEnabled && !free && drag.targets.length) {
			const from = drag.targets[0].worldPos;
			const step = editorStore.snapStep;
			for (const a of axes) {
				if (settled.has(a)) continue;
				delta[a] = Math.round((from[a] + delta[a]) / step) * step - from[a];
			}
		}
		this.#placeTargets(drag.targets, delta);
		drag.readout = axes.map((a) => `${a.toUpperCase()} ${signed(delta[a])}`).join('   ');
	}

	/** Turn every target about `from`, then carry `from` to `to`. */
	#placeTurned(targets: DragTarget[], turn: THREE.Quaternion, from: THREE.Vector3, to: THREE.Vector3) {
		const still = Math.abs(turn.w) > 1 - 1e-12;
		for (const t of targets) {
			t.node.transform.rotation = still ? { ...t.rot } : quatDegrees(t.parentQInv.clone().multiply(turn.clone().multiply(t.worldQ)));
			const local = t.parent.worldToLocal(t.worldPos.clone().sub(from).applyQuaternion(turn).add(to));
			t.node.transform.position = { x: round3(local.x), y: round3(local.y), z: round3(local.z) };
		}
	}

	/** Carry a corner, edge or face to whatever is under the cursor. Shift
	 *  keeps it from turning, Cmd lets go of everything. */
	#dragAttach(drag: Drag, e: PointerEvent, free: boolean) {
		const hold = drag.grip!;
		const kinds = editorStore.attachTo;
		this.#pointer = this.#localPointer(e);
		const view = this.#view();
		const land = free ? null : pickGrip(view, drag.solid, drag.solid, kinds, editorStore.showGrid ? 20 : null);
		const to = land?.at ?? this.raycaster.ray.intersectPlane(drag.plane, new THREE.Vector3());
		if (!to) return;
		if (land && !land.mesh && editorStore.snapEnabled) {
			const step = editorStore.snapStep;
			to.set(Math.round(to.x / step) * step, 0, Math.round(to.z / step) * step);
		}
		const id = land?.mesh ? this.#nodeIdFor(land.mesh) : null;
		const turn =
			land && !e.shiftKey && !(id && drag.turning.has(id)) ? turnToFit(hold, land, editorStore.smartSnap) : new THREE.Quaternion();
		this.#placeTurned(drag.targets, turn, hold.at, to);
		drag.land = land;

		// Over an object, only its own marks, so it's plain what they belong to.
		const near: Mark[] = free ? [] : marksNear(view, land?.mesh ? [land.mesh] : drag.solid, kinds, 130, drag.solid, 40);
		this.#guides.marks(near, [land ? { kind: land.kind, at: to } : { kind: hold.kind, at: to }], true, this.renderer.getPixelRatio(), 0);
		this.#guides.light([movedGrip(hold, turn, to), ...(land ? [land] : [])]);
		const name = { corner: 'Corner', edge: 'Edge', face: 'Face' }[hold.kind];
		drag.readout = !land ? f(to.distanceTo(hold.at)) : `${name} on ${land.mesh ? (land.middle ? `middle of ${land.kind}` : land.kind) : 'floor'}`;
	}

	/** Returns true: any shift in position here is just the turn's own doing. */
	#dragRotate(drag: Drag, p: THREE.Vector3, step15: boolean, free: boolean): boolean {
		const a = drag.p0.clone().sub(drag.origin);
		const v = p.sub(drag.origin);
		if (v.lengthSq() < 1e-8 || a.lengthSq() < 1e-8) return true;
		let deg = R2D(Math.atan2(new THREE.Vector3().crossVectors(a, v).dot(drag.rotAxis!), a.dot(v)));
		if (step15 || (drag.spin && !free)) deg = Math.round(deg / 15) * 15;
		else if (editorStore.snapEnabled && !free) deg = Math.round(deg / editorStore.snapAngle) * editorStore.snapAngle;
		else if (editorStore.smartSnap && !free) {
			const near = Math.round(deg / 45) * 45;
			if (Math.abs(deg - near) < 3) deg = near;
		}
		const dq = new THREE.Quaternion().setFromAxisAngle(drag.rotAxis!, D2R(deg));
		const each = editorStore.transformStyle === 'each';
		for (const t of drag.targets) {
			t.node.transform.rotation = quatDegrees(t.parentQInv.clone().multiply(dq.clone().multiply(t.worldQ)));
			const pivot = !drag.spin && (each || drag.targets.length === 1) ? t.centre : drag.origin;
			const local = t.parent.worldToLocal(t.worldPos.clone().sub(pivot).applyQuaternion(dq).add(pivot));
			t.node.transform.position = { x: round3(local.x), y: round3(local.y), z: round3(local.z) };
		}
		drag.readout = `${Math.round(deg * 10) / 10}°`;
		return !drag.spin && (each || drag.targets.length === 1);
	}

	/**
	 * How much bigger a corner pull makes things. The corner has to stay under
	 * the cursor, so this works along the line you can see from the pinned
	 * corner to the pulled one, then undoes the perspective.
	 */
	#cornerPull(drag: Drag, e: PointerEvent, pin: THREE.Vector3, at: THREE.Vector3): number {
		const a = this.#screenOf(pin), b = this.#screenOf(at);
		const mx = e.clientX - drag.x0, my = e.clientY - drag.y0;
		const vx = b.x - a.x, vy = b.y - a.y, len = Math.hypot(vx, vy);
		// Looking straight down that line there's nothing to follow, so up and
		// right mean bigger.
		if (len < 30) return Math.max(0.01, 1 + (mx - my) / 160);
		const u = Math.max(0.01, ((b.x + mx - a.x) * vx + (b.y + my - a.y) * vy) / (len * len));
		const ahead = this.camera.getWorldDirection(new THREE.Vector3());
		const w0 = pin.clone().sub(this.camera.position).dot(ahead), w1 = at.clone().sub(this.camera.position).dot(ahead);
		const under = w1 + u * (w0 - w1);
		return under > 1e-3 ? (u * w0) / under : 200;
	}

	/**
	 * Stretch from one face or corner while the opposite one stays where it is.
	 * Shift keeps proportions, Alt grows from the middle.
	 */
	#dragResize(drag: Drag, e: PointerEvent, p: THREE.Vector3, free: boolean): boolean {
		const keep = e.shiftKey, middle = e.altKey;
		const frame = drag.frame!;
		const sides = drag.sides!;
		const axis = drag.resizeAxis;
		const at = frame.at(sides);
		const pinSides = middle ? { x: 0, y: 0, z: 0 } : { x: -sides.x, y: -sides.y, z: -sides.z };
		const pinAt = frame.at(pinSides);
		const dir = at.clone().sub(pinAt);
		const length = dir.length();
		if (length < 1e-6) return true;
		dir.divideScalar(length);
		let d = axis ? p.sub(drag.p0).dot(dir) : length * (this.#cornerPull(drag, e, pinAt, at) - 1);
		this.#guides.clearLines();

		let settled = false;
		if (axis && editorStore.smartSnap && !free && drag.box) {
			// Lining a face up only makes sense when that face is square to the world.
			const world = (['x', 'y', 'z'] as Axis[]).find((a) => Math.abs(dir[a]) > 0.9995);
			if (world) {
				const side = dir[world] > 0 ? 'max' : 'min';
				const moved: SnapBox = { min: { ...drag.box.min }, max: { ...drag.box.max } };
				moved[side][world] += d * Math.sign(dir[world]);
				const r = snapAxis(moved, drag.others, world, this.#pxToWorld(9, at), { side, ground: world === 'y' });
				if (r) {
					d += r.delta * Math.sign(dir[world]);
					moved[side][world] += r.delta;
					for (const g of r.guides) if (g.kind === 'align') g.a = moved;
					this.#guides.show(r.guides);
					settled = true;
				}
			}
		}
		const size = frame.size;
		const ref: Axis = axis ?? (size.x >= size.y && size.x >= size.z ? 'x' : size.y >= size.z ? 'y' : 'z');
		let k = (length + d) / length;
		if (editorStore.snapEnabled && !settled && !free && size[ref] > 1e-6) {
			const step = editorStore.snapStep;
			k = Math.max(step, Math.round((size[ref] * k) / step) * step) / size[ref];
		}
		k = Math.max(0.01, Math.min(200, k));
		const axes: Axis[] = !axis || keep ? ['x', 'y', 'z'] : editorStore.linkedSizeAxes(axis);
		const factor = { x: 1, y: 1, z: 1 };
		for (const a of axes) factor[a] = k;

		const alone = drag.targets.length === 1 || editorStore.transformStyle === 'each';
		for (const t of drag.targets) {
			const s0 = t.scale;
			if (alone) {
				const c = t.localBox.getCenter(new THREE.Vector3());
				const h = t.localBox.getSize(new THREE.Vector3()).multiplyScalar(0.5);
				const s1 = { x: round3(s0.x * factor.x), y: round3(s0.y * factor.y), z: round3(s0.z * factor.z) };
				const shift = new THREE.Vector3();
				for (const a of ['x', 'y', 'z'] as Axis[]) shift[a] = (c[a] + h[a] * pinSides[a]) * (s0[a] - s1[a]);
				shift.applyQuaternion(t.localQ);
				t.node.transform.scale = s1;
				t.node.transform.position = { x: round3(t.pos.x + shift.x), y: round3(t.pos.y + shift.y), z: round3(t.pos.z + shift.z) };
			} else {
				// Several at once: stretch the whole arrangement. Each object
				// takes the stretch on whichever of its own axes points that way.
				const s1 = { ...s0 };
				if (axes.length === 3) for (const a of axes) s1[a] = round3(s0[a] * k);
				else
					for (const a of axes) {
						const w = AXIS_INFO.find((i) => i.axis === a)!.dir.clone().applyQuaternion(t.worldQ.clone().invert());
						const own = (['x', 'y', 'z'] as Axis[]).reduce((m, q) => (Math.abs(w[q]) > Math.abs(w[m]) ? q : m), 'x' as Axis);
						s1[own] = round3(s0[own] * k);
					}
				t.node.transform.scale = s1;
				const rel = t.worldPos.clone().sub(pinAt);
				rel.set(rel.x * factor.x, rel.y * factor.y, rel.z * factor.z).add(pinAt);
				const local = t.parent.worldToLocal(rel);
				t.node.transform.position = { x: round3(local.x), y: round3(local.y), z: round3(local.z) };
			}
		}
		const show = (a: Axis) => `${SIZE_NAME[a]} ${f(size[a] * factor[a])}`;
		drag.readout = axes.length === 1 ? show(axes[0]) : axes.map(show).join('   ');
		return alone;
	}

	#onDragUp = () => {
		const drag = this.#drag;
		this.#endDrag();
		if (!drag) return;
		if (drag.started && drag.kind === 'points') {
			const on = drag.land?.normal ?? null;
			const ids = [...docStore.selectedIds];
			this.#spin = on && drag.grip!.kind !== 'corner' ? { axis: on.clone(), origin: drag.land!.at.clone(), ids, pose: this.#poseOf(ids) } : null;
		} else if (drag.spin && this.#spin) this.#spin.pose = this.#poseOf(this.#spin.ids);
		if (drag.started) this.noticeLinkedEdit(drag.follows.reduce((n, fo) => n + fo.members.length, 0));
		this.requestSync();
	};

	#endDrag() {
		window.removeEventListener('pointermove', this.#onDragMove);
		window.removeEventListener('pointerup', this.#onDragUp);
		this.#drag = null;
		this.dragReadout = null;
		this.#hoverGrip = null;
		this.#idle = [NaN];
		this.#guides.clear();
		this.renderer.domElement.style.cursor = '';
		setTimeout(() => {
			this.gizmoWasDragging = false;
		}, 0);
	}

	/** Escape mid-drag puts everything back. Returns whether there was a drag. */
	cancelDrag(): boolean {
		const drag = this.#drag;
		if (!drag) return false;
		this.#endDrag();
		if (drag.started) this.undo();
		return true;
	}

	#marqueeStart: { x0: number; y0: number; model: boolean } | null = null;

	#beginMarquee(e: PointerEvent, model: boolean) {
		const rect = this.renderer.domElement.getBoundingClientRect();
		this.#marqueeStart = { x0: e.clientX, y0: e.clientY, model };
		editorStore.marquee = { x: e.clientX - rect.left, y: e.clientY - rect.top, w: 0, h: 0 };
		window.addEventListener('pointermove', this.#onMarqueeMove);
		window.addEventListener('pointerup', this.#onMarqueeUp);
	}

	#onMarqueeMove = (e: PointerEvent) => {
		const start = this.#marqueeStart;
		if (!start) return;
		const rect = this.renderer.domElement.getBoundingClientRect();
		const x = Math.min(start.x0, e.clientX) - rect.left;
		const y = Math.min(start.y0, e.clientY) - rect.top;
		editorStore.marquee = {
			x,
			y,
			w: Math.abs(e.clientX - start.x0),
			h: Math.abs(e.clientY - start.y0)
		};
	};

	#onMarqueeUp = () => {
		window.removeEventListener('pointermove', this.#onMarqueeMove);
		window.removeEventListener('pointerup', this.#onMarqueeUp);
		const start = this.#marqueeStart;
		const box = editorStore.marquee;
		this.#marqueeStart = null;
		editorStore.marquee = null;
		if (!start || !box) return;
		if (box.w < 5 && box.h < 5) return;
		// The click-to-select handler also releases on window and registers
		// after this one, so flagging here is seen by it on this same event.
		// It self-clears on the next task, so it can't leak into a later click.
		this.gizmoWasDragging = true;
		if (this.#edit) this.#edit.pick = null;
		if (start.model) this.#marqueeSelectModel(box);
		else this.#marqueeSelectObjects(box);
		setTimeout(() => {
			this.gizmoWasDragging = false;
		}, 0);
	};

	/**
	 * True when any of a capped, evenly-spread sample of `obj`'s surface
	 * vertices projects inside the marquee. Capped because a dense import has
	 * hundreds of thousands of vertices and box-select has to stay interactive;
	 * spread by stride rather than taking the first N so the sample covers the
	 * whole model instead of one corner of it.
	 */
	#sampleInBox(obj: THREE.Object3D, inBox: (x: number, y: number) => boolean): boolean {
		const rect = this.renderer.domElement.getBoundingClientRect();
		const v = new THREE.Vector3();
		const BUDGET = 240;
		let hit = false;
		obj.traverse((o) => {
			if (hit) return;
			const mesh = o as THREE.Mesh;
			const pos = mesh.isMesh ? (mesh.geometry?.getAttribute('position') as THREE.BufferAttribute) : null;
			if (!pos || !pos.count) return;
			const stride = Math.max(1, Math.floor(pos.count / BUDGET));
			for (let i = 0; i < pos.count; i += stride) {
				v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
				const s = worldToScreen(v, this.camera, rect.width, rect.height);
				if (s.z <= 1 && inBox(s.x, s.y)) {
					hit = true;
					return;
				}
			}
		});
		return hit;
	}

	#rectOverlap(a: { x: number; y: number; w: number; h: number }, bx: number, by: number, bw: number, bh: number) {
		return a.x < bx + bw && a.x + a.w > bx && a.y < by + bh && a.y + a.h > by;
	}

	#marqueeSelectObjects(box: { x: number; y: number; w: number; h: number }) {
		const rect = this.renderer.domElement.getBoundingClientRect();
		const ids: string[] = [];
		const corner = new THREE.Vector3();
		const inBox = (sx: number, sy: number) =>
			sx >= box.x && sx <= box.x + box.w && sy >= box.y && sy <= box.y + box.h;
		for (const [id, obj] of this.threeObjects) {
			const node = docStore.node(id);
			if (!node || isGroup(node) || docStore.isLocked(id) || !node.visible) continue;
			obj.updateWorldMatrix(true, true);
			const b = new THREE.Box3().setFromObject(obj);
			if (!isFinite(b.min.x)) continue;

			// Cheap reject first: if the box doesn't even reach the object's
			// screen-space bounds, it can't have caught any of it.
			let minX = Infinity,
				minY = Infinity,
				maxX = -Infinity,
				maxY = -Infinity,
				any = false;
			for (let i = 0; i < 8; i++) {
				corner.set(i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z);
				const s = worldToScreen(corner, this.camera, rect.width, rect.height);
				if (s.z > 1) continue;
				any = true;
				minX = Math.min(minX, s.x);
				minY = Math.min(minY, s.y);
				maxX = Math.max(maxX, s.x);
				maxY = Math.max(maxY, s.y);
			}
			if (!any || !this.#rectOverlap(box, minX, minY, maxX - minX, maxY - minY)) continue;

			// Then confirm against actual surface points. A bounding box is a
			// bad stand-in for a long diagonal or an L-shaped model — testing it
			// alone selected things nowhere near the box the user drew.
			if (this.#sampleInBox(obj, inBox)) ids.push(id);
		}
		if (!ids.length) return;
		this.setSelection([...new Set([...docStore.selectedIds, ...ids])]);
	}

	#marqueeSelectModel(box: { x: number; y: number; w: number; h: number }) {
		if (!this.#edit) return;
		const node = editorStore.isolatedId ? docStore.node(editorStore.isolatedId) : null;
		if (!node) return;
		const obj = this.threeObjects.get(node.id);
		if (!obj) return;
		obj.updateWorldMatrix(true, false);
		const rect = this.renderer.domElement.getBoundingClientRect();
		const mode = editorStore.editSelectMode;
		const inBox = (sx: number, sy: number) =>
			sx >= box.x && sx <= box.x + box.w && sy >= box.y && sy <= box.y + box.h;
		if (mode === 'vertex') {
			for (let i = 0; i < this.#edit.bmesh.verts.length; i++) {
				const v = this.#edit.bmesh.verts[i];
				const s = worldToScreen(
					new THREE.Vector3(v[0], v[1], v[2]).applyMatrix4(obj.matrixWorld),
					this.camera,
					rect.width,
					rect.height
				);
				if (s.z <= 1 && inBox(s.x, s.y)) this.#edit.verts.add(i);
			}
		} else if (mode === 'edge') {
			for (const [a, b] of edgesOf(this.#edit.bmesh)) {
				const va = this.#edit.bmesh.verts[a];
				const vb = this.#edit.bmesh.verts[b];
				const sa = worldToScreen(
					new THREE.Vector3(va[0], va[1], va[2]).applyMatrix4(obj.matrixWorld),
					this.camera,
					rect.width,
					rect.height
				);
				const sb = worldToScreen(
					new THREE.Vector3(vb[0], vb[1], vb[2]).applyMatrix4(obj.matrixWorld),
					this.camera,
					rect.width,
					rect.height
				);
				if ((sa.z <= 1 && inBox(sa.x, sa.y)) || (sb.z <= 1 && inBox(sb.x, sb.y))) {
					this.#edit.edges.add(edgeKey(a, b));
				}
			}
		} else {
			this.#edit.bmesh.faces.forEach((f, i) => {
				const c = new THREE.Vector3();
				for (const vi of f) {
					const v = this.#edit!.bmesh.verts[vi];
					c.add(new THREE.Vector3(v[0], v[1], v[2]));
				}
				if (!f.length) return;
				c.multiplyScalar(1 / f.length).applyMatrix4(obj.matrixWorld);
				const s = worldToScreen(c, this.camera, rect.width, rect.height);
				if (s.z <= 1 && inBox(s.x, s.y)) this.#edit!.faces.add(i);
			});
		}
		this.#paintEditOverlay();
	}
}
