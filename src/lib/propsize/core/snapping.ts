/**
 * Smart snapping: the lining-up and even-spacing help people know from Figma
 * and Canva, worked out for boxes in 3D.
 *
 * Each axis is solved on its own. For the thing being moved there are three
 * places worth lining up (near side, middle, far side), the same three on
 * every other object, and the gaps between neighbours. Whichever is nearest
 * within reach wins, and the result says which it was so the viewport can
 * draw the reason instead of the object just jumping.
 *
 * Pure functions over plain boxes. No three.js, no document.
 */

export type Axis3 = 'x' | 'y' | 'z';
export type P3 = { x: number; y: number; z: number };
export type SnapBox = { min: P3; max: P3; name?: string };

export type Guide =
	/** Two faces (or middles) now sit on one plane, `at` along `axis`. */
	| { kind: 'align'; axis: Axis3; at: number; a: SnapBox; b: SnapBox | null }
	/** Equal gaps along `axis`. Each span is one gap; `cross` is where to draw it. */
	| { kind: 'gap'; axis: Axis3; size: number; spans: [number, number][]; cross: P3 };

export type SnapResult = { delta: number; guides: Guide[] };

const AXES: Axis3[] = ['x', 'y', 'z'];
const others = (a: Axis3) => AXES.filter((k) => k !== a) as [Axis3, Axis3];
const mid = (b: SnapBox, a: Axis3) => (b.min[a] + b.max[a]) / 2;
const EPS = 1e-4;

export function shiftBox(b: SnapBox, d: Partial<P3>): SnapBox {
	const s = { x: d.x ?? 0, y: d.y ?? 0, z: d.z ?? 0 };
	return {
		min: { x: b.min.x + s.x, y: b.min.y + s.y, z: b.min.z + s.z },
		max: { x: b.max.x + s.x, y: b.max.y + s.y, z: b.max.z + s.z },
		name: b.name
	};
}

/** Gap between two boxes measured off `axis`: 0 when they overlap there. */
function sideDistance(a: SnapBox, b: SnapBox, axis: Axis3) {
	let sum = 0;
	for (const k of others(axis)) {
		const d = Math.max(0, a.min[k] - b.max[k], b.min[k] - a.max[k]);
		sum += d * d;
	}
	return Math.sqrt(sum);
}

const inRow = (a: SnapBox, b: SnapBox, axis: Axis3) =>
	others(axis).every((k) => a.min[k] < b.max[k] + EPS && b.min[k] < a.max[k] + EPS);

type Candidate = { delta: number; score: number; guide: Guide };

/**
 * Best place for `box` to settle along `axis`, within `reach`.
 * `side` limits which part of the box may line up: resizing one face must
 * only look at that face.
 */
export function snapAxis(
	box: SnapBox,
	targets: SnapBox[],
	axis: Axis3,
	reach: number,
	opts: { side?: 'min' | 'max'; ground?: boolean; origin?: boolean; gaps?: boolean } = {}
): SnapResult | null {
	let best: Candidate | null = null;
	const size = box.max[axis] - box.min[axis];
	const span = Math.max(size, reach * 4, 0.5);
	const offer = (delta: number, penalty: number, guide: Guide) => {
		if (Math.abs(delta) > reach) return;
		const score = Math.abs(delta) + penalty * reach;
		if (!best || score < best.score - 1e-6) best = { delta, score, guide };
	};
	const edges = opts.side ? [opts.side] : (['min', 'max'] as const);

	for (const t of targets) {
		// Things far off to the side can still line up, but something close by
		// should win a near-tie.
		const far = Math.min(1, sideDistance(box, t, axis) / (span * 6)) * 0.35;
		for (const e of edges) {
			for (const te of ['min', 'max'] as const) {
				offer(t[te][axis] - box[e][axis], far, { kind: 'align', axis, at: t[te][axis], a: box, b: t });
			}
			if (opts.side) offer(mid(t, axis) - box[e][axis], far + 0.2, { kind: 'align', axis, at: mid(t, axis), a: box, b: t });
		}
		if (!opts.side)
			offer(mid(t, axis) - mid(box, axis), far, { kind: 'align', axis, at: mid(t, axis), a: box, b: t });
	}
	if (opts.ground && opts.side !== 'max') offer(-box.min[axis], 0, { kind: 'align', axis, at: 0, a: box, b: null });
	if (opts.origin && !opts.side) offer(-mid(box, axis), 0.25, { kind: 'align', axis, at: 0, a: box, b: null });

	if (!opts.side && opts.gaps !== false) {
		const row = targets.filter((t) => inRow(box, t, axis)).sort((a, b) => mid(a, axis) - mid(b, axis));
		const cross = { x: mid(box, 'x'), y: mid(box, 'y'), z: mid(box, 'z') };
		for (let i = 0; i < row.length - 1; i++) {
			const l = row[i], r = row[i + 1];
			const gap = r.min[axis] - l.max[axis];
			// Between two neighbours, with the same room on both sides.
			const room = (gap - size) / 2;
			if (room > EPS) {
				const at = l.max[axis] + room;
				offer(at - box.min[axis], 0.1, {
					kind: 'gap', axis, size: room, cross,
					spans: [[l.max[axis], at], [at + size, r.min[axis]]]
				});
			}
			if (gap <= EPS) continue;
			// Next in the row, repeating the gap the last two have.
			offer(r.max[axis] + gap - box.min[axis], 0.1, {
				kind: 'gap', axis, size: gap, cross,
				spans: [[l.max[axis], r.min[axis]], [r.max[axis], r.max[axis] + gap]]
			});
			offer(l.min[axis] - gap - box.max[axis], 0.1, {
				kind: 'gap', axis, size: gap, cross,
				spans: [[l.min[axis] - gap, l.min[axis]], [l.max[axis], r.min[axis]]]
			});
		}
	}
	const hit = best as Candidate | null;
	return hit ? { delta: hit.delta, guides: [hit.guide] } : null;
}

/** Snap a moving box on several axes at once. */
export function snapMove(
	box: SnapBox,
	targets: SnapBox[],
	axes: Axis3[],
	reach: number
): { delta: P3; hit: Set<Axis3>; guides: Guide[] } {
	const delta = { x: 0, y: 0, z: 0 };
	const hit = new Set<Axis3>();
	const guides: Guide[] = [];
	for (const axis of axes) {
		const r = snapAxis(shiftBox(box, delta), targets, axis, reach, { ground: axis === 'y', origin: axis !== 'y' });
		if (!r) continue;
		delta[axis] = r.delta;
		hit.add(axis);
		guides.push(...r.guides);
	}
	// Guides were noted as each axis settled; restate them for where the box
	// actually ended up so the lines meet it.
	const final = shiftBox(box, delta);
	for (const g of guides) {
		if (g.kind === 'align') g.a = final;
		else g.cross = { x: mid(final, 'x'), y: mid(final, 'y'), z: mid(final, 'z') };
	}
	return { delta, hit, guides };
}
