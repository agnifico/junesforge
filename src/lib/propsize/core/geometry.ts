import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { GeometryParams, PrimitiveNode, PrimitiveType, Profile, Vec3 } from './types';
import { isProfile } from './types';
import { degToRadCode, f } from './utils';
import { ICONS } from './icons';
import { defaultProfile, defaultShapeProfile, profileToPoints, profileToShape } from './profile';

export type GeoField = {
	key: string;
	label: string;
	// Sliders require these; bool fields (rendered as a toggle) don't.
	min?: number;
	max?: number;
	step?: number;
	int?: boolean;
	bool?: boolean;
	unit?: string;
};

export type GeoDef = {
	label: string;
	icon: string;
	defaults: GeometryParams;
	fields: GeoField[];
	/** `s` is how far the object is stretched, for shapes with a detail that has
	 *  to keep its own size: a rounded edge stays round on a long box. */
	build: (p: GeometryParams, s?: Vec3) => THREE.BufferGeometry;
	code: (p: GeometryParams, s?: Vec3) => string;
	/** Authored from a 2D outline — the inspector shows the profile editor. */
	profile?: boolean;
	/** Lathe silhouettes are radii; extrude outlines are a closed XY shape. */
	profileKind?: 'lathe' | 'shape';
};

// Angles live in the document as degrees, matching rotation and torus `arc`;
// three.js wants radians, so every angular parameter converts on the way out.
const n = (p: GeometryParams, key: string) => p[key] as number;
const rad = (p: GeometryParams, key: string) => ((p[key] as number) * Math.PI) / 180;
const prof = (p: GeometryParams): Profile => (isProfile(p.profile) ? p.profile : defaultProfile());
const shapeProf = (p: GeometryParams): Profile =>
	isProfile(p.profile) ? p.profile : defaultShapeProfile();

const ONE: Vec3 = { x: 1, y: 1, z: 1 };

/** Real width, height, depth and corner radius of a box stretched by `s`. */
function roundedBox(p: GeometryParams, s: Vec3): [number, number, number, number] {
	const w = n(p, 'width') * Math.abs(s.x), h = n(p, 'height') * Math.abs(s.y), d = n(p, 'depth') * Math.abs(s.z);
	const r = Math.min(n(p, 'round') || 0, Math.min(w, h, d) / 2 - 1e-4);
	return [w, h, d, r > 1e-4 ? r : 0];
}

/** Corner points of the shapes that are a flat outline pushed straight back. */
const OUTLINES = {
	wedge: (p: GeometryParams) => {
		const w = n(p, 'width') / 2, h = n(p, 'height') / 2;
		return [[-w, -h], [w, -h], [w, h]];
	},
	stairs: (p: GeometryParams) => {
		const w = n(p, 'width'), h = n(p, 'height'), steps = Math.max(1, n(p, 'steps'));
		const pts = [[-w / 2, -h / 2], [w / 2, -h / 2]];
		for (let i = steps; i > 0; i--) pts.push([-w / 2 + (w * i) / steps, -h / 2 + (h * i) / steps], [-w / 2 + (w * (i - 1)) / steps, -h / 2 + (h * i) / steps]);
		return pts;
	},
	star: (p: GeometryParams) => {
		const tips = Math.max(3, n(p, 'tips')), r = n(p, 'radius');
		return Array.from({ length: tips * 2 }, (_, i) => {
			const a = Math.PI / 2 + (i / tips) * Math.PI, d = i % 2 ? r * n(p, 'inner') : r;
			return [Math.cos(a) * d, Math.sin(a) * d];
		});
	}
};
const pushed = (kind: keyof typeof OUTLINES) => ({
	build: (p: GeometryParams) =>
		new THREE.ExtrudeGeometry(new THREE.Shape(OUTLINES[kind](p).map(([x, y]) => new THREE.Vector2(x, y))), { depth: n(p, 'depth'), bevelEnabled: false }).translate(0, 0, -n(p, 'depth') / 2),
	code: (p: GeometryParams) =>
		`new THREE.ExtrudeGeometry(new THREE.Shape([${OUTLINES[kind](p).map(([x, y]) => `new THREE.Vector2(${f(x)}, ${f(y)})`).join(', ')}]), { depth: ${f(n(p, 'depth'))}, bevelEnabled: false }).translate(0, 0, ${f(-n(p, 'depth') / 2)})`
});

/** Cut through the wall of a hollow tube, spun around the middle. Corners are
 *  doubled so each face keeps its own shading. */
function tubeWall(p: GeometryParams): number[][] {
	const out = n(p, 'radius'), inn = Math.max(0.001, out - Math.min(n(p, 'wall'), out * 0.98)), h = n(p, 'height') / 2;
	return [[inn, -h], [out, -h], [out, -h], [out, h], [out, h], [inn, h], [inn, h], [inn, -h]];
}

