/**
 * See-through stand-ins for the copies Repeat is about to make. They borrow the
 * real shapes, so two hundred of them cost one extra draw per piece.
 */
import * as THREE from 'three';
import { reflectByMetal } from './three-utils';

/** Past this many triangles in all, each piece is shown as its box. */
const MAX_TRIS = 2_000_000;

export class RepeatGhosts {
	group = new THREE.Group();
	#paint = new Map<string, THREE.MeshStandardMaterial>();
	#box = new THREE.BoxGeometry(1, 1, 1);

	/** Each item is a set of meshes, and the moves that give each copy. */
	show(items: { meshes: THREE.Mesh[]; places: THREE.Matrix4[] }[]) {
		this.#empty();
		let tris = 0;
		for (const { meshes, places } of items)
			for (const m of meshes)
				tris += ((m.geometry.index?.count ?? m.geometry.getAttribute('position')?.count ?? 0) / 3) * places.length;
		const plain = tris > MAX_TRIS;
		for (const { meshes, places } of items)
			for (const mesh of meshes) {
				if (!places.length) continue;
				const base = mesh.matrixWorld.clone();
				if (plain) {
					if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
					const b = mesh.geometry.boundingBox!;
					base.multiply(new THREE.Matrix4().compose(b.getCenter(new THREE.Vector3()), new THREE.Quaternion(), b.getSize(new THREE.Vector3())));
				}
				const ghost = new THREE.InstancedMesh(plain ? this.#box : mesh.geometry, this.#paintFor(mesh), places.length);
				places.forEach((p, i) => ghost.setMatrixAt(i, new THREE.Matrix4().multiplyMatrices(p, base)));
				ghost.frustumCulled = false;
				ghost.renderOrder = 2;
				ghost.onBeforeRender = reflectByMetal;
				this.group.add(ghost);
			}
	}

	#paintFor(mesh: THREE.Mesh) {
		const src = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as THREE.MeshStandardMaterial;
		const color = src?.color?.getHexString() ?? 'cccccc';
		const key = `${color}${src?.flatShading ? 'f' : ''}`;
		let mat = this.#paint.get(key);
		if (!mat) {
			// Both sides, because a mirrored copy is inside out to the graphics card.
			mat = new THREE.MeshStandardMaterial({
				color: `#${color}`, transparent: true, opacity: 0.5, roughness: 0.85, flatShading: !!src?.flatShading, side: THREE.DoubleSide
			});
			this.#paint.set(key, mat);
		}
		return mat;
	}

	#empty() {
		for (const o of [...this.group.children]) {
			this.group.remove(o);
			(o as THREE.InstancedMesh).dispose();
		}
	}
	clear() {
		this.#empty();
		for (const m of this.#paint.values()) m.dispose();
		this.#paint.clear();
	}
}
