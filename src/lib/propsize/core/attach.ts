/**
 * Attach: take hold of a corner, an edge or a face, and put it on another
 * object's corner, edge or face.
 *
 * One rule for turning. If either side is a corner the object only moves. If
 * both are edges or faces it also turns, by the least that makes them fit.
 *
 * This file is the geometry: what's under the cursor, and how far to turn.
 * The scene engine does the dragging.
 */
import * as THREE from 'three';
import { surfaceOf, type Surface } from './surface';

type V3 = THREE.Vector3;

export type AttachKind = 'corner' | 'edge' | 'face';
export type AttachKinds = Record<AttachKind, boolean>;
export type Mark = { kind: AttachKind; at: V3 };

/** Something you can hold, or land on, in world space. */
export type Grip = {
	kind: AttachKind;
	at: V3;
	/** At the exact middle of its edge or face. */
	middle: boolean;
	/** Edge: the way it runs. */
	dir: V3 | null;
	/** Edge: from the edge into each face that meets there. */
	into: V3[];
	/** Face: which way it faces. */
	normal: V3 | null;
	/** Outlines to light up, as pairs of points. */
	lines: V3[];
	/** Triangles to light up. */
	fill: V3[];
	/** The mesh it's on. Null for the floor. */
	mesh: THREE.Mesh | null;
};

// ---- a surface, placed in the world ------------------------------------------------

type Placed = {
	geo: THREE.BufferGeometry;
	matrix: THREE.Matrix4;
	s: Surface;
	sphere: THREE.Sphere;
	corners: V3[];
	edges: { a: V3; b: V3 }[];
	middles: V3[];
	faces: V3[];
	poles: V3[];
	marks: Mark[];
};
const placed = new WeakMap<THREE.Mesh, Placed>();

/** Everything on `mesh` in world space. The same object comes back until the
 *  mesh moves or changes shape. */
export function placedOf(mesh: THREE.Mesh): Placed {
	const was = placed.get(mesh);
	if (was && was.geo === mesh.geometry && was.matrix.equals(mesh.matrixWorld)) return was;
	const m = mesh.matrixWorld.clone();
	const s = surfaceOf(mesh.geometry);
	const go = (v: V3) => v.clone().applyMatrix4(m);
	const corners = s.corners.map((c) => go(c.at));
	const middles = s.middles.map((c) => go(c.at));
	const poles = s.poles.map((c) => go(c.at));
	const faces = s.faces.map((c) => go(c.middle));
	const marks: Mark[] = [
		...corners.map((at) => ({ kind: 'corner' as const, at })),
		...middles.map((at) => ({ kind: 'edge' as const, at })),
		...[...s.main.map((i) => faces[i]), ...poles].map((at) => ({ kind: 'face' as const, at }))
	];
	if (!mesh.geometry.boundingSphere) mesh.geometry.computeBoundingSphere();
	const out: Placed = {
		geo: mesh.geometry, matrix: m, s, corners, middles, poles, faces, marks,
		edges: s.edges.map((e) => ({ a: go(e.a), b: go(e.b) })),
		sphere: mesh.geometry.boundingSphere!.clone().applyMatrix4(m)
	};
	placed.set(mesh, out);
	return out;
}

const worldNormal = (n: V3, m: THREE.Matrix4) => n.clone().applyNormalMatrix(new THREE.Matrix3().getNormalMatrix(m)).normalize();

