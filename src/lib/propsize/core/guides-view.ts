/**
 * Draws why something snapped: the two faces that now line up, or the gaps
 * that are now equal with their size written on them. Also draws the grab
 * points for corner-to-corner snapping.
 */
import * as THREE from 'three';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import type { Axis3, Guide, P3, SnapBox } from './snapping';
import { f } from './utils';

export type GuideLabel = { at: THREE.Vector3; text: string };

/** Chalk: pale enough to read on the dark ground and on any material. */
const CHALK = 0xffe9c7;
const POINT = 0xffd9a0;
const POINT_HOT = 0xffffff;

const OTHER: Record<Axis3, [Axis3, Axis3]> = { x: ['y', 'z'], y: ['x', 'z'], z: ['x', 'y'] };

function faceOutline(out: number[], b: SnapBox, axis: Axis3, at: number) {
	const [u, v] = OTHER[axis];
	const c = (uu: number, vv: number) => {
		const p = { x: 0, y: 0, z: 0 } as P3;
		p[axis] = at;
		p[u] = uu;
		p[v] = vv;
		return [p.x, p.y, p.z];
	};
	const a = c(b.min[u], b.min[v]), d = c(b.max[u], b.min[v]);
	const e = c(b.max[u], b.max[v]), g = c(b.min[u], b.max[v]);
	out.push(...a, ...d, ...d, ...e, ...e, ...g, ...g, ...a);
}

export class GuidesView {
	group = new THREE.Group();
	labels: GuideLabel[] = [];
	#mat = new LineMaterial({ color: CHALK, linewidth: 2, transparent: true, opacity: 0.95, depthTest: false });
	#lines: LineSegments2;
	#points: THREE.Points;
	#pointMat: THREE.PointsMaterial;
	#hot: THREE.Points;
	#hotMat: THREE.PointsMaterial;

	constructor() {
		this.#lines = new LineSegments2(new LineSegmentsGeometry(), this.#mat);
		this.#lines.renderOrder = 1000;
		this.#lines.frustumCulled = false;
		this.#lines.visible = false;
		const dot = dotTexture();
		const pm = (color: number, size: number) =>
			new THREE.PointsMaterial({ color, size, sizeAttenuation: false, map: dot, transparent: true, depthTest: false, alphaTest: 0.05, toneMapped: false });
		this.#pointMat = pm(POINT, 11);
		this.#hotMat = pm(POINT_HOT, 18);
		this.#points = new THREE.Points(new THREE.BufferGeometry(), this.#pointMat);
		this.#hot = new THREE.Points(new THREE.BufferGeometry(), this.#hotMat);
		for (const p of [this.#points, this.#hot]) {
			p.renderOrder = 1001;
			p.frustumCulled = false;
			p.visible = false;
		}
		this.group.add(this.#lines, this.#points, this.#hot);
	}

	show(guides: Guide[]) {
		const seg: number[] = [];
		this.labels = [];
		for (const g of guides) {
			if (g.kind === 'align') {
				faceOutline(seg, g.a, g.axis, g.at);
				if (g.b) {
					faceOutline(seg, g.b, g.axis, g.at);
					const p = centre(g.a), q = centre(g.b);
					p[g.axis] = q[g.axis] = g.at;
					seg.push(p.x, p.y, p.z, q.x, q.y, q.z);
				}
			} else {
				const text = f(g.size);
				for (const [s, e] of g.spans) {
					const p = { ...g.cross }, q = { ...g.cross };
					p[g.axis] = s;
					q[g.axis] = e;
					seg.push(p.x, p.y, p.z, q.x, q.y, q.z);
					// Little end stops, so it reads as a measured distance.
					const [u] = OTHER[g.axis];
					const cap = Math.min(0.12, Math.abs(e - s) * 0.3);
					for (const end of [p, q]) {
						const lo = { ...end }, hi = { ...end };
						lo[u] -= cap;
						hi[u] += cap;
						seg.push(lo.x, lo.y, lo.z, hi.x, hi.y, hi.z);
					}
					this.labels.push({ at: new THREE.Vector3((p.x + q.x) / 2, (p.y + q.y) / 2, (p.z + q.z) / 2), text });
				}
			}
		}
		this.#lines.visible = seg.length > 0;
		if (!seg.length) return;
		// A fresh geometry each time: the instanced buffer can't change length.
		this.#lines.geometry.dispose();
		this.#lines.geometry = new LineSegmentsGeometry().setPositions(seg);
	}

	/** A line between two snapped points. */
	showLink(a: THREE.Vector3, b: THREE.Vector3) {
		this.labels = [];
		this.#lines.visible = true;
		this.#lines.geometry.dispose();
		this.#lines.geometry = new LineSegmentsGeometry().setPositions([a.x, a.y, a.z, b.x, b.y, b.z]);
	}

	points(list: THREE.Vector3[], hot: THREE.Vector3[] = []) {
		this.#points.visible = list.length > 0;
		if (list.length) refill(this.#points, list);
		this.#hot.visible = hot.length > 0;
		if (hot.length) refill(this.#hot, hot);
	}

	clearLines() {
		this.labels = [];
		this.#lines.visible = false;
	}
	clear() {
		this.clearLines();
		this.points([]);
	}

	dispose() {
		this.#lines.geometry.dispose();
		this.#mat.dispose();
		this.#points.geometry.dispose();
		this.#hot.geometry.dispose();
		this.#pointMat.map?.dispose();
		this.#pointMat.dispose();
		this.#hotMat.dispose();
	}
}

/** setFromPoints keeps the old buffer and its old length, which leaves the
 *  extra dots from a longer list on screen. */
function refill(p: THREE.Points, list: THREE.Vector3[]) {
	p.geometry.dispose();
	p.geometry = new THREE.BufferGeometry().setFromPoints(list);
}

const centre = (b: SnapBox): P3 => ({
	x: (b.min.x + b.max.x) / 2,
	y: (b.min.y + b.max.y) / 2,
	z: (b.min.z + b.max.z) / 2
});

/** Round dot with a dark rim, so it shows against light and dark objects. */
function dotTexture() {
	const c = document.createElement('canvas');
	c.width = c.height = 64;
	const g = c.getContext('2d')!;
	g.beginPath();
	g.arc(32, 32, 27, 0, Math.PI * 2);
	g.fillStyle = 'rgba(20,18,16,0.9)';
	g.fill();
	g.beginPath();
	g.arc(32, 32, 19, 0, Math.PI * 2);
	g.fillStyle = '#fff';
	g.fill();
	return new THREE.CanvasTexture(c);
}
