import * as THREE from 'three';

/**
 * Fully release an object tree. Only safe for objects that *own* what they
 * reference — a throwaway model loaded for a preview, say. Scene clones share
 * geometry and materials with their cached template, so they must never be
 * passed here (see disposeObject3D in scene-engine).
 */
export function disposeTree(object: THREE.Object3D) {
	object.traverse((child) => {
		const mesh = child as THREE.Mesh;
		if (mesh.geometry) mesh.geometry.dispose();
		const mats = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : [];
		for (const mat of mats) {
			const m = mat as THREE.MeshStandardMaterial;
			if (m.map) m.map.dispose();
			m.dispose();
		}
	});
}

/**
 * For `mesh.onBeforeRender`. Metal has no colour of its own, only reflections,
 * so it needs the surroundings at full strength. On anything else that much
 * light from all round washes out the difference between one side and the next.
 */
export function reflectByMetal(_r: THREE.WebGLRenderer, scene: THREE.Scene, _c: THREE.Camera, _g: THREE.BufferGeometry, material: THREE.Material) {
	scene.environmentIntensity = 0.3 + 0.7 * ((material as THREE.MeshStandardMaterial).metalness ?? 0);
}

/** Where a point in the scene lands on screen, in pixels. z over 1 is behind the camera. */
export function worldToScreen(
	world: THREE.Vector3,
	camera: THREE.Camera,
	w: number,
	h: number
): { x: number; y: number; z: number } {
	const p = world.clone().project(camera);
	return { x: (p.x * 0.5 + 0.5) * w, y: (-p.y * 0.5 + 0.5) * h, z: p.z };
}
