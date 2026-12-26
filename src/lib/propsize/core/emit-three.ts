/**
 * Code emitters, part one: the plan every flavour shares, and plain three.js.
 *
 * `planScene` walks the document once and works out what the code has to
 * declare: one constant per distinct shape, one per distinct material (so
 * linked and repeated copies share both), the texture helpers those need, and
 * which objects are too heavy to write out as numbers. The heavy ones, and
 * every imported model, are loaded by name from a small companion GLB that the
 * export dialog offers next to the code.
 *
 * React Three Fiber and Threlte print the same plan as components, in
 * emit-jsx.ts.
 */
import { GEO_DEFS, shapeKey } from './geometry';
import { defaultMaterial, shadeColor } from './materials';
import { dataUrlToPayload } from './mesh-geom';
import { f } from './utils';
import { isAuthoredMesh, isImported, isPrimitive } from './types';
import type { ImportedNode, MaterialSpec, SceneNode, Vec3 } from './types';
import { docStore } from './document.svelte';
import type { ExportNode, PartRef } from './export-files';

/** An authored mesh up to this many corners is written into the code. */
const INLINE_VERTICES = 2000;
/** An image up to this many characters is too. Bigger ones stay files. */
const INLINE_IMAGE = 12_000;

export type EmitNode = {
	node: SceneNode;
	/** Safe, unique variable name. */
	id: string;
	/** Names of the shape and material constants, for something drawn here. */
	geo?: string;
	mat?: string;
	/** Name inside the companion GLB, for something loaded instead. */
	part?: string;
	children: EmitNode[];
};

export type EmitImage = { constant: string; filename: string; url: string; inline: boolean };

export type EmitPlan = {
	name: string;
	helpers: string[];
	images: EmitImage[];
	shapes: string[];
	materials: string[];
	/** Every constant declared by `shapes` and `materials`. */
	constants: string[];
	parts: PartRef[];
	partsFile: string;
	tree: EmitNode[];
	/** Imported models that aren't loaded, so the code can't include them. */
	missing: string[];
};

const HELPERS = {
	checker: `function makeCheckerTexture(colorA, colorB, tiles) {
  const size = 256, canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  const cell = size / tiles;
  for (let y = 0; y < tiles; y++) for (let x = 0; x < tiles; x++) {
    ctx.fillStyle = ((x + y) % 2 === 0) ? colorA : colorB;
    ctx.fillRect(x * cell, y * cell, cell + 1, cell + 1);
  }
  return new THREE.CanvasTexture(canvas);
}`,
	stripes: `function makeStripeTexture(colorA, colorB, tiles) {
  const size = 256, canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  const cell = size / tiles;
  ctx.fillStyle = colorA; ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = colorB;
  for (let x = 0; x < tiles; x += 2) ctx.fillRect(x * cell, 0, cell, size);
  return new THREE.CanvasTexture(canvas);
}`,
	speckle: `function makeSpeckleTexture(colorA, colorB, density) {
  const size = 256, canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = colorA; ctx.fillRect(0, 0, size, size);
  const n = Math.round(60 + density * 40);
  for (let i = 0; i < n; i++) {
    const x = Math.random() * size, y = Math.random() * size, r = 1 + Math.random() * 3.2;
    ctx.globalAlpha = 0.35 + Math.random() * 0.55;
    ctx.fillStyle = colorB;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
  }
  ctx.globalAlpha = 1;
  return new THREE.CanvasTexture(canvas);
}`,
	repeat: `function repeat(texture, x, y) {
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(x, y);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}`,
	geometry: `function makeGeometry(position, index, normal, uv) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  if (index) geo.setIndex(index);
  if (uv) geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  if (normal) geo.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  else geo.computeVertexNormals();
  return geo;
}`
} as const;

const RESERVED = [
	...'break case catch class const continue debugger default delete do else enum export extends false finally for function if import in instanceof let new null return static super switch this throw true try typeof var void while with yield await async arguments eval undefined'.split(
		' '
	),
	...'THREE T g part parts nodes props gltf useMemo useGltf useGLTF Clone GLTFLoader PARTS_FILE window document Math'.split(' '),
	...'RoundedBoxGeometry makeCheckerTexture makeStripeTexture makeSpeckleTexture makeGeometry repeat makeShared placePart'.split(' ')
];

function toVarName(name: string, used: Set<string>): string {
	let base = (name || 'obj')
		.normalize('NFD')
		.replace(/[^a-zA-Z0-9]+/g, ' ')
		.trim()
		.split(' ')
		.map((w, i) => (w ? (i === 0 ? w.charAt(0).toLowerCase() + w.slice(1) : w.charAt(0).toUpperCase() + w.slice(1)) : ''))
		.join('');
	if (!base) base = 'obj';
	if (!/^[a-zA-Z_]/.test(base)) base = 'o' + base;
	let out = base,
		n = 2;
	while (used.has(out)) {
		out = base + n;
		n++;
	}
	used.add(out);
	return out;
}

