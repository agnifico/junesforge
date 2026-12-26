/** Shows, for about a second, the plane that Drop sends things to. */
import * as THREE from 'three';

const LASTS = 1300;

export class FloorFlash {
	group = new THREE.Group();
	#fill = new THREE.MeshBasicMaterial({ transparent: true, side: THREE.DoubleSide, depthWrite: false, toneMapped: false, fog: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
	#rim = new THREE.LineBasicMaterial({ transparent: true, depthTest: false, toneMapped: false, fog: false });
	#from = -1;
	#steady = false;

	constructor() {
		const square = new THREE.PlaneGeometry(2, 2);
		const rim = new THREE.LineSegments(new THREE.EdgesGeometry(square), this.#rim);
		this.group.add(new THREE.Mesh(square, this.#fill), rim);
		rim.renderOrder = 997;
		this.group.visible = false;
	}

	/** `normal` is the way Drop falls, `half` how far the square reaches. */
	play(normal: THREE.Vector3, color: number, half: number) {
		this.group.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), normal);
		this.group.scale.setScalar(half);
		this.#fill.color.setHex(color);
		this.#rim.color.setHex(color);
		this.#from = performance.now();
		this.#steady = matchMedia('(prefers-reduced-motion: reduce)').matches;
	}

	/** Two soft pulses, or a plain show and hide for anyone who's asked for less motion. */
	update() {
		const t = this.#from < 0 ? 1 : (performance.now() - this.#from) / LASTS;
		this.group.visible = t < 1;
		if (t >= 1) return void (this.#from = -1);
		const glow = this.#steady ? 1 : Math.sin(t * Math.PI * 2) ** 2;
		this.#fill.opacity = glow * 0.38;
		this.#rim.opacity = glow;
	}

	dispose() {
		for (const o of this.group.children as THREE.Mesh[]) o.geometry.dispose();
		this.#fill.dispose();
		this.#rim.dispose();
	}
}