/** Up, round the bend, and on. Centred, so it turns about its own middle. */
function pipePath(p: GeometryParams): THREE.Vector3[] {
	const bend = rad(p, 'bend'), r = n(p, 'bendRadius'), a = n(p, 'start'), b = n(p, 'end');
	const pts = a > 0 ? [new THREE.Vector3(0, 0, 0)] : [];
	const count = Math.max(1, Math.round(n(p, 'smooth') * Math.max(0.25, bend / (Math.PI / 2))));
	for (let i = 0; i <= count; i++) {
		const t = (i / count) * bend;
		pts.push(new THREE.Vector3(r * (1 - Math.cos(t)), a + r * Math.sin(t), 0));
	}
	if (b > 0) pts.push(pts[pts.length - 1].clone().add(new THREE.Vector3(Math.sin(bend) * b, Math.cos(bend) * b, 0)));
	const mid = new THREE.Box3().setFromPoints(pts).getCenter(new THREE.Vector3());
	return pts.map((v) => v.sub(mid));
}

/** Rings around the path, square to it, with both ends closed. */
function buildPipe(p: GeometryParams): THREE.BufferGeometry {
	const path = pipePath(p), sides = Math.max(3, n(p, 'sides')), r = n(p, 'radius');
	const pos: number[] = [], normal: number[] = [], index: number[] = [];
	const z = new THREE.Vector3(0, 0, 1);
	const along = path.map((_, i) =>
		path[Math.min(path.length - 1, i + 1)].clone().sub(path[Math.max(0, i - 1)]).normalize()
	);
	const ring = (i: number, face?: THREE.Vector3) => {
		const side = new THREE.Vector3().crossVectors(along[i], z).normalize();
		for (let k = 0; k <= sides; k++) {
			const t = (k / sides) * Math.PI * 2;
			const out = side.clone().multiplyScalar(Math.cos(t)).addScaledVector(z, Math.sin(t));
			const at = path[i].clone().addScaledVector(out, r);
			pos.push(at.x, at.y, at.z);
			const m = face ?? out;
			normal.push(m.x, m.y, m.z);
		}
	};
	path.forEach((_, i) => ring(i));
	const w = sides + 1;
	for (let i = 0; i < path.length - 1; i++)
		for (let k = 0; k < sides; k++) {
			const a = i * w + k, b = a + w;
			index.push(a, b, a + 1, b, b + 1, a + 1);
		}
	for (const [i, dir] of [[0, -1], [path.length - 1, 1]] as const) {
		const face = along[i].clone().multiplyScalar(dir), c = pos.length / 3;
		pos.push(path[i].x, path[i].y, path[i].z);
		normal.push(face.x, face.y, face.z);
		ring(i, face);
		for (let k = 1; k <= sides; k++) dir > 0 ? index.push(c, c + k + 1, c + k) : index.push(c, c + k, c + k + 1);
	}
	const uv: number[] = [];
	for (let i = 0; i < pos.length / 3; i++) uv.push((i % w) / sides, Math.min(1, Math.floor(i / w) / (path.length - 1)));
	const geo = new THREE.BufferGeometry();
	geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
	geo.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
	geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
	geo.setIndex(index);
	return geo;
}

function emitShapeConstructor(profile: Profile): string {
	const lines = ['(() => {', '  const s = new THREE.Shape();', `  s.moveTo(${f(profile.start.x)}, ${f(profile.start.y)});`];
	for (const seg of profile.segments) {
		if (seg.type === 'line') {
			lines.push(`  s.lineTo(${f(seg.to.x)}, ${f(seg.to.y)});`);
		} else if (seg.type === 'quad') {
			lines.push(
				`  s.quadraticCurveTo(${f(seg.ctrl.x)}, ${f(seg.ctrl.y)}, ${f(seg.to.x)}, ${f(seg.to.y)});`
			);
		} else {
			lines.push(
				`  s.bezierCurveTo(${f(seg.c1.x)}, ${f(seg.c1.y)}, ${f(seg.c2.x)}, ${f(seg.c2.y)}, ${f(seg.to.x)}, ${f(seg.to.y)});`
			);
		}
	}
	if (profile.closed !== false) lines.push('  s.closePath();');
	lines.push('  return s;', '})()');
	return lines.join('\n');
}

/** Shared trailing fields for the shapes that can be swept through part of a turn. */
const ARC_FIELDS: GeoField[] = [
	{ key: 'thetaStart', label: 'Slice start', min: 0, max: 360, step: 1, unit: '°' },
	{ key: 'thetaLength', label: 'Slice', min: 1, max: 360, step: 1, unit: '°' }
];

