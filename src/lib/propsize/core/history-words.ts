/**
 * Says what an undo step did, by comparing the scene before and after it.
 * Most steps are named this way instead of where they're made, so a new kind
 * of edit gets a sensible name without anyone remembering to write one.
 */
import type { SceneLook } from './look';
import type { MaterialSpec, SceneNode } from './types';

type State = {
	nodes: SceneNode[];
	materials: Record<string, MaterialSpec>;
	scene?: SceneLook;
};

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** "Leg", or "4 objects". */
export function nameAll(nodes: { name: string }[]): string {
	return nodes.length === 1 ? nodes[0].name : `${nodes.length} objects`;
}

/** The ones whose parent isn't in the list too: adding a group is one thing,
 *  however many objects are inside it. */
function tops(nodes: SceneNode[]): SceneNode[] {
	const ids = new Set(nodes.map((n) => n.id));
	return nodes.filter((n) => !n.parentId || !ids.has(n.parentId));
}

function sceneWords(a: SceneLook, b: SceneLook): string {
	const areas = new Set<string>();
	for (const key of Object.keys(b) as (keyof SceneLook)[]) {
		if (a[key] === b[key]) continue;
		areas.add(key === 'background' || key === 'exposure' ? key : key.startsWith('shadow') ? 'shadows' : 'light');
	}
	return areas.size === 1 ? `Changed the ${[...areas][0]}` : 'Changed the scene settings';
}

/** `standard` is the look a scene without its own is showing. */
export function describeChange(beforeJson: string, afterJson: string, standard: SceneLook): string {
	const a = JSON.parse(beforeJson) as State;
	const b = JSON.parse(afterJson) as State;
	const was = new Map(a.nodes.map((n) => [n.id, n]));
	const now = new Map(b.nodes.map((n) => [n.id, n]));
	const added = tops(b.nodes.filter((n) => !was.has(n.id)));
	const gone = tops(a.nodes.filter((n) => !now.has(n.id)));
	if (added.length && gone.length) return `Replaced ${nameAll(gone)}`;
	if (added.length) return `Added ${nameAll(added)}`;
	if (gone.length) return `Deleted ${nameAll(gone)}`;

	const hits = (differs: (x: SceneNode, y: SceneNode) => boolean) => b.nodes.filter((n) => differs(was.get(n.id)!, n));
	const field = (key: string) =>
		hits((x, y) => !same((x as unknown as Record<string, unknown>)[key], (y as unknown as Record<string, unknown>)[key]));

	let who = field('name');
	if (who.length) return who.length === 1 ? `Renamed to ${who[0].name}` : `Renamed ${nameAll(who)}`;
	who = field('parentId');
	if (who.length) return `Moved ${nameAll(tops(who))} in the list`;
	who = tops(field('visible'));
	if (who.length) return `${who[0].visible ? 'Showed' : 'Hid'} ${nameAll(who)}`;
	who = tops(field('locked'));
	if (who.length) return `${who[0].locked ? 'Locked' : 'Unlocked'} ${nameAll(who)}`;

	// Turning or resizing several things together also moves them, so moving is
	// only the answer when nothing else is.
	who = tops(hits((x, y) => !same(x.transform.scale, y.transform.scale)));
	if (who.length) return `Resized ${nameAll(who)}`;
	who = tops(hits((x, y) => !same(x.transform.rotation, y.transform.rotation)));
	if (who.length) return `Turned ${nameAll(who)}`;
	who = tops(hits((x, y) => !same(x.transform.position, y.transform.position)));
	if (who.length) return `Moved ${nameAll(who)}`;

	who = hits((x, y) => ['type', 'geometry', 'profile', 'assetId'].some((k) => !same((x as never)[k], (y as never)[k])));
	if (who.length) return `Reshaped ${nameAll(who)}`;

	const surface = (n: SceneNode) => (n as { materialOverride?: string }).materialOverride ?? (n as { materialId?: string }).materialId;
	const repainted = new Set(Object.keys(b.materials).filter((id) => a.materials[id] && !same(a.materials[id], b.materials[id])));
	who = hits((x, y) => surface(x) !== surface(y) || repainted.has(surface(y) ?? ''));
	if (who.length) {
		const onlyColour = [...repainted].every((id) => same({ ...a.materials[id], color: '' }, { ...b.materials[id], color: '' }));
		return repainted.size && onlyColour ? `Recoloured ${nameAll(who)}` : `Changed the surface of ${nameAll(who)}`;
	}

	who = hits((x, y) => ['castShadow', 'receiveShadow'].some((k) => !same((x as never)[k], (y as never)[k])));
	if (who.length) return `Changed the shadows of ${nameAll(who)}`;
	who = field('dataLink');
	if (who.length) return `${who[0].dataLink ? 'Linked' : 'Unlinked'} ${nameAll(who)}`;
	if (field('linkParts').length) return 'Changed what linked copies share';
	if (!same(a.scene, b.scene)) return sceneWords(a.scene ?? standard, b.scene ?? standard);
	if (!same(a.nodes.map((n) => n.id), b.nodes.map((n) => n.id))) return 'Changed the order of the list';
	return 'Small change';
}
