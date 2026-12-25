/**
 * Draws why something snapped: the two faces that now line up, or the gaps
 * that are now equal with their size written on them. Also draws what Attach
 * can hold: marks for corners, edges and faces, and whichever is lit up.
 */
import * as THREE from 'three';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import type { AttachKind, Grip, Mark } from './attach';
import type { Axis3, Guide, P3, SnapBox } from './snapping';
import { f } from './utils';

export type GuideLabel = { at: THREE.Vector3; text: string };

/** Chalk: pale enough to read on the dark ground and on any material. */
const CHALK = 0xffe9c7;

/** Each kind has its own shape as well as its own colour, so telling them
 *  apart never rests on colour alone. The switches in the tool bar match. */
export const MARK_COLOR: Record<AttachKind, string> = { corner: '#ffb340', edge: '#54c8ff', face: '#f08cff' };
const SHAPE: Record<AttachKind, number> = { corner: 0, edge: 1, face: 2 };
const rgb = Object.fromEntries(
	Object.entries(MARK_COLOR).map(([k, hex]) => [k, [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)])
) as Record<AttachKind, number[]>;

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
	#marks = new THREE.Points(new THREE.BufferGeometry(), markMaterial());
	#trace: LineSegments2;
	#traceMat = new LineMaterial({ linewidth: 3.5, vertexColors: true, transparent: true, depthTest: false, toneMapped: false });
	#fill = new THREE.Mesh(
		new THREE.BufferGeometry(),
		new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.42, depthTest: false, depthWrite: false, side: THREE.DoubleSide, toneMapped: false, fog: false })
	);

	constructor() {
		this.#lines = new LineSegments2(new LineSegmentsGeometry(), this.#mat);
		this.#trace = new LineSegments2(new LineSegmentsGeometry(), this.#traceMat);
		[this.#fill, this.#lines, this.#trace, this.#marks].forEach((o, i) => {
			o.renderOrder = 1000 + i;
			o.frustumCulled = false;
			o.visible = false;
			this.group.add(o);
		});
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

	/**
	 * Marks to show, and which of them are lit. With `behind` off, marks on the
	 * far side of things stay hidden, which the graphics card works out by
	 * itself; `lift` brings each mark forward just enough to clear the surface
	 * it sits on.
	 */
	marks(list: Mark[], hot: Mark[], behind: boolean, ratio: number, lift: number) {
		const all = [...list.map((m) => ({ ...m, hot: 0 })), ...hot.map((m) => ({ ...m, hot: 1 }))];
		this.#marks.visible = all.length > 0;
		if (!all.length) return;
		const mat = this.#marks.material as THREE.ShaderMaterial;
		mat.depthTest = !behind;
		mat.uniforms.ratio.value = ratio;
		mat.uniforms.lift.value = behind ? 0 : lift;
		// A fresh geometry each time: a shorter list in the old buffer would
		// leave the rest of the longer one on screen.
		this.#marks.geometry.dispose();
		const geo = new THREE.BufferGeometry().setFromPoints(all.map((m) => m.at));
		geo.setAttribute('look', new THREE.Float32BufferAttribute(all.flatMap((m) => [SHAPE[m.kind], m.hot]), 2));
		geo.setAttribute('tint', new THREE.Float32BufferAttribute(all.flatMap((m) => rgb[m.kind]), 3));
		this.#marks.geometry = geo;
	}

	/** Light up the edges and faces these belong to. */
	light(grips: Grip[]) {
		const seg: number[] = [], segColor: number[] = [], tri: number[] = [], triColor: number[] = [];
		for (const g of grips) {
			const c = linear(MARK_COLOR[g.kind]);
			for (const v of g.lines) seg.push(v.x, v.y, v.z), segColor.push(...c);
			for (const v of g.fill) tri.push(v.x, v.y, v.z), triColor.push(...c);
		}
		this.#trace.visible = seg.length > 0;
		if (seg.length) {
			this.#trace.geometry.dispose();
			this.#trace.geometry = new LineSegmentsGeometry().setPositions(seg).setColors(segColor);
		}
		this.#fill.visible = tri.length > 0;
		if (tri.length) {
			this.#fill.geometry.dispose();
			this.#fill.geometry = new THREE.BufferGeometry()
				.setAttribute('position', new THREE.Float32BufferAttribute(tri, 3))
				.setAttribute('color', new THREE.Float32BufferAttribute(triColor, 3));
		}
	}

	clearLines() {
		this.labels = [];
		this.#lines.visible = false;
	}
	clear() {
		this.clearLines();
		this.light([]);
		this.marks([], [], true, 1, 0);
	}

	dispose() {
		for (const o of [this.#lines, this.#trace, this.#fill, this.#marks]) {
			o.geometry.dispose();
			(o.material as THREE.Material).dispose();
		}
	}
}

const linear = (hex: string) => new THREE.Color(hex).toArray();

const centre = (b: SnapBox): P3 => ({
	x: (b.min.x + b.max.x) / 2,
	y: (b.min.y + b.max.y) / 2,
	z: (b.min.z + b.max.z) / 2
});

/** Square, triangle or circle, with a dark rim so it shows on pale objects. */
function markMaterial() {
	return new THREE.ShaderMaterial({
		transparent: true,
		depthWrite: false,
		uniforms: { ratio: { value: 1 }, lift: { value: 0 } },
		vertexShader: `
			attribute vec2 look;
			attribute vec3 tint;
			uniform float ratio;
			uniform float lift;
			varying vec2 vLook;
			varying vec3 vTint;
			void main() {
				vLook = look;
				vTint = tint;
				vec4 p = modelViewMatrix * vec4(position, 1.0);
				p.xyz *= 1.0 - lift;
				gl_Position = projectionMatrix * p;
				gl_PointSize = (look.y > 0.5 ? 22.0 : 12.5) * ratio;
			}`,
		fragmentShader: `
			varying vec2 vLook;
			varying vec3 vTint;
			float shape(vec2 p) {
				if (vLook.x < 0.5) return max(abs(p.x), abs(p.y)) - 0.5;
				if (vLook.x < 1.5) return max(abs(p.x) * 0.866 - p.y * 0.5, p.y) - 0.4;
				return length(p) - 0.58;
			}
			void main() {
				vec2 p = gl_PointCoord * 2.0 - 1.0;
				if (vLook.x > 0.5 && vLook.x < 1.5) p.y -= 0.2;
				float d = shape(p), soft = fwidth(d);
				float body = 1.0 - smoothstep(-soft, soft, d);
				float rim = 1.0 - smoothstep(-soft, soft, d - 0.26);
				if (rim < 0.02) discard;
				vec3 dark = vec3(0.07, 0.07, 0.075);
				vec3 fill = vLook.y > 0.5 ? mix(vTint, vec3(1.0), 0.35) : vTint;
				gl_FragColor = vec4(mix(dark, fill, body), rim * 0.96);
			}`
	});
}