/** The name as a component or function suffix: letters first, capitalised. */
export function codeName(name: string): string {
	const base = name.replace(/[^a-zA-Z0-9]+/g, ' ').trim().split(' ').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join('');
	return /^[A-Z]/.test(base) ? base : base ? `Prop${base}` : 'MyProp';
}

const hex = (c: string) => '0x' + c.replace('#', '').toUpperCase();
const numbers = (list: number[]) => `[${list.map((v) => String(Math.round(v * 1e4) / 1e4)).join(',')}]`;

/** Degrees to radians, keeping the exact turns exact: a quarter turn written
 *  as 1.571 leaves a visible seam on anything long. */
export function radians(deg: number): string {
	const turns = deg / 180;
	if (Math.abs(deg) < 1e-4) return '0';
	for (const d of [1, 2, 3, 4, 6, 12]) {
		const k = turns * d;
		if (Math.abs(k - Math.round(k)) < 1e-6) {
			const r = Math.round(k);
			const top = r === 1 ? 'Math.PI' : r === -1 ? '-Math.PI' : `${r} * Math.PI`;
			return d === 1 ? top : `${top} / ${d}`;
		}
	}
	return String(Math.round(turns * Math.PI * 1e5) / 1e5);
}

/** The shape builders round a full turn to 6.283, which leaves a hairline gap. */
const exactTurns = (code: string) =>
	code.replace(/(?<![\d.])6\.283(?!\d)/g, 'Math.PI * 2').replace(/(?<![\d.])3\.142(?!\d)/g, 'Math.PI');