function cornerGrip(mesh: THREE.Mesh, i: number): Grip {
	const p = placedOf(mesh);
	return {
		kind: 'corner', at: p.corners[i].clone(), middle: false, dir: null, into: [], normal: null, fill: [], mesh,
		lines: p.s.corners[i].edges.flatMap((e) => [p.edges[e].a, p.edges[e].b])
	};
}
function edgeGrip(mesh: THREE.Mesh, i: number, at: V3, middle: boolean): Grip {
	const p = placedOf(mesh);
	const { a, b } = p.edges[i];
	const dir = b.clone().sub(a).normalize();
	const into = p.s.edges[i].into.map((v) => {
		const d = v.clone().applyMatrix4(p.matrix).sub(a);
		return d.addScaledVector(dir, -d.dot(dir)).normalize();
	});
	return {
		kind: 'edge', at: at.clone(), middle, dir, into, normal: null, fill: [], mesh,
		lines: p.s.runs[p.s.edges[i].run].flatMap((e) => [p.edges[e].a, p.edges[e].b])
	};
}
function faceGrip(mesh: THREE.Mesh, face: number, tri: number, at: V3, middle: boolean, normal?: V3): Grip {
	const p = placedOf(mesh);
	const f = p.s.faces[face];
	const pos = mesh.geometry.getAttribute('position'), index = mesh.geometry.getIndex();
	const corner = (t: number, k: number) =>
		new THREE.Vector3().fromBufferAttribute(pos, index ? index.getX(t * 3 + k) : t * 3 + k).applyMatrix4(p.matrix);
	const tris = p.s.triFace && f ? f.tris : tri >= 0 ? [tri] : [];
	return {
		kind: 'face', at: at.clone(), middle, dir: null, into: [], mesh,
		normal: normal ?? worldNormal(f.normal, p.matrix),
		fill: tris.flatMap((t) => [corner(t, 0), corner(t, 1), corner(t, 2)]),
		lines: p.s.triFace && f ? f.edges.flatMap((e) => [p.edges[e].a, p.edges[e].b]) : []
	};
}

// ---- what's under the cursor ----------------------------------------------------------

export type View = { camera: THREE.PerspectiveCamera; width: number; height: number; x: number; y: number };

const ray = new THREE.Raycaster();
const seen = new THREE.Raycaster();
const aim = (v: View) => ray.setFromCamera(new THREE.Vector2((v.x / v.width) * 2 - 1, 1 - (v.y / v.height) * 2), v.camera);

function screen(p: V3, v: View) {
	const s = p.clone().project(v.camera);
	return { x: ((s.x + 1) / 2) * v.width, y: ((1 - s.y) / 2) * v.height, behind: s.z > 1 };
}

/** Whether `p` can be seen past everything in `solid`. */
export function inSight(p: V3, solid: THREE.Mesh[], camera: THREE.Camera): boolean {
	const to = p.clone().sub(camera.position);
	const far = to.length();
	seen.set(camera.position, to.divideScalar(far));
	seen.far = far * 0.998;
	return !seen.intersectObjects(solid, false).length;
}

const POINT_REACH = 13;
const EDGE_REACH = 8;

/**
 * The best thing to hold under the cursor. A corner or a middle beats an edge,
 * and an edge beats a face, so you can always reach the smaller thing by
 * pointing right at it.
 */
export function pickGrip(view: View, own: THREE.Mesh[], solid: THREE.Mesh[], kinds: AttachKinds, floor: number | null): Grip | null {
	aim(view);
	ray.far = Infinity;
	const perPx = (2 * Math.tan(THREE.MathUtils.degToRad(view.camera.fov) / 2)) / view.height;
	const close = own.filter((m) => {
		const { center, radius } = placedOf(m).sphere;
		const slack = radius + view.camera.position.distanceTo(center) * perPx * (POINT_REACH + 2);
		return ray.ray.distanceSqToPoint(center) < slack * slack;
	});

	type Hit = { score: number; at: V3; grip: () => Grip };
	const first = (list: Hit[]) => {
		list.sort((a, b) => a.score - b.score);
		for (const h of list.slice(0, 12)) if (inSight(h.at, solid, view.camera)) return h.grip();
		return null;
	};
	const reach = (p: V3, px: number) => {
		const s = screen(p, view);
		if (s.behind) return null;
		const d = Math.hypot(s.x - view.x, s.y - view.y);
		// Of two on top of each other on screen, the nearer one.
		return d > px ? null : d + view.camera.position.distanceTo(p) * 0.2;
	};

	const points: Hit[] = [];
	for (const mesh of close) {
		const p = placedOf(mesh);
		const offer = (list: V3[], grip: (i: number) => Grip) =>
			list.forEach((at, i) => {
				const score = reach(at, POINT_REACH);
				if (score !== null) points.push({ score, at, grip: () => grip(i) });
			});
		if (kinds.corner) offer(p.corners, (i) => cornerGrip(mesh, i));
		if (kinds.edge) offer(p.middles, (i) => edgeGrip(mesh, p.s.middles[i].edge, p.middles[i], true));
		if (kinds.face) {
			offer(p.s.main.map((i) => p.faces[i]), (i) => faceGrip(mesh, p.s.main[i], -1, p.faces[p.s.main[i]], true));
			offer(p.poles, (i) => faceGrip(mesh, -1, -1, p.poles[i], true, worldNormal(p.s.poles[i].normal, p.matrix)));
		}
	}
	const point = first(points);
	if (point) return point;

	if (kinds.edge) {
		const lines: Hit[] = [];
		for (const mesh of close)
			placedOf(mesh).edges.forEach(({ a, b }, i) => {
				const at = new THREE.Vector3();
				ray.ray.distanceSqToSegment(a, b, undefined, at);
				const score = reach(at, EDGE_REACH);
				if (score !== null) lines.push({ score, at, grip: () => edgeGrip(mesh, i, at, false) });
			});
		const line = first(lines);
		if (line) return line;
	}

	const hit = ray.intersectObjects(solid, false)[0];
	if (hit) {
		const mesh = hit.object as THREE.Mesh;
		if (!kinds.face || !own.includes(mesh)) return null;
		const p = placedOf(mesh);
		const face = p.s.triFace ? p.s.triFace[hit.faceIndex!] : -1;
		return faceGrip(mesh, face, hit.faceIndex!, hit.point, false, face < 0 ? worldNormal(hit.face!.normal, p.matrix) : undefined);
	}
	if (floor !== null && kinds.face && view.camera.position.y > 0) {
		const at = ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), new THREE.Vector3());
		if (at && Math.abs(at.x) <= floor && Math.abs(at.z) <= floor)
			return { kind: 'face', at, middle: false, dir: null, into: [], normal: new THREE.Vector3(0, 1, 0), lines: [], fill: [], mesh: null };
	}
	return null;
}