export const GEO_DEFS: Record<PrimitiveType, GeoDef> = {
	box: {
		label: 'Box',
		icon: ICONS.box,
		defaults: { width: 1, height: 1, depth: 1, wSeg: 1, hSeg: 1, dSeg: 1, round: 0, roundSeg: 3 },
		fields: [
			{ key: 'width', label: 'Width', min: 0.05, max: 8, step: 0.05 },
			{ key: 'height', label: 'Height', min: 0.05, max: 8, step: 0.05 },
			{ key: 'depth', label: 'Depth', min: 0.05, max: 8, step: 0.05 },
			{ key: 'round', label: 'Rounded edges', min: 0, max: 1, step: 0.01 },
			{ key: 'roundSeg', label: 'Edge smoothness', min: 1, max: 8, step: 1, int: true },
			{ key: 'wSeg', label: 'Columns', min: 1, max: 16, step: 1, int: true },
			{ key: 'hSeg', label: 'Rows', min: 1, max: 16, step: 1, int: true },
			{ key: 'dSeg', label: 'Layers', min: 1, max: 16, step: 1, int: true }
		],
		build: (p, s = ONE) => {
			const [w, h, d, r] = roundedBox(p, s);
			if (!r) return new THREE.BoxGeometry(n(p, 'width'), n(p, 'height'), n(p, 'depth'), n(p, 'wSeg'), n(p, 'hSeg'), n(p, 'dSeg'));
			return new RoundedBoxGeometry(w, h, d, n(p, 'roundSeg'), r).scale(1 / Math.abs(s.x), 1 / Math.abs(s.y), 1 / Math.abs(s.z));
		},
		code: (p, s = ONE) => {
			const [w, h, d, r] = roundedBox(p, s);
			if (r) {
				const flat = [s.x, s.y, s.z].every((v) => Math.abs(Math.abs(v) - 1) < 1e-4);
				const back = [s.x, s.y, s.z].map((v) => `1 / ${f(Math.abs(v))}`).join(', ');
				return `new RoundedBoxGeometry(${f(w)}, ${f(h)}, ${f(d)}, ${p.roundSeg}, ${f(r)})${flat ? '' : `.scale(${back})`}`;
			}
			return `new THREE.BoxGeometry(${f(p.width as number)}, ${f(p.height as number)}, ${f(p.depth as number)}, ${p.wSeg}, ${p.hSeg}, ${p.dSeg})`;
		}
	},
	sphere: {
		label: 'Sphere',
		icon: ICONS.sphere,
		// phi sweeps around the equator, theta from pole to pole — together they
		// give orange slices, hemispheres and domes from one primitive.
		defaults: { radius: 0.75, wSeg: 8, hSeg: 6, phiStart: 0, phiLength: 360, thetaStart: 0, thetaLength: 180 },
		fields: [
			{ key: 'radius', label: 'Radius', min: 0.05, max: 6, step: 0.05 },
			{ key: 'wSeg', label: 'Columns', min: 3, max: 48, step: 1, int: true },
			{ key: 'hSeg', label: 'Rows', min: 2, max: 32, step: 1, int: true },
			{ key: 'phiStart', label: 'Slice start', min: 0, max: 360, step: 1, unit: '°' },
			{ key: 'phiLength', label: 'Slice', min: 1, max: 360, step: 1, unit: '°' },
			{ key: 'thetaStart', label: 'Cut from top', min: 0, max: 180, step: 1, unit: '°' },
			{ key: 'thetaLength', label: 'Height kept', min: 1, max: 180, step: 1, unit: '°' }
		],
		build: (p) =>
			new THREE.SphereGeometry(
				n(p, 'radius'), n(p, 'wSeg'), n(p, 'hSeg'),
				rad(p, 'phiStart'), rad(p, 'phiLength'), rad(p, 'thetaStart'), rad(p, 'thetaLength')
			),
		code: (p) =>
			`new THREE.SphereGeometry(${f(n(p, 'radius'))}, ${p.wSeg}, ${p.hSeg}, ${degToRadCode(n(p, 'phiStart'))}, ${degToRadCode(n(p, 'phiLength'))}, ${degToRadCode(n(p, 'thetaStart'))}, ${degToRadCode(n(p, 'thetaLength'))})`
	},
	icosa: {
		label: 'Icosahedron',
		icon: ICONS.icosa,
		defaults: { radius: 0.75, detail: 0 },
		fields: [
			{ key: 'radius', label: 'Radius', min: 0.05, max: 6, step: 0.05 },
			{ key: 'detail', label: 'Detail', min: 0, max: 4, step: 1, int: true }
		],
		build: (p) => new THREE.IcosahedronGeometry(p.radius as number, p.detail as number),
		code: (p) => `new THREE.IcosahedronGeometry(${f(p.radius as number)}, ${p.detail})`
	},
	octa: {
		label: 'Octahedron',
		icon: ICONS.octa,
		defaults: { radius: 0.75, detail: 0 },
		fields: [
			{ key: 'radius', label: 'Radius', min: 0.05, max: 6, step: 0.05 },
			{ key: 'detail', label: 'Detail', min: 0, max: 4, step: 1, int: true }
		],
		build: (p) => new THREE.OctahedronGeometry(p.radius as number, p.detail as number),
		code: (p) => `new THREE.OctahedronGeometry(${f(p.radius as number)}, ${p.detail})`
	},
	dodeca: {
		label: 'Dodecahedron',
		icon: ICONS.dodeca,
		defaults: { radius: 0.75, detail: 0 },
		fields: [
			{ key: 'radius', label: 'Radius', min: 0.05, max: 6, step: 0.05 },
			{ key: 'detail', label: 'Detail', min: 0, max: 4, step: 1, int: true }
		],
		build: (p) => new THREE.DodecahedronGeometry(p.radius as number, p.detail as number),
		code: (p) => `new THREE.DodecahedronGeometry(${f(p.radius as number)}, ${p.detail})`
	},
	tetra: {
		label: 'Tetrahedron',
		icon: ICONS.tetra,
		defaults: { radius: 0.75, detail: 0 },
		fields: [
			{ key: 'radius', label: 'Radius', min: 0.05, max: 6, step: 0.05 },
			{ key: 'detail', label: 'Detail', min: 0, max: 4, step: 1, int: true }
		],
		build: (p) => new THREE.TetrahedronGeometry(p.radius as number, p.detail as number),
		code: (p) => `new THREE.TetrahedronGeometry(${f(p.radius as number)}, ${p.detail})`
	},
	torus: {
		label: 'Donut',
		icon: ICONS.torus,
		defaults: { radius: 0.6, tube: 0.25, radialSeg: 8, tubularSeg: 20, arc: 360 },
		fields: [
			{ key: 'radius', label: 'Radius', min: 0.05, max: 6, step: 0.05 },
			{ key: 'tube', label: 'Thickness', min: 0.02, max: 2, step: 0.02 },
			{ key: 'radialSeg', label: 'Sides', min: 3, max: 32, step: 1, int: true },
			{ key: 'tubularSeg', label: 'Smoothness', min: 3, max: 64, step: 1, int: true },
			{ key: 'arc', label: 'Arc', min: 10, max: 360, step: 5, unit: '°' }
		],
		build: (p) =>
			new THREE.TorusGeometry(
				p.radius as number,
				p.tube as number,
				p.radialSeg as number,
				p.tubularSeg as number,
				((p.arc as number) * Math.PI) / 180
			),
		code: (p) =>
			`new THREE.TorusGeometry(${f(p.radius as number)}, ${f(p.tube as number)}, ${p.radialSeg}, ${p.tubularSeg}, ${degToRadCode(p.arc as number)})`
	},
	torusKnot: {
		label: 'Knot',
		icon: ICONS.torusKnot,
		defaults: { radius: 0.5, tube: 0.18, tubularSeg: 64, radialSeg: 8, p: 2, q: 3 },
		fields: [
			{ key: 'radius', label: 'Radius', min: 0.05, max: 5, step: 0.05 },
			{ key: 'tube', label: 'Thickness', min: 0.02, max: 1.5, step: 0.02 },
			{ key: 'tubularSeg', label: 'Smoothness', min: 8, max: 200, step: 1, int: true },
			{ key: 'radialSeg', label: 'Sides', min: 3, max: 32, step: 1, int: true },
			{ key: 'p', label: 'Loops around', min: 1, max: 10, step: 1, int: true },
			{ key: 'q', label: 'Loops through', min: 1, max: 10, step: 1, int: true }
		],
		build: (p) =>
			new THREE.TorusKnotGeometry(
				p.radius as number,
				p.tube as number,
				p.tubularSeg as number,
				p.radialSeg as number,
				p.p as number,
				p.q as number
			),
		code: (p) =>
			`new THREE.TorusKnotGeometry(${f(p.radius as number)}, ${f(p.tube as number)}, ${p.tubularSeg}, ${p.radialSeg}, ${p.p}, ${p.q})`
	},
	cylinder: {
		label: 'Cylinder',
		icon: ICONS.cylinder,
		defaults: { radiusTop: 0.5, radiusBottom: 0.5, height: 1.2, radialSeg: 8, heightSeg: 1, openEnded: false, thetaStart: 0, thetaLength: 360 },
		fields: [
			{ key: 'radiusTop', label: 'Top radius', min: 0, max: 5, step: 0.05 },
			{ key: 'radiusBottom', label: 'Bottom radius', min: 0, max: 5, step: 0.05 },
			{ key: 'height', label: 'Height', min: 0.05, max: 8, step: 0.05 },
			{ key: 'radialSeg', label: 'Sides', min: 3, max: 32, step: 1, int: true },
			{ key: 'heightSeg', label: 'Rows', min: 1, max: 16, step: 1, int: true },
			{ key: 'openEnded', label: 'Open ended', bool: true },
			...ARC_FIELDS
		],
		build: (p) =>
			new THREE.CylinderGeometry(
				n(p, 'radiusTop'), n(p, 'radiusBottom'), n(p, 'height'),
				n(p, 'radialSeg'), n(p, 'heightSeg'), p.openEnded as boolean,
				rad(p, 'thetaStart'), rad(p, 'thetaLength')
			),
		code: (p) =>
			`new THREE.CylinderGeometry(${f(n(p, 'radiusTop'))}, ${f(n(p, 'radiusBottom'))}, ${f(n(p, 'height'))}, ${p.radialSeg}, ${p.heightSeg}, ${p.openEnded}, ${degToRadCode(n(p, 'thetaStart'))}, ${degToRadCode(n(p, 'thetaLength'))})`
	},
	cone: {
		label: 'Cone',
		icon: ICONS.cone,
		defaults: { radius: 0.6, height: 1.3, radialSeg: 8, heightSeg: 1, openEnded: false, thetaStart: 0, thetaLength: 360 },
		fields: [
			{ key: 'radius', label: 'Radius', min: 0.05, max: 5, step: 0.05 },
			{ key: 'height', label: 'Height', min: 0.05, max: 8, step: 0.05 },
			{ key: 'radialSeg', label: 'Sides', min: 3, max: 32, step: 1, int: true },
			{ key: 'heightSeg', label: 'Rows', min: 1, max: 16, step: 1, int: true },
			{ key: 'openEnded', label: 'Open ended', bool: true },
			...ARC_FIELDS
		],
		build: (p) =>
			new THREE.ConeGeometry(
				n(p, 'radius'), n(p, 'height'), n(p, 'radialSeg'), n(p, 'heightSeg'),
				p.openEnded as boolean, rad(p, 'thetaStart'), rad(p, 'thetaLength')
			),
		code: (p) =>
			`new THREE.ConeGeometry(${f(n(p, 'radius'))}, ${f(n(p, 'height'))}, ${p.radialSeg}, ${p.heightSeg}, ${p.openEnded}, ${degToRadCode(n(p, 'thetaStart'))}, ${degToRadCode(n(p, 'thetaLength'))})`
	},
	plane: {
		label: 'Plane',
		icon: ICONS.plane,
		defaults: { width: 1.5, height: 1.5, wSeg: 1, hSeg: 1 },
		fields: [
			{ key: 'width', label: 'Width', min: 0.05, max: 10, step: 0.05 },
			{ key: 'height', label: 'Height', min: 0.05, max: 10, step: 0.05 },
			{ key: 'wSeg', label: 'Columns', min: 1, max: 32, step: 1, int: true },
			{ key: 'hSeg', label: 'Rows', min: 1, max: 32, step: 1, int: true }
		],
		build: (p) =>
			new THREE.PlaneGeometry(p.width as number, p.height as number, p.wSeg as number, p.hSeg as number),
		code: (p) =>
			`new THREE.PlaneGeometry(${f(p.width as number)}, ${f(p.height as number)}, ${p.wSeg}, ${p.hSeg})`
	},
	circle: {
		label: 'Disc',
		icon: ICONS.circle,
		defaults: { radius: 0.75, segments: 24, thetaStart: 0, thetaLength: 360 },
		fields: [
			{ key: 'radius', label: 'Radius', min: 0.05, max: 6, step: 0.05 },
			{ key: 'segments', label: 'Sides', min: 3, max: 64, step: 1, int: true },
			...ARC_FIELDS
		],
		build: (p) =>
			new THREE.CircleGeometry(n(p, 'radius'), n(p, 'segments'), rad(p, 'thetaStart'), rad(p, 'thetaLength')),
		code: (p) =>
			`new THREE.CircleGeometry(${f(n(p, 'radius'))}, ${p.segments}, ${degToRadCode(n(p, 'thetaStart'))}, ${degToRadCode(n(p, 'thetaLength'))})`
	},
	ring: {
		label: 'Flat ring',
		icon: ICONS.ring,
		// A partial sweep turns this into an arch band or a clock face wedge.
		defaults: { innerRadius: 0.35, outerRadius: 0.75, thetaSegments: 24, phiSegments: 1, thetaStart: 0, thetaLength: 360 },
		fields: [
			{ key: 'innerRadius', label: 'Inner radius', min: 0, max: 6, step: 0.05 },
			{ key: 'outerRadius', label: 'Outer radius', min: 0.05, max: 6, step: 0.05 },
			{ key: 'thetaSegments', label: 'Sides', min: 3, max: 64, step: 1, int: true },
			{ key: 'phiSegments', label: 'Sides', min: 1, max: 16, step: 1, int: true },
			...ARC_FIELDS
		],
		build: (p) =>
			new THREE.RingGeometry(
				n(p, 'innerRadius'), n(p, 'outerRadius'), n(p, 'thetaSegments'), n(p, 'phiSegments'),
				rad(p, 'thetaStart'), rad(p, 'thetaLength')
			),
		code: (p) =>
			`new THREE.RingGeometry(${f(n(p, 'innerRadius'))}, ${f(n(p, 'outerRadius'))}, ${p.thetaSegments}, ${p.phiSegments}, ${degToRadCode(n(p, 'thetaStart'))}, ${degToRadCode(n(p, 'thetaLength'))})`
	},
	capsule: {
		label: 'Capsule',
		icon: ICONS.capsule,
		defaults: { radius: 0.35, height: 0.8, capSegments: 6, radialSegments: 12, heightSegments: 1 },
		fields: [
			{ key: 'radius', label: 'Radius', min: 0.02, max: 4, step: 0.05 },
			{ key: 'height', label: 'Body height', min: 0, max: 8, step: 0.05 },
			{ key: 'capSegments', label: 'Cap smoothness', min: 1, max: 24, step: 1, int: true },
			{ key: 'radialSegments', label: 'Sides', min: 3, max: 48, step: 1, int: true },
			{ key: 'heightSegments', label: 'Rows', min: 1, max: 16, step: 1, int: true }
		],
		build: (p) =>
			new THREE.CapsuleGeometry(
				n(p, 'radius'), n(p, 'height'), n(p, 'capSegments'), n(p, 'radialSegments'), n(p, 'heightSegments')
			),
		code: (p) =>
			`new THREE.CapsuleGeometry(${f(n(p, 'radius'))}, ${f(n(p, 'height'))}, ${p.capSegments}, ${p.radialSegments}, ${p.heightSegments})`
	},
	wedge: {
		label: 'Ramp',
		icon: ICONS.wedge,
		defaults: { width: 1.5, height: 0.8, depth: 1 },
		fields: [
			{ key: 'width', label: 'Width', min: 0.05, max: 8, step: 0.05 },
			{ key: 'height', label: 'Height', min: 0.05, max: 8, step: 0.05 },
			{ key: 'depth', label: 'Depth', min: 0.05, max: 8, step: 0.05 }
		],
		...pushed('wedge')
	},
	stairs: {
		label: 'Stairs',
		icon: ICONS.stairs,
		defaults: { width: 1.6, height: 1, depth: 1, steps: 5 },
		fields: [
			{ key: 'steps', label: 'Steps', min: 1, max: 30, step: 1, int: true },
			{ key: 'width', label: 'Width', min: 0.05, max: 12, step: 0.05 },
			{ key: 'height', label: 'Height', min: 0.05, max: 12, step: 0.05 },
			{ key: 'depth', label: 'Depth', min: 0.05, max: 8, step: 0.05 }
		],
		...pushed('stairs')
	},
	tube: {
		label: 'Hollow tube',
		icon: ICONS.tube,
		defaults: { radius: 0.6, height: 1, wall: 0.12, sides: 16 },
		fields: [
			{ key: 'radius', label: 'Radius', min: 0.05, max: 6, step: 0.05 },
			{ key: 'height', label: 'Height', min: 0.02, max: 8, step: 0.05 },
			{ key: 'wall', label: 'Wall thickness', min: 0.01, max: 2, step: 0.01 },
			{ key: 'sides', label: 'Sides', min: 3, max: 64, step: 1, int: true }
		],
		build: (p) => new THREE.LatheGeometry(tubeWall(p).map(([x, y]) => new THREE.Vector2(x, y)), n(p, 'sides')),
		code: (p) => `new THREE.LatheGeometry([${tubeWall(p).map(([x, y]) => `new THREE.Vector2(${f(x)}, ${f(y)})`).join(', ')}], ${p.sides})`
	},
	pipe: {
		label: 'Bent pipe',
		icon: ICONS.pipe,
		defaults: { radius: 0.12, start: 0.6, bend: 90, bendRadius: 0.35, end: 0.6, sides: 12, smooth: 8 },
		fields: [
			{ key: 'radius', label: 'Thickness', min: 0.01, max: 2, step: 0.01 },
			{ key: 'bend', label: 'Bend', min: 0, max: 340, step: 1, unit: '°' },
			{ key: 'bendRadius', label: 'Bend size', min: 0.02, max: 4, step: 0.01 },
			{ key: 'start', label: 'Length before', min: 0, max: 8, step: 0.05 },
			{ key: 'end', label: 'Length after', min: 0, max: 8, step: 0.05 },
			{ key: 'sides', label: 'Sides', min: 3, max: 32, step: 1, int: true },
			{ key: 'smooth', label: 'Bend smoothness', min: 1, max: 24, step: 1, int: true }
		],
		build: buildPipe,
		code: (p) => {
			const g = buildPipe(p);
			const list = (a: ArrayLike<number>) => `[${Array.from(a, (v) => Math.round(v * 1e4) / 1e4).join(',')}]`;
			return `makeGeometry(\n  ${list(g.getAttribute('position').array)},\n  ${list(g.index!.array)},\n  ${list(g.getAttribute('normal').array)},\n  ${list(g.getAttribute('uv').array)}\n)`;
		}
	},
	star: {
		label: 'Star',
		icon: ICONS.star,
		defaults: { radius: 0.8, inner: 0.45, depth: 0.25, tips: 5 },
		fields: [
			{ key: 'tips', label: 'Points', min: 3, max: 24, step: 1, int: true },
			{ key: 'inner', label: 'Fatness', min: 0.1, max: 1, step: 0.01 },
			{ key: 'radius', label: 'Radius', min: 0.05, max: 6, step: 0.05 },
			{ key: 'depth', label: 'Depth', min: 0.02, max: 4, step: 0.02 }
		],
		...pushed('star')
	},
	lathe: {
		label: 'Vase',
		icon: ICONS.lathe,
		profile: true,
		profileKind: 'lathe',
		// The outline is revolved around Y, so a partial sweep leaves a cutaway —
		// useful for showing a vessel's inside, or for half a column against a wall.
		defaults: { profile: defaultProfile(), segments: 16, curveSegments: 12, phiStart: 0, phiLength: 360 },
		fields: [
			{ key: 'segments', label: 'Sides', min: 3, max: 64, step: 1, int: true },
			{ key: 'curveSegments', label: 'Curve smoothness', min: 2, max: 32, step: 1, int: true },
			{ key: 'phiStart', label: 'Slice start', min: 0, max: 360, step: 1, unit: '°' },
			{ key: 'phiLength', label: 'Slice', min: 1, max: 360, step: 1, unit: '°' }
		],
		build: (p) =>
			new THREE.LatheGeometry(
				profileToPoints(prof(p), n(p, 'curveSegments')).map((v) => new THREE.Vector2(Math.max(0, v.x), v.y)),
				n(p, 'segments'),
				rad(p, 'phiStart'),
				rad(p, 'phiLength')
			),
		code: (p) => {
			const pts = profileToPoints(prof(p), n(p, 'curveSegments'))
				.map((v) => `new THREE.Vector2(${f(Math.max(0, v.x))}, ${f(v.y)})`)
				.join(', ');
			return `new THREE.LatheGeometry([${pts}], ${p.segments}, ${degToRadCode(n(p, 'phiStart'))}, ${degToRadCode(n(p, 'phiLength'))})`;
		}
	},
	extrude: {
		label: 'Cut-out',
		icon: ICONS.extrude,
		profile: true,
		profileKind: 'shape',
		defaults: {
			profile: defaultShapeProfile(),
			depth: 0.35,
			steps: 1,
			bevelEnabled: true,
			bevelThickness: 0.04,
			bevelSize: 0.04,
			bevelSegments: 1,
			curveSegments: 8
		},
		fields: [
			{ key: 'depth', label: 'Depth', min: 0.02, max: 4, step: 0.02 },
			{ key: 'steps', label: 'Steps', min: 1, max: 12, step: 1, int: true },
			{ key: 'bevelEnabled', label: 'Bevel', bool: true },
			{ key: 'bevelThickness', label: 'Bevel depth', min: 0, max: 0.4, step: 0.01 },
			{ key: 'bevelSize', label: 'Bevel width', min: 0, max: 0.4, step: 0.01 },
			{ key: 'bevelSegments', label: 'Bevel smoothness', min: 1, max: 8, step: 1, int: true },
			{ key: 'curveSegments', label: 'Curve smoothness', min: 2, max: 32, step: 1, int: true }
		],
		build: (p) =>
			new THREE.ExtrudeGeometry(profileToShape(shapeProf(p)), {
				depth: n(p, 'depth'),
				steps: n(p, 'steps'),
				bevelEnabled: !!p.bevelEnabled,
				bevelThickness: n(p, 'bevelThickness'),
				bevelSize: n(p, 'bevelSize'),
				bevelSegments: n(p, 'bevelSegments'),
				curveSegments: n(p, 'curveSegments')
			}),
		code: (p) =>
			`new THREE.ExtrudeGeometry(${emitShapeConstructor(shapeProf(p))}, { depth: ${f(n(p, 'depth'))}, steps: ${p.steps}, bevelEnabled: ${!!p.bevelEnabled}, bevelThickness: ${f(n(p, 'bevelThickness'))}, bevelSize: ${f(n(p, 'bevelSize'))}, bevelSegments: ${p.bevelSegments}, curveSegments: ${p.curveSegments} })`
	}
};

