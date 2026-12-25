/**
 * How linked copies keep up with each other's size, turn and position.
 *
 * Shape and colour are easy: copies simply hold the same values. Placement
 * can't work that way, because the copies are in different places on purpose.
 * So what travels between them is the *change*, read in the edited object's
 * own frame and replayed in each copy's own frame. Four chairs around a table
 * each face a different way; stretch one's back and all four grow at the back.
 *
 * Every change to a transform goes through a pair of calls around the edit:
 * `captureFollow` before, `applyFollow` after (or on every frame of a drag,
 * always from the same capture, so nothing drifts).
 */
import * as THREE from 'three';
import { docStore } from './document.svelte';
import type { LinkParts, SceneNode, Vec3 } from './types';
import { D2R, R2D, round3 } from './utils';

const AXES = ['x', 'y', 'z'] as const;

type Pose = { p: Vec3; r: Vec3; s: Vec3; q: THREE.Quaternion };
type Member = { node: SceneNode; pose: Pose; flip: Vec3; followPosition: boolean };
export type Follow = { source: SceneNode; pose: Pose; parts: LinkParts; members: Member[] };

export const eulerQuat = (r: Vec3) =>
	new THREE.Quaternion().setFromEuler(new THREE.Euler(D2R(r.x), D2R(r.y), D2R(r.z), 'XYZ'));

export function quatDegrees(q: THREE.Quaternion): Vec3 {
	const e = new THREE.Euler().setFromQuaternion(q, 'XYZ');
	return { x: round3(R2D(e.x)), y: round3(R2D(e.y)), z: round3(R2D(e.z)) };
}

const poseOf = (n: SceneNode): Pose => ({
	p: { ...n.transform.position },
	r: { ...n.transform.rotation },
	s: { ...n.transform.scale },
	q: eulerQuat(n.transform.rotation)
});

const same = (a: Vec3, b: Vec3) => AXES.every((k) => Math.abs(a[k] - b[k]) < 1e-3);
const sign = (v: number) => (v < 0 ? -1 : 1);

/**
 * Note where every linked copy of `nodes` stands before an edit. Copies that
 * are themselves being edited are left out, since they'd otherwise be moved
 * twice, and so are locked ones.
 */
export function captureFollow(nodes: SceneNode[]): Follow[] {
	const edited = new Set(nodes.map((n) => n.id));
	const done = new Set<string>();
	const out: Follow[] = [];
	for (const source of nodes) {
		if (!source.dataLink || done.has(source.dataLink)) continue;
		done.add(source.dataLink);
		const parts = docStore.linkPartsOf(source);
		const parentLink = source.parentId ? docStore.node(source.parentId)?.dataLink : null;
		const members: Member[] = [];
		for (const n of docStore.linkGroup(source.dataLink)) {
			if (edited.has(n.id) || docStore.isLocked(n.id)) continue;
			// A piece inside a linked group belongs to that group's layout:
			// moving the handle on one mug moves it on every linked mug.
			const inLinkedGroup =
				!!parentLink && n.parentId !== source.parentId &&
				docStore.node(n.parentId ?? '')?.dataLink === parentLink;
			const flip = { x: 1, y: 1, z: 1 };
			for (const k of AXES) {
				flip[k] =
					sign(n.transform.scale[k]) * sign(source.transform.scale[k]) *
					(n.linkFlip?.[k] ?? 1) * (source.linkFlip?.[k] ?? 1);
			}
			members.push({ node: n, pose: poseOf(n), flip, followPosition: parts.position || inLinkedGroup });
		}
		if (members.length) out.push({ source, pose: poseOf(source), parts, members });
	}
	return out;
}

/** Mirror a rotation across the axes that `f` flips. */
function reflectQuat(q: THREE.Quaternion, f: Vec3) {
	return new THREE.Quaternion(q.x * f.y * f.z, q.y * f.x * f.z, q.z * f.x * f.y, q.w);
}

/**
 * Bring every copy in line with what just happened to its source.
 *
 * `anchored` says the source's position changed only because of how it was
 * resized or turned (one edge held still while the other moved). That shift
 * always travels with the size, otherwise a table leg lengthened from the
 * bottom would push its three twins up through the table top.
 */
export function applyFollow(follows: Follow[], anchored: boolean): number {
	let touched = 0;
	for (const { source, pose: s0, parts, members } of follows) {
		const s1 = poseOf(source);
		const moved = new THREE.Vector3(s1.p.x - s0.p.x, s1.p.y - s0.p.y, s1.p.z - s0.p.z);
		const local = moved.clone().applyQuaternion(s0.q.clone().invert());
		const turned = !same(s0.r, s1.r);
		const turn = s0.q.clone().invert().multiply(s1.q);
		const sized = !same(s0.s, s1.s);
		for (const m of members) {
			const t = m.node.transform;
			const ratio = { x: 1, y: 1, z: 1 };
			for (const k of AXES) {
				const was = Math.abs(s0.s[k]) || 1;
				const own = Math.abs(m.pose.s[k]);
				ratio[k] = own / was;
				if (!parts.size) continue;
				const now = Math.abs(s1.s[k]);
				// Copies that match exactly stay exact; the rest keep their proportion.
				t.scale[k] = !sized
					? m.pose.s[k]
					: round3(sign(m.pose.s[k]) * (Math.abs(own - was) < 1e-3 ? now : own * (now / was)));
			}
			const plain = m.flip.x === 1 && m.flip.y === 1 && m.flip.z === 1;
			if (parts.rotation) {
				if (!turned) t.rotation = { ...m.pose.r };
				else if (plain && same(m.pose.r, s0.r)) t.rotation = { ...s1.r };
				else t.rotation = quatDegrees(m.pose.q.clone().multiply(reflectQuat(turn, m.flip)));
			}
			const carryAnchor = anchored && ((parts.size && sized) || (parts.rotation && turned));
			if (m.followPosition || carryAnchor) {
				const d = local.clone();
				if (carryAnchor && !m.followPosition) d.set(d.x * ratio.x, d.y * ratio.y, d.z * ratio.z);
				d.set(d.x * m.flip.x, d.y * m.flip.y, d.z * m.flip.z).applyQuaternion(m.pose.q);
				t.position = { x: round3(m.pose.p.x + d.x), y: round3(m.pose.p.y + d.y), z: round3(m.pose.p.z + d.z) };
			} else {
				t.position = { ...m.pose.p };
			}
			if (sized || turned || moved.lengthSq() > 1e-10) touched++;
		}
	}
	return touched;
}
