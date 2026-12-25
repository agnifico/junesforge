/**
 * The points on an object you'd naturally grab to put it somewhere: corners,
 * edge middles and face centres. Taken from the object's own box, so they
 * turn with it, and trimmed to the ones that are really on the surface (a
 * cylinder has a rim, not corners).
 */
import * as THREE from 'three';
import type { SceneNode } from './types';
import { isPrimitive } from './types';

type Kind = 'corner' | 'edge' | 'face';

function allowed(node: SceneNode, kind: Kind, i: number, j: number, k: number): boolean {
	if (!isPrimitive(node)) return true;
	switch (node.type) {
		case 'box':
		case 'plane':
		case 'extrude':
			return true;
		case 'cylinder':
		case 'cone':
		case 'capsule':
		case 'lathe':
			// Top and bottom centres, and the four quarter points of each rim.
			if (kind === 'face') return true;
			return kind === 'edge' && j !== 0 && node.type !== 'capsule' && !(node.type === 'cone' && j > 0);
		case 'circle':
		case 'ring':
			return kind === 'edge' ? k === 0 : kind === 'face';
		default:
			return kind === 'face';
	}
}

/** World-space snap points for `obj`, given its box in its own local space. */
export function snapPointsOf(node: SceneNode, obj: THREE.Object3D, local: THREE.Box3): THREE.Vector3[] {
	const c = local.getCenter(new THREE.Vector3());
	const h = local.getSize(new THREE.Vector3()).multiplyScalar(0.5);
	const out: THREE.Vector3[] = [];
	const seen = new Set<string>();
	for (let i = -1; i <= 1; i++)
		for (let j = -1; j <= 1; j++)
			for (let k = -1; k <= 1; k++) {
				const n = Math.abs(i) + Math.abs(j) + Math.abs(k);
				if (!n) continue;
				const kind: Kind = n === 3 ? 'corner' : n === 2 ? 'edge' : 'face';
				if (!allowed(node, kind, i, j, k)) continue;
				const p = new THREE.Vector3(c.x + h.x * i, c.y + h.y * j, c.z + h.z * k);
				// Flat shapes fold several of these onto one spot.
				const key = `${p.x.toFixed(4)},${p.y.toFixed(4)},${p.z.toFixed(4)}`;
				if (seen.has(key)) continue;
				seen.add(key);
				out.push(p.applyMatrix4(obj.matrixWorld));
			}
	return out;
}