export function planScene(
	tree: ExportNode[],
	opts: { name: string; isMissing: (node: ImportedNode) => boolean }
): EmitPlan {
	const name = codeName(opts.name);
	const used = new Set<string>([...RESERVED, name, `create${name}`]);
	const helpers = new Set<keyof typeof HELPERS>();
	const images = new Map<string, EmitImage>();
	const imageFiles = new Set<string>();
	const shapes: string[] = [];
	const materials: string[] = [];
	const constants: string[] = [];
	const shapeIds = new Map<string, string>();
	const materialIds = new Map<string, string>();
	const parts: PartRef[] = [];
	const partIds = new Map<string, string>();
	const partNames = new Set<string>(['Parts']);
	const missing: string[] = [];

	const spec = (id: string) => docStore.doc.materials[id] ?? defaultMaterial();

	function shape(key: string, label: string, code: () => string): string {
		const hit = shapeIds.get(key);
		if (hit) return hit;
		const id = toVarName(`${label} shape`, used);
		shapeIds.set(key, id);
		constants.push(id);
		shapes.push(`const ${id} = ${code()};`);
		return id;
	}

	function imageUrl(assetId: string): string | null {
		const hit = images.get(assetId);
		if (hit) return hit.constant;
		const asset = docStore.doc.assets[assetId];
		if (!asset || asset.source.type === 'library') return null;
		const url = asset.source.type === 'embedded' ? asset.source.dataUrl : asset.source.url;
		const stem = asset.name.replace(/\.[^.]+$/, '');
		const ext = asset.format;
		const clean = stem.replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'image';
		let filename = `${clean}.${ext}`;
		for (let i = 2; imageFiles.has(filename); i++) filename = `${clean}-${i}.${ext}`;
		imageFiles.add(filename);
		const constant = toVarName(`${stem} image`, used);
		images.set(assetId, {
			constant,
			filename,
			url,
			inline: asset.source.type === 'remote' || url.length <= INLINE_IMAGE
		});
		return constant;
	}

	function mapCode(m: MaterialSpec): string | null {
		const t = m.texture;
		let make: string | null = null;
		if (t.type === 'image') {
			const url = t.assetId ? imageUrl(t.assetId) : null;
			if (url) make = `new THREE.TextureLoader().load(${url})`;
		} else if (t.type !== 'none') {
			helpers.add(t.type);
			const fn = { checker: 'makeCheckerTexture', stripes: 'makeStripeTexture', speckle: 'makeSpeckleTexture' }[t.type];
			const a = t.colorA || m.color;
			const b = t.colorB || shadeColor(m.color, -0.22);
			make = `${fn}('${a}', '${b}', ${t.tiles})`;
		}
		if (!make) return null;
		helpers.add('repeat');
		return `repeat(${make}, ${f(t.repeatX)}, ${f(t.repeatY)})`;
	}

	function material(m: MaterialSpec, label: string): string {
		const key = JSON.stringify(m);
		const hit = materialIds.get(key);
		if (hit) return hit;
		const id = toVarName(`${label} material`, used);
		materialIds.set(key, id);
		constants.push(id);
		const p = [`color: ${hex(m.color)}`, `roughness: ${f(m.roughness)}`, `metalness: ${f(m.metalness)}`];
		if (m.flatShading) p.push('flatShading: true');
		if (m.wireframe) p.push('wireframe: true');
		if (m.transparent) p.push('transparent: true', `opacity: ${f(m.opacity)}`);
		if (m.emissiveIntensity > 0) {
			p.push(`emissive: ${hex(m.emissive)}`, `emissiveIntensity: ${f(m.emissiveIntensity)}`);
		}
		if (m.side !== 'front') p.push(`side: THREE.${m.side === 'double' ? 'DoubleSide' : 'BackSide'}`);
		const map = mapCode(m);
		if (map) p.push(`map: ${map}`);
		materials.push(`const ${id} = new THREE.MeshStandardMaterial({\n  ${p.join(',\n  ')}\n});`);
		return id;
	}

	function part(key: string, node: SceneNode): string {
		const hit = partIds.get(key);
		if (hit) return hit;
		const base = codeName(node.name);
		let id = base;
		for (let i = 2; partNames.has(id); i++) id = `${base}${i}`;
		partNames.add(id);
		partIds.set(key, id);
		parts.push({ name: id, nodeId: node.id });
		return id;
	}

	function visit(entry: ExportNode): EmitNode {
		const { node } = entry;
		const out: EmitNode = { node, id: toVarName(node.name, used), children: [] };
		if (!entry.bare) {
			if (isPrimitive(node)) {
				out.geo = shape(shapeKey(node), node.name, () => {
					const code = exactTurns(GEO_DEFS[node.type].code(node.geometry, node.transform.scale));
					if (code.startsWith('makeGeometry(')) helpers.add('geometry');
					return code;
				});
				out.mat = material(spec(node.materialId), node.name);
			} else if (isAuthoredMesh(node)) {
				const m = spec(node.materialId);
				const source = docStore.doc.assets[node.assetId]?.source;
				const payload = source?.type === 'embedded' ? dataUrlToPayload(source.dataUrl) : null;
				if (!payload) missing.push(node.name);
				else if (payload.position.length / 3 > INLINE_VERTICES) {
					out.part = part(`${node.assetId}:${JSON.stringify(m)}`, node);
				} else {
					helpers.add('geometry');
					const smooth = !m.flatShading && !!payload.normal?.length;
					const uv = m.texture.type !== 'none' && !!payload.uv?.length;
					out.geo = shape(`${node.assetId}:${smooth}:${uv}`, node.name, () => {
						const args = [
							numbers(payload.position),
							payload.index?.length ? `[${payload.index.join(',')}]` : 'null',
							smooth ? numbers(payload.normal!) : 'null',
							uv ? numbers(payload.uv!) : 'null'
						];
						while (args.at(-1) === 'null') args.pop();
						return `makeGeometry(\n  ${args.join(',\n  ')}\n)`;
					});
					out.mat = material(m, node.name);
				}
			} else if (isImported(node)) {
				if (opts.isMissing(node)) missing.push(node.name);
				else {
					const paint = node.materialOverride ? JSON.stringify(spec(node.materialOverride)) : '';
					const piece = node.part ? `${node.part.index}:${node.part.name}` : '';
					out.part = part(`${node.assetId}:${piece}:${paint}`, node);
				}
			}
		}
		out.children = entry.children.map(visit);
		return out;
	}

	const nodes = tree.map(visit);
	const order: (keyof typeof HELPERS)[] = ['checker', 'stripes', 'speckle', 'repeat', 'geometry'];
	return {
		name,
		helpers: order.filter((h) => helpers.has(h)).map((h) => HELPERS[h]),
		images: [...images.values()],
		shapes,
		materials,
		constants,
		parts,
		partsFile: `${name}-parts.glb`,
		tree: nodes,
		missing
	};
}

// ---- pieces the three flavours share ------------------------------------------

const D = 1e-4;
const offZero = (v: Vec3) => Math.abs(v.x) > D || Math.abs(v.y) > D || Math.abs(v.z) > D;