/** Fields that say nothing the Size row doesn't already. The inspector leaves
 *  them out, so there's one place to make something bigger, not two. */
export const SIZE_ONLY: Partial<Record<PrimitiveType, string[]>> = {
	box: ['width', 'height', 'depth'],
	plane: ['width', 'height'],
	sphere: ['radius'],
	icosa: ['radius'],
	octa: ['radius'],
	dodeca: ['radius'],
	tetra: ['radius'],
	cone: ['radius', 'height'],
	circle: ['radius'],
	cylinder: ['height'],
	extrude: ['depth'],
	wedge: ['width', 'height', 'depth'],
	stairs: ['width', 'height', 'depth'],
	tube: ['radius', 'height'],
	star: ['radius', 'depth']
};

/** What a primitive looks like right now, stretch included where it matters. */
export const shapeKey = (node: PrimitiveNode): string =>
	`${node.type}:${JSON.stringify(node.geometry)}` +
	(node.type === 'box' && (node.geometry.round as number) > 0 ? JSON.stringify(node.transform.scale) : '');
export const buildShape = (node: PrimitiveNode) => GEO_DEFS[node.type].build(node.geometry, node.transform.scale);

/** In the order people reach for them. */
export const PRIMITIVE_TYPES: PrimitiveType[] = [
	'box', 'cylinder', 'sphere', 'cone', 'torus', 'plane',
	'capsule', 'tube', 'wedge', 'stairs', 'pipe', 'star',
	'lathe', 'extrude', 'circle', 'ring', 'torusKnot', 'tetra',
	'octa', 'icosa', 'dodeca'
];

