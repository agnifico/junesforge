/**
 * Read an authored mesh. The node only stores an asset id; this is the format
 * inside that asset's embedded data URL. Nothing in the editor writes one at
 * the moment: that half is in shelved/point-editing/bake.ts.
 */
import * as THREE from 'three';

export type MeshGeomPayload = {
	position: number[];
	normal: number[] | null;
	uv: number[] | null;
	index: number[] | null;
};

export function payloadToGeometry(payload: MeshGeomPayload): THREE.BufferGeometry {
	const geo = new THREE.BufferGeometry();
	geo.setAttribute('position', new THREE.Float32BufferAttribute(payload.position, 3));
	if (payload.normal?.length) geo.setAttribute('normal', new THREE.Float32BufferAttribute(payload.normal, 3));
	else geo.computeVertexNormals();
	if (payload.uv?.length) geo.setAttribute('uv', new THREE.Float32BufferAttribute(payload.uv, 2));
	if (payload.index?.length) geo.setIndex(payload.index);
	geo.computeBoundingBox();
	geo.computeBoundingSphere();
	return geo;
}

export function dataUrlToPayload(dataUrl: string): MeshGeomPayload | null {
	try {
		const comma = dataUrl.indexOf(',');
		if (comma < 0) return null;
		const body = dataUrl.slice(comma + 1);
		const json = dataUrl.slice(0, comma).includes('base64') ? atob(body) : decodeURIComponent(body);
		const raw = JSON.parse(json) as MeshGeomPayload;
		if (!Array.isArray(raw.position) || raw.position.length < 9) return null;
		return raw;
	} catch {
		return null;
	}
}