/** Position, rotation and scale as argument lists, leaving out the defaults. */
export function transformArgs(node: SceneNode): { position?: string; rotation?: string; scale?: string } {
	const { position: p, rotation: r, scale: s } = node.transform;
	return {
		position: offZero(p) ? `${f(p.x)}, ${f(p.y)}, ${f(p.z)}` : undefined,
		rotation: offZero(r) ? `${radians(r.x)}, ${radians(r.y)}, ${radians(r.z)}` : undefined,
		scale: offZero({ x: s.x - 1, y: s.y - 1, z: s.z - 1 }) ? `${f(s.x)}, ${f(s.y)}, ${f(s.z)}` : undefined
	};
}

export const shadows = (node: SceneNode) =>
	node.kind === 'group' ? { cast: false, receive: false } : { cast: node.castShadow, receive: node.receiveShadow };

export const indent = (block: string, by: string) =>
	block
		.split('\n')
		.map((l) => (l ? by + l : l))
		.join('\n');

/** The image and companion-file constants at the top of every flavour. */
export function fileConstants(plan: EmitPlan): string[] {
	const out: string[] = [];
	if (plan.parts.length) out.push(`const PARTS_FILE = '/${plan.partsFile}';`);
	for (const img of plan.images) {
		out.push(`const ${img.constant} = ${JSON.stringify(img.inline ? img.url : `/${img.filename}`)};`);
	}
	return out;
}

/** Imports for shapes that live outside three's core. */
export const extraImports = (plan: EmitPlan): string[] =>
	plan.shapes.some((s) => s.includes('new RoundedBoxGeometry('))
		? [`import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';`]
		: [];

/** What someone pasting the code has to do about the files it asks for. */
export function fileNote(plan: EmitPlan): string | null {
	const files = [
		...(plan.parts.length ? [plan.partsFile] : []),
		...plan.images.filter((i) => !i.inline).map((i) => i.filename)
	];
	return files.length ? `// Needs these in your site's public folder: ${files.join(', ')}` : null;
}

// ---- three.js -----------------------------------------------------------------

export function emitThree(plan: EmitPlan): string {
	const { name } = plan;
	const loads = plan.parts.length > 0;
	const out: string[] = [];
	out.push(
		loads
			? `// Made with Joratali. Use it with: scene.add(await create${name}())`
			: `// Made with Joratali. Use it with: scene.add(create${name}())`
	);
	const note = fileNote(plan);
	if (note) out.push(note);
	out.push(`import * as THREE from 'three';`, ...extraImports(plan));
	if (loads) out.push(`import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';`);
	const consts = fileConstants(plan);
	if (consts.length) out.push('', ...consts);
	for (const h of plan.helpers) out.push('', h);

	out.push('', `export ${loads ? 'async ' : ''}function create${name}() {`);
	const body: string[] = [];
	if (loads) {
		body.push(
			`const parts = (await new GLTFLoader().loadAsync(PARTS_FILE)).scene;`,
			`const placePart = (name, cast, receive) => {`,
			`  const copy = parts.getObjectByName(name).clone();`,
			`  copy.traverse((o) => {`,
			`    if (o.isMesh) { o.castShadow = cast; o.receiveShadow = receive; }`,
			`  });`,
			`  return copy;`,
			`};`,
			''
		);
	}
	if (plan.shapes.length) body.push('// Shapes', ...plan.shapes, '');
	if (plan.materials.length) body.push('// Materials', ...plan.materials, '');
	body.push(`const g = new THREE.Group();`, `g.name = ${JSON.stringify(name)};`, '');

	const emit = (e: EmitNode, parent: string) => {
		const { cast, receive } = shadows(e.node);
		if (e.part) body.push(`const ${e.id} = placePart(${JSON.stringify(e.part)}, ${cast}, ${receive});`);
		else if (e.geo) body.push(`const ${e.id} = new THREE.Mesh(${e.geo}, ${e.mat});`);
		else body.push(`const ${e.id} = new THREE.Group();`);
		body.push(`${e.id}.name = ${JSON.stringify(e.node.name)};`);
		const t = transformArgs(e.node);
		if (t.position) body.push(`${e.id}.position.set(${t.position});`);
		if (t.rotation) body.push(`${e.id}.rotation.set(${t.rotation});`);
		if (t.scale) body.push(`${e.id}.scale.set(${t.scale});`);
		if (e.geo && cast) body.push(`${e.id}.castShadow = true;`);
		if (e.geo && receive) body.push(`${e.id}.receiveShadow = true;`);
		body.push(`${parent}.add(${e.id});`, '');
		for (const c of e.children) emit(c, e.id);
	};
	if (plan.tree.length) for (const e of plan.tree) emit(e, 'g');
	else body.push('// Nothing here yet. Add some shapes in Joratali first.', '');
	body.push('return g;');

	out.push(indent(body.join('\n'), '  '), '}', '');
	return out.join('\n');
}
