/** The write half of core/mesh-geom.ts: turns an edited shape into an asset. */
import * as THREE from 'three';
import type { MeshGeomPayload } from '../../core/mesh-geom';

export function geometryToPayload(geo: THREE.BufferGeometry): MeshGeomPayload {
	const g = geo.clone();
	if (!g.getAttribute('normal')) g.computeVertexNormals();
	const pos = g.getAttribute('position');
	const nrm = g.getAttribute('normal');
	const uv = g.getAttribute('uv');
	const idx = g.getIndex();
	const payload: MeshGeomPayload = {
		position: Array.from(pos.array as ArrayLike<number>),
		normal: nrm ? Array.from(nrm.array as ArrayLike<number>) : null,
		uv: uv ? Array.from(uv.array as ArrayLike<number>) : null,
		index: idx ? Array.from(idx.array as ArrayLike<number>) : null
	};
	g.dispose();
	return payload;
}

export function payloadToDataUrl(payload: MeshGeomPayload): string {
	const json = JSON.stringify(payload);
	return `data:application/json,${encodeURIComponent(json)}`;
}

export function triangleCount(payload: MeshGeomPayload): number {
	if (payload.index?.length) return Math.floor(payload.index.length / 3);
	return Math.floor(payload.position.length / 9);
}