export function defaultGroundY(type: PrimitiveType) {
	// A lathe profile is authored upward from y = 0, so it already sits on the
	// grid — lifting it would float the object.
	if (type === 'lathe' || type === 'extrude') return 0;
	const def = GEO_DEFS[type].defaults;
	if ('height' in def && typeof def.height === 'number') return def.height / 2;
	if ('radius' in def && typeof def.radius === 'number') return def.radius * 0.75;
	return 0.6;
}

// ---- applying scale into geometry parameters --------------------------------

/**
 * Folding a scale factor into a primitive's own parameters, so a box you
 * stretched to twice its width reports as a wider box at scale 1 rather than a
 * 1-wide box with a 2 in it.
 *
 * This is Blender's Apply Scale, except better suited to what Propsize stores:
 * Blender has to bake the factor into mesh data, while a parametric primitive
 * can simply carry a bigger number and stay parametric. The Inspector then
 * reads true dimensions, exported code carries honest constructor arguments,
 * and stacking a second part on top stops requiring mental arithmetic.
 *
 * Not every primitive can express every scale. A sphere has one radius, so it
 * can absorb a uniform scale and nothing else; a cylinder's radius spans both X
 * and Z, so those two factors have to agree. Rather than silently approximating
 * (which would change the model's shape behind the user's back) an absorber
 * returns false and the caller reports what it skipped and why.
 */