/** The marks near the cursor that can be seen, nearest first. */
export function marksNear(view: View, own: THREE.Mesh[], kinds: AttachKinds, px: number, solid: THREE.Mesh[] | null, most: number): Mark[] {
	const out: { d: number; m: Mark }[] = [];
	for (const mesh of own)
		for (const m of placedOf(mesh).marks) {
			if (!kinds[m.kind]) continue;
			const s = screen(m.at, view);
			const d = Math.hypot(s.x - view.x, s.y - view.y);
			if (!s.behind && d < px) out.push({ d, m });
		}
	out.sort((a, b) => a.d - b.d);
	const near = out.slice(0, most).map((o) => o.m);
	return solid ? near.filter((m) => inSight(m.at, solid, view.camera)) : near;
}

// ---- fitting ------------------------------------------------------------------------

/** The smallest turn that points `a` along `b`. */
export function leastTurn(a: V3, b: V3): THREE.Quaternion {
	if (a.dot(b) > -0.999999) return new THREE.Quaternion().setFromUnitVectors(a, b);
	// Exactly opposite, so every half turn is as short. Go over the top,
	// unless that's the way it already points.
	const up = Math.abs(a.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
	return new THREE.Quaternion().setFromAxisAngle(up.addScaledVector(a, -up.dot(a)).normalize(), Math.PI);
}

/**
 * How far to roll around `dir` so everything in `into` ends up on or above the
 * surface facing `normal`. Zero if it's already clear of it.
 */
function rollClear(into: V3[], dir: V3, normal: V3): number {
	const side = normal.clone().cross(dir);
	const angles = into.map((t) => Math.atan2(t.dot(normal), t.dot(side)));
	const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
	const clear = (roll: number) =>
		angles.every((a) => {
			const now = wrap(a + roll);
			return now > -1e-4 || now < -Math.PI + 1e-4;
		});
	const tries = [0, ...angles.flatMap((a) => [wrap(-a), wrap(Math.PI - a)])].sort((a, b) => Math.abs(a) - Math.abs(b));
	return tries.find(clear) ?? 0;
}

const SQUARE_UP = THREE.MathUtils.degToRad(12);

/** The turn that fits `a` onto `b`. With `square`, faces that land nearly in
 *  line with each other's edges finish the job. */
export function turnToFit(a: Grip, b: Grip, square: boolean): THREE.Quaternion {
	const still = new THREE.Quaternion();
	if (a.kind === 'corner' || b.kind === 'corner') return still;

	if (a.dir && b.dir) return leastTurn(a.dir, a.dir.dot(b.dir) < 0 ? b.dir.clone().negate() : b.dir);

	if (a.dir && b.normal) {
		const flat = a.dir.clone().addScaledVector(b.normal, -a.dir.dot(b.normal));
		if (flat.lengthSq() < 1e-8) flat.crossVectors(b.normal, Math.abs(b.normal.x) < 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 0, 1));
		flat.normalize();
		const down = leastTurn(a.dir, flat);
		const roll = rollClear(a.into.map((v) => v.clone().applyQuaternion(down)), flat, b.normal);
		return new THREE.Quaternion().setFromAxisAngle(flat, roll).multiply(down);
	}
	if (a.normal && b.dir) {
		const out = a.normal.clone().addScaledVector(b.dir, -a.normal.dot(b.dir));
		if (out.lengthSq() < 1e-8) out.copy(b.into[0] ?? new THREE.Vector3(0, -1, 0));
		out.normalize();
		const along = leastTurn(a.normal, out);
		const roll = -rollClear(b.into, b.dir, out);
		return new THREE.Quaternion().setFromAxisAngle(b.dir, roll).multiply(along);
	}

	const turn = leastTurn(a.normal!, b.normal!.clone().negate());
	if (!square) return turn;
	const sides = (g: Grip) => {
		const out: V3[] = [];
		for (let i = 0; i < g.lines.length; i += 2) out.push(g.lines[i + 1].clone().sub(g.lines[i]));
		return out.length > 12 ? [] : out;
	};
	// The floor lines up with its own grid.
	const theirs = b.mesh ? sides(b) : [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 0, 1)];
	let best = Infinity;
	for (const s of sides(a)) {
		s.applyQuaternion(turn);
		for (const t of theirs) {
			const off = Math.atan2(s.clone().cross(t).dot(b.normal!), s.dot(t));
			const small = off - Math.round(off / Math.PI) * Math.PI;
			if (Math.abs(small) < Math.abs(best)) best = small;
		}
	}
	if (Math.abs(best) > SQUARE_UP) return turn;
	return new THREE.Quaternion().setFromAxisAngle(b.normal!, best).multiply(turn);
}

