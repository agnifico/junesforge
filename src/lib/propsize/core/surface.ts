/**
 * Reads the corners, edges and flat faces out of any mesh, the way you'd point
 * at them: a cube has 8 corners, 12 edges and 6 faces, however many triangles
 * it's really made of.
 *
 * Attach snaps to these, Lay flat rests on them, and the thin edge lines in the
 * view are drawn from them, so an edge you can see is an edge you can grab.
 */
import * as THREE from 'three';

type V3 = THREE.Vector3;

/** Triangles this close to parallel are one flat face. */
const FLAT = Math.cos(THREE.MathUtils.degToRad(1));
/** Bends gentler than this are a curve. Sharper is an edge, or a corner. */
const CREASE = Math.cos(THREE.MathUtils.degToRad(25));
/** Past this a mesh is read by its box, so a dense scan can't stall the view. */
const MAX_TRIS = 20000;

export type SurfaceEdge = {
	a: V3;
	b: V3;
	/** A point inside each face that meets here, which says where the solid is. */
	into: V3[];
	/** Which run of edges it belongs to. A rim is one run of many short edges. */
	run: number;
};
export type SurfaceFace = { normal: V3; middle: V3; tris: number[]; edges: number[] };
export type Surface = {
	points: V3[];
	corners: { at: V3; edges: number[] }[];
	edges: SurfaceEdge[];
	runs: number[][];
	/** The middle of each straight edge, and the four quarter points of a rim. */
	middles: { at: V3; edge: number }[];
	faces: SurfaceFace[];
	/** The faces worth marking. A rounded corner is dozens of slivers, and
	 *  pulling the cursor to each one would only get in the way. */
	main: number[];
	/** The furthest point each way on something with no main faces, like a ball. */
	poles: { at: V3; normal: V3 }[];
	/** Triangle number to face number. Null when read by its box. */
	triFace: Int32Array | null;
};

const cache = new WeakMap<THREE.BufferGeometry, Surface>();

export function surfaceOf(geo: THREE.BufferGeometry): Surface {
	let s = cache.get(geo);
	if (!s) cache.set(geo, (s = read(geo)));
	return s;
}