const NEAR = 1e-4;
const near = (a: number, b: number) => Math.abs(a - b) <= NEAR * Math.max(1, Math.abs(a), Math.abs(b));

type Scale3 = { x: number; y: number; z: number };

function mul(geo: GeometryParams, key: string, k: number) {
	const v = geo[key];
	if (typeof v === 'number') geo[key] = v * k;
}

function scaleProfile(geo: GeometryParams, key: string, sx: number, sy: number) {
	const p = geo[key];
	if (!isProfile(p)) return;
	const pt = (v: { x: number; y: number }) => ({ x: v.x * sx, y: v.y * sy });
	geo[key] = {
		start: pt(p.start),
		closed: p.closed,
		segments: p.segments.map((seg) => {
			if (seg.type === 'line') return { type: 'line' as const, to: pt(seg.to) };
			if (seg.type === 'quad')
				return { type: 'quad' as const, ctrl: pt(seg.ctrl), to: pt(seg.to) };
			return { type: 'cubic' as const, c1: pt(seg.c1), c2: pt(seg.c2), to: pt(seg.to) };
		})
	} satisfies Profile;
}

/** Why a primitive refused a scale, phrased for a toast. */
export type AbsorbFailure = 'uniform' | 'radial-xz' | 'radial-xy' | 'flat-z';