/** `g` after turning about its own point and moving to `to`. */
export function movedGrip(g: Grip, turn: THREE.Quaternion, to: V3): Grip {
	const go = (v: V3) => v.clone().sub(g.at).applyQuaternion(turn).add(to);
	return { ...g, at: to.clone(), lines: g.lines.map(go), fill: g.fill.map(go) };
}

// ---- lying flat ------------------------------------------------------------------------

/**
 * The smallest turn that leaves these meshes resting on a flat side. Null when
 * there's nothing flat to rest on, like a ball.
 */
export function restingTurn(meshes: THREE.Mesh[], down: V3): THREE.Quaternion | null {
	const points: V3[] = [];
	const sides: V3[] = [], on: V3[] = [];
	for (const mesh of meshes) {
		const p = placedOf(mesh);
		for (const v of p.s.points) points.push(v.clone().applyMatrix4(p.matrix));
		p.s.faces.forEach((f, i) => {
			sides.push(worldNormal(f.normal, p.matrix));
			on.push(p.faces[i]);
		});
	}
	if (!points.length) return null;
	const size = new THREE.Box3().setFromPoints(points).getSize(new THREE.Vector3()).length();
	const slack = size * 1e-3;
	const order = sides.map((_, i) => i).sort((a, b) => sides[b].dot(down) - sides[a].dot(down));
	for (const i of order) {
		const n = sides[i], level = on[i].dot(n);
		// It can only rest on a side if nothing sticks out past it.
		if (points.some((p) => p.dot(n) > level + slack)) continue;
		const u = new THREE.Vector3().crossVectors(n, Math.abs(n.x) < 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0)).normalize();
		const v = new THREE.Vector3().crossVectors(n, u);
		const foot = new THREE.Box2();
		for (const p of points) if (p.dot(n) > level - slack) foot.expandByPoint(new THREE.Vector2(p.dot(u), p.dot(v)));
		const { x, y } = foot.getSize(new THREE.Vector2());
		if (x * y < size * size * 0.015) continue;
		return leastTurn(n, down);
	}
	return null;
}