function read(geo: THREE.BufferGeometry): Surface {
	const pos = geo.getAttribute('position') as THREE.BufferAttribute | undefined;
	const index = geo.getIndex();
	const count = pos ? Math.floor((index ? index.count : pos.count) / 3) : 0;
	if (!pos || !count) return empty();
	if (!geo.boundingBox) geo.computeBoundingBox();
	const box = geo.boundingBox!;
	if (count > MAX_TRIS) {
		const size = box.getSize(new THREE.Vector3());
		const c = box.getCenter(new THREE.Vector3());
		const s = read(new THREE.BoxGeometry(size.x || 1e-4, size.y || 1e-4, size.z || 1e-4).translate(c.x, c.y, c.z));
		return { ...s, triFace: null };
	}

	// Files and three.js both repeat a point once per face that uses it.
	const grid = Math.max(1e-6, box.getSize(new THREE.Vector3()).length() * 1e-4);
	const points: V3[] = [];
	const byKey = new Map<string, number>();
	const weld = new Int32Array(pos.count);
	for (let i = 0; i < pos.count; i++) {
		const v = new THREE.Vector3().fromBufferAttribute(pos, i);
		const key = `${Math.round(v.x / grid)},${Math.round(v.y / grid)},${Math.round(v.z / grid)}`;
		let at = byKey.get(key);
		if (at === undefined) {
			byKey.set(key, (at = points.length));
			points.push(v);
		}
		weld[i] = at;
	}

	const tri = new Int32Array(count * 3);
	const normals: (V3 | null)[] = [];
	const areas = new Float64Array(count);
	const sides = new Map<number, number[]>();
	const total = points.length;
	const u = new THREE.Vector3(), w = new THREE.Vector3();
	for (let t = 0; t < count; t++) {
		const [a, b, c] = [0, 1, 2].map((k) => (tri[t * 3 + k] = weld[index ? index.getX(t * 3 + k) : t * 3 + k]));
		const n = u.subVectors(points[b], points[a]).clone().cross(w.subVectors(points[c], points[a]));
		const len = n.length();
		if (a === b || b === c || a === c || len < 1e-14) {
			normals.push(null);
			continue;
		}
		normals.push(n.divideScalar(len));
		areas[t] = len / 2;
		for (const [p, q] of [[a, b], [b, c], [c, a]]) {
			const key = p < q ? p * total + q : q * total + p;
			const list = sides.get(key);
			if (list) list.push(t);
			else sides.set(key, [t]);
		}
	}

	// Flat faces: triangles joined across a side that doesn't bend.
	const lead = Int32Array.from({ length: count }, (_, i) => i);
	const find = (i: number): number => {
		while (lead[i] !== i) i = lead[i] = lead[lead[i]];
		return i;
	};
	for (const ts of sides.values())
		if (ts.length === 2 && normals[ts[0]]!.dot(normals[ts[1]]!) > FLAT) lead[find(ts[0])] = find(ts[1]);
	const faces: SurfaceFace[] = [];
	const faceOf = new Map<number, number>();
	const triFace = new Int32Array(count).fill(-1);
	const weight: number[] = [];
	for (let t = 0; t < count; t++) {
		if (!normals[t]) continue;
		const root = find(t);
		let i = faceOf.get(root);
		if (i === undefined) {
			faceOf.set(root, (i = faces.length));
			faces.push({ normal: new THREE.Vector3(), middle: new THREE.Vector3(), tris: [], edges: [] });
			weight.push(0);
		}
		const f = faces[i];
		triFace[t] = i;
		f.tris.push(t);
		f.normal.addScaledVector(normals[t]!, areas[t]);
		for (let k = 0; k < 3; k++) f.middle.addScaledVector(points[tri[t * 3 + k]], areas[t] / 3);
		weight[i] += areas[t];
	}
	faces.forEach((f, i) => {
		f.normal.normalize();
		f.middle.divideScalar(weight[i]);
	});

	// Hard edges, then joined end to end into runs that stop at corners.
	type Seg = { p: number; q: number; tris: number[]; done: boolean };
	const segs: Seg[] = [];
	const at = new Map<number, Seg[]>();
	for (const [key, ts] of sides) {
		if (ts.length === 2 && (triFace[ts[0]] === triFace[ts[1]] || normals[ts[0]]!.dot(normals[ts[1]]!) > CREASE)) continue;
		const s = { p: Math.floor(key / total), q: key % total, tris: ts.slice(0, 2), done: false };
		segs.push(s);
		for (const v of [s.p, s.q]) at.set(v, [...(at.get(v) ?? []), s]);
	}
	const away = (s: Seg, from: number) => points[s.p === from ? s.q : s.p].clone().sub(points[from]).normalize();
	/** How much the line keeps going straight through this point: 1 is dead straight. */
	const through = (v: number) => {
		const [s, t, more] = at.get(v)!;
		return !t || more ? -1 : -away(s, v).dot(away(t, v));
	};
	const isCorner = new Map<number, boolean>();
	for (const v of at.keys()) isCorner.set(v, through(v) < CREASE);

	const edges: SurfaceEdge[] = [];
	const runs: number[][] = [];
	const middles: Surface['middles'] = [];
	const cornerEdges = new Map<number, number[]>();
	const trace = (first: Seg, from: number) => {
		const path = [from];
		const used: Seg[] = [];
		let s: Seg | undefined = first, v = from;
		while (s && !s.done) {
			s.done = true;
			used.push(s);
			v = s.p === v ? s.q : s.p;
			path.push(v);
			if (isCorner.get(v)) break;
			s = at.get(v)!.find((o) => !o.done);
		}
		return { path, used };
	};
	const addRun = ({ path, used }: ReturnType<typeof trace>) => {
		const run: number[] = [];
		const closed = path[0] === path[path.length - 1];
		let start = 0;
		for (let i = 1; i < path.length; i++) {
			// Carry on past points that sit on one straight line.
			if (i < path.length - 1 && !isCorner.get(path[i]) && through(path[i]) > FLAT) continue;
			const a = points[path[start]], b = points[path[i]];
			const into = used[start].tris.map((t) => {
				const other = [0, 1, 2].map((k) => tri[t * 3 + k]).find((x) => x !== used[start].p && x !== used[start].q)!;
				return points[other];
			});
			run.push(edges.length);
			for (const t of used[start].tris) faces[triFace[t]].edges.push(edges.length);
			edges.push({ a, b, into, run: runs.length });
			start = i;
		}
		for (const [v, e] of [[path[0], run[0]], [path[path.length - 1], run[run.length - 1]]] as const)
			if (isCorner.get(v)) cornerEdges.set(v, [...(cornerEdges.get(v) ?? []), e]);
		runs.push(run);

		if (run.length === 1) middles.push({ at: mid(edges[run[0]]), edge: run[0] });
		else if (!closed) {
			// Halfway along a curve.
			const lengths = run.map((e) => edges[e].a.distanceTo(edges[e].b));
			let left = lengths.reduce((p, q) => p + q, 0) / 2, i = 0;
			while (i < run.length - 1 && left > lengths[i]) left -= lengths[i++];
			const e = edges[run[i]];
			middles.push({ at: e.a.clone().lerp(e.b, left / lengths[i]), edge: run[i] });
		} else {
			const ends = run.map((e) => edges[e].a);
			for (const { at: p } of extremes(ends, grid)) {
				const e = run.reduce((m, k) => (mid(edges[k]).distanceToSquared(p) < mid(edges[m]).distanceToSquared(p) ? k : m), run[0]);
				if (!middles.some((m) => m.at.distanceTo(p) < grid)) middles.push({ at: p, edge: e });
			}
		}
	};
	for (const [v, list] of at) if (isCorner.get(v)) for (const s of list) if (!s.done) addRun(trace(s, v));
	for (const s of segs) if (!s.done) addRun(trace(s, s.p));

	const corners = [...cornerEdges].map(([v, e]) => ({ at: points[v], edges: [...new Set(e)] }));
	const all = weight.reduce((p, q) => p + q, 0);
	const main = faces.map((_, i) => i).filter((i) => faces.length <= 32 || weight[i] > all * 0.04);
	const poles = main.length
		? []
		: extremes(points, grid)
				.filter((p) => points.some((q) => q.distanceTo(p.at) < grid * 4))
				.map((p) => ({ at: p.at, normal: p.way }));
	return { points, corners, edges, runs, middles, faces, main, poles, triFace };
}

const empty = (): Surface => ({ points: [], corners: [], edges: [], runs: [], middles: [], faces: [], main: [], poles: [], triFace: null });
const mid = (e: { a: V3; b: V3 }) => e.a.clone().add(e.b).multiplyScalar(0.5);

/** The furthest point along each axis, both ways. Ties meet in the middle. */
function extremes(points: V3[], grid: number): { at: V3; way: V3 }[] {
	const out: { at: V3; way: V3 }[] = [];
	const box = new THREE.Box3().setFromPoints(points);
	for (const k of ['x', 'y', 'z'] as const) {
		if (box.max[k] - box.min[k] < grid * 4) continue;
		for (const s of [1, -1]) {
			const edge = s > 0 ? box.max[k] : box.min[k];
			const best = points.filter((p) => Math.abs(p[k] - edge) < grid * 2);
			const at = best.reduce((m, p) => m.add(p), new THREE.Vector3()).divideScalar(best.length);
			const way = new THREE.Vector3();
			way[k] = s;
			out.push({ at, way });
		}
	}
	return out;
}
