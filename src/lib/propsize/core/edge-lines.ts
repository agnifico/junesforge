/**
 * Thin lines along every hard edge, so you can read the shape of something
 * pale, or two things of one colour, without relying on the light. Part of the
 * editor's view only: they never reach an export.
 */
import * as THREE from 'three';
import { surfaceOf } from './surface';

/** Drawn a hair in front of the surface, or half of each line sinks into it. */
function lineMaterial(color: number, opacity: number) {
	const mat = new THREE.LineBasicMaterial({ color, transparent: true, opacity, depthWrite: false, toneMapped: false });
	mat.onBeforeCompile = (s) => {
		s.vertexShader = s.vertexShader.replace(
			'#include <project_vertex>',
			'#include <project_vertex>\n\tmvPosition.xyz *= 0.9985;\n\tgl_Position = projectionMatrix * mvPosition;'
		);
	};
	return mat;
}

const lines = new WeakMap<THREE.BufferGeometry, THREE.BufferGeometry>();
function linesOf(geo: THREE.BufferGeometry): THREE.BufferGeometry {
	let out = lines.get(geo);
	if (!out) {
		const s = surfaceOf(geo);
		out = new THREE.BufferGeometry();
		// A mesh too dense to read has no edges worth drawing.
		if (s.triFace) out.setFromPoints(s.edges.flatMap((e) => [e.a, e.b]));
		lines.set(geo, out);
		const made = out;
		const drop = () => {
			made.dispose();
			geo.removeEventListener('dispose', drop);
		};
		geo.addEventListener('dispose', drop);
	}
	return out;
}

export class EdgeLines {
	group = new THREE.Group();
	#dark = lineMaterial(0x0b0c0d, 0.5);
	#light = lineMaterial(0xffffff, 0.2);
	#made = new Map<THREE.Mesh, { line: THREE.LineSegments; frame: number }>();
	#frame = 0;

	update(root: THREE.Object3D, on: boolean) {
		this.group.visible = on;
		if (!on) return;
		this.#frame++;
		root.traverseVisible((o) => {
			const mesh = o as THREE.Mesh;
			if (!mesh.isMesh || o.userData.isEditOverlay) return;
			const mat = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as THREE.MeshStandardMaterial;
			if (!mat || mat.wireframe) return;
			let it = this.#made.get(mesh);
			if (!it) {
				const line = new THREE.LineSegments(linesOf(mesh.geometry), this.#dark);
				line.matrixAutoUpdate = false;
				line.renderOrder = 1;
				this.group.add(line);
				this.#made.set(mesh, (it = { line, frame: 0 }));
			}
			it.frame = this.#frame;
			const { line } = it;
			line.geometry = linesOf(mesh.geometry);
			line.visible = (line.geometry.getAttribute('position')?.count ?? 0) > 0;
			const c = mat.color;
			line.material = !c || 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b > 0.07 ? this.#dark : this.#light;
			line.matrix.copy(mesh.matrixWorld);
			line.matrixWorldNeedsUpdate = true;
		});
		for (const [mesh, it] of this.#made) {
			if (it.frame === this.#frame) continue;
			this.group.remove(it.line);
			this.#made.delete(mesh);
		}
	}

	dispose() {
		this.group.clear();
		this.#made.clear();
		this.#dark.dispose();
		this.#light.dispose();
	}
}