export const ABSORB_REASON: Record<AbsorbFailure, string> = {
	uniform: 'needs the same scale on all three axes',
	'radial-xz': 'needs matching X and Z scale (its radius spans both)',
	'radial-xy': 'needs matching X and Y scale (its radius spans both)',
	'flat-z': 'is flat, so it cannot absorb a Z scale'
};

/**
 * Fold `s` into `geo` in place. Returns null on success, or the reason it
 * could not be done. `geo` is left untouched on failure.
 */
export function absorbScale(
	type: PrimitiveType,
	geo: GeometryParams,
	s: Scale3
): AbsorbFailure | null {
	const uniform = near(s.x, s.y) && near(s.y, s.z);
	const radialXZ = near(s.x, s.z);
	const radialXY = near(s.x, s.y);

	switch (type) {
		// Independent per-axis extents: absorbs anything.
		case 'box':
		case 'wedge':
		case 'stairs':
			mul(geo, 'width', s.x);
			mul(geo, 'height', s.y);
			mul(geo, 'depth', s.z);
			return null;

		// Flat in XY, no depth to scale.
		case 'plane':
			if (!near(s.z, 1)) return 'flat-z';
			mul(geo, 'width', s.x);
			mul(geo, 'height', s.y);
			return null;

		// Round in XY.
		case 'circle':
			if (!radialXY) return 'radial-xy';
			if (!near(s.z, 1)) return 'flat-z';
			mul(geo, 'radius', s.x);
			return null;
		case 'ring':
			if (!radialXY) return 'radial-xy';
			if (!near(s.z, 1)) return 'flat-z';
			mul(geo, 'innerRadius', s.x);
			mul(geo, 'outerRadius', s.x);
			return null;

		// Axis along Y, round in XZ.
		case 'cylinder':
			if (!radialXZ) return 'radial-xz';
			mul(geo, 'radiusTop', s.x);
			mul(geo, 'radiusBottom', s.x);
			mul(geo, 'height', s.y);
			return null;
		case 'cone':
		case 'capsule':
		case 'tube':
			if (!radialXZ) return 'radial-xz';
			mul(geo, 'radius', s.x);
			mul(geo, 'height', s.y);
			return null;

		// A revolved profile: x is radius, y is height.
		case 'lathe':
			if (!radialXZ) return 'radial-xz';
			scaleProfile(geo, 'profile', s.x, s.y);
			return null;

		// A 2D outline in XY pushed along Z.
		case 'extrude':
			scaleProfile(geo, 'profile', s.x, s.y);
			mul(geo, 'depth', s.z);
			return null;

		case 'star':
			if (!radialXY) return 'radial-xy';
			mul(geo, 'radius', s.x);
			mul(geo, 'depth', s.z);
			return null;
		case 'pipe':
			if (!uniform) return 'uniform';
			for (const k of ['radius', 'start', 'bendRadius', 'end']) mul(geo, k, s.x);
			return null;

		// One radius, so nothing but a uniform scale fits.
		case 'sphere':
		case 'icosa':
		case 'octa':
		case 'dodeca':
		case 'tetra':
			if (!uniform) return 'uniform';
			mul(geo, 'radius', s.x);
			return null;
		case 'torus':
		case 'torusKnot':
			if (!uniform) return 'uniform';
			mul(geo, 'radius', s.x);
			mul(geo, 'tube', s.x);
			return null;
	}
	return 'uniform';
}
