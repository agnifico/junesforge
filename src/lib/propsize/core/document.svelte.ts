/**
 * Document store + undo history.
 *
 * A note on history, since I argued for a command pattern earlier and am
 * revising that: because binary assets live outside the document, a full
 * snapshot is just a few KB of JSON even for a large scene. Snapshots are
 * simpler, impossible to get subtly wrong (a command with a buggy revert
 * corrupts state silently), and already proven in the prototype. Commands only
 * start to pay off in the thousands of nodes. Snapshot until measurement says
 * otherwise.
 */

import type {
	Asset,
	GroupNode,
	ImportedNode,
	LinkParts,
	MaterialSpec,
	MeshNode,
	PrimitiveNode,
	PrimitiveType,
	PropsizeDoc,
	SceneNode,
	TextureSpec,
	Vec3
} from './types';
import { DEFAULT_LINK_PARTS, emptyDoc, isAuthoredMesh, isGroup, isImported, isMeshNode, isPrimitive } from './types';
import { GEO_DEFS, defaultGroundY } from './geometry';
import { defaultMaterial, defaultTexture, shadeColor } from './materials';
import { randomPaletteColor } from './palette';
import { editorStore } from './editor.svelte';
import { describeChange, nameAll } from './history-words';
import type { SceneLook } from './look';
import { defaultTransform, round3 } from './utils';

const HISTORY_LIMIT = 100;
const COALESCE_MS = 900;

/** One undo step. See `DocumentStore.#snapshot` for why assets are held apart
 *  from the JSON rather than serialised into it. */
type Snapshot = { json: string; assets: Record<string, Asset> };

/** A recorded edit. In the undo list `state` is how things were before it; in
 *  the redo list, how they were after. */
type Entry = { id: number; label: string | null; state: Snapshot };

/** The same edit with both ends, for the History panel. `after` is null for
 *  the latest one, which can still be growing. */
export type HistoryStep = { id: number; label: string | null; before: Snapshot; after: Snapshot | null };

class DocumentStore {
	doc = $state<PropsizeDoc>(emptyDoc());
	selectedIds = $state<string[]>([]);

	// Raw: replaced whole on every change, which is what tells Svelte, and the
	// snapshots inside are never edited.
	#undo = $state.raw<Entry[]>([]);
	#redo = $state.raw<Entry[]>([]);
	#stepId = 0;
	/** Steps have fallen off the far end. */
	#trimmed = $state(false);
	#lastKey: string | null = null;
	#lastAt = 0;

	/** O(1) lookups. The prototype used nodes.find() inside loops — O(n²). */
	#index = $derived.by(() => {
		const m = new Map<string, SceneNode>();
		for (const n of this.doc.nodes) m.set(n.id, n);
		return m;
	});

	#childrenOf = $derived.by(() => {
		const m = new Map<string | null, SceneNode[]>();
		for (const n of this.doc.nodes) {
			const list = m.get(n.parentId) ?? [];
			list.push(n);
			m.set(n.parentId, list);
		}
		return m;
	});

	node(id: string): SceneNode | undefined {
		return this.#index.get(id);
	}
	children(id: string | null): SceneNode[] {
		return this.#childrenOf.get(id) ?? [];
	}
	descendants(id: string): SceneNode[] {
		const out: SceneNode[] = [];
		const walk = (pid: string) => {
			for (const c of this.children(pid)) {
				out.push(c);
				walk(c.id);
			}
		};
		walk(id);
		return out;
	}

	/** Selected nodes with no selected ancestor — the correct targets for transforms. */
	selectionRoots(): SceneNode[] {
		return this.rootsOf(this.selectedIds);
	}

	selectionMeshes(includeChildren = true): (PrimitiveNode | ImportedNode | MeshNode)[] {
		const seen = new Set<string>();
		const out: (PrimitiveNode | ImportedNode | MeshNode)[] = [];
		for (const id of this.selectedIds) {
			const n = this.node(id);
			if (!n) continue;
			const list = includeChildren ? [n, ...this.descendants(id)] : [n];
			for (const x of list) {
				if (isMeshNode(x) && !seen.has(x.id)) {
					seen.add(x.id);
					out.push(x);
				}
			}
		}
		return out;
	}

	// ---- history ----------------------------------------------------------
	/**
	 * Call BEFORE mutating. `key` coalesces rapid edits of one control into a
	 * single undo step, so dragging a slider doesn't produce 200 entries.
	 *
	 * `label` names the step in the History panel, with % standing for what's
	 * selected. Leave it out when a before and after comparison says it well
	 * enough ("Moved Leg"): see history-words.ts.
	 */
	mark(key: string | null = null, label: string | null = null) {
		const now = Date.now();
		if (key && key === this.#lastKey && now - this.#lastAt < COALESCE_MS) {
			this.#lastAt = now;
			return;
		}
		this.#lastKey = key;
		this.#lastAt = now;
		if (label?.includes('%')) label = label.replace('%', () => nameAll(this.selectionRoots()));
		const next = [...this.#undo, { id: ++this.#stepId, label, state: this.#snapshot() }];
		if (next.length > HISTORY_LIMIT) this.#trimmed = true;
		this.#undo = next.slice(-HISTORY_LIMIT);
		this.#redo = [];
	}

	/**
	 * A history entry.
	 *
	 * The scene graph is small and gets a plain JSON round-trip. Assets are the
	 * opposite: `source.dataUrl` holds base64 model bytes, baked mesh payloads
	 * and embedded images, and serialising *those* into all hundred entries
	 * turned every `mark()` — every slider grab, every gizmo drag — into a
	 * multi-megabyte stringify, and the history itself into hundreds of
	 * megabytes of near-identical copies.
	 *
	 * So assets are stored structurally instead: each entry gets its own map
	 * (cheap — a few hundred bytes) whose values are the *same* `source`
	 * objects the document holds. That's safe precisely because nothing
	 * mutates a `source` in place; anything that changes an asset's bytes
	 * replaces the object wholesale (see `#commitMesh`), so an older entry
	 * keeps pointing at the older bytes. Copy-on-write, with no copying.
	 */
	#snapshot(): Snapshot {
		const assets: Record<string, Asset> = {};
		for (const id of Object.keys(this.doc.assets)) {
			const a = this.doc.assets[id];
			// Shallow copy: scalars by value, `source` deliberately by reference.
			assets[id] = { id: a.id, name: a.name, kind: a.kind, format: a.format, source: a.source, thumbnail: a.thumbnail };
		}
		return {
			json: JSON.stringify({
				version: this.doc.version,
				nodes: this.doc.nodes,
				materials: this.doc.materials,
				nextId: this.doc.nextId,
				scene: this.doc.scene,
				selectedIds: this.selectedIds
			}),
			assets
		};
	}

	#restore(s: Snapshot) {
		const parsed = JSON.parse(s.json);
		this.doc = {
			version: parsed.version,
			nodes: parsed.nodes,
			materials: parsed.materials,
			nextId: parsed.nextId,
			assets: { ...s.assets },
			...(parsed.scene ? { scene: parsed.scene } : {})
		};
		this.selectedIds = parsed.selectedIds.filter((id: string) =>
			parsed.nodes.some((n: SceneNode) => n.id === id)
		);
	}

	get canUndo() { return this.#undo.length > 0; }
	get canRedo() { return this.#redo.length > 0; }

	undo() {
		this.#travel(-1);
	}
	redo() {
		this.#travel(1);
	}
	/** Go back or forward this many steps in one jump. */
	#travel(by: number) {
		const undo = [...this.#undo];
		const redo = [...this.#redo];
		const [from, to] = by < 0 ? [undo, redo] : [redo, undo];
		let left = Math.min(Math.abs(by), from.length);
		if (!left) return;
		let state = this.#snapshot();
		while (left--) {
			const entry = from.pop()!;
			to.push({ ...entry, state });
			state = entry.state;
		}
		this.#undo = undo;
		this.#redo = redo;
		this.#restore(state);
		this.#lastKey = null;
	}
	/** Take back the step just marked, as if it never happened: an edit that
	 *  turned out to change nothing, or a drag let go with Escape. */
	cancelMark() {
		const entry = this.#undo.at(-1);
		if (!entry) return;
		this.#undo = this.#undo.slice(0, -1);
		this.#restore(entry.state);
		this.#lastKey = null;
	}
	resetHistory() {
		this.#undo = [];
		this.#redo = [];
		this.#trimmed = false;
		this.#lastKey = null;
	}

	/** Every step there is, oldest first, including the undone ones. */
	get steps(): HistoryStep[] {
		const u = this.#undo;
		const r = [...this.#redo].reverse();
		return [
			...u.map((e, i) => ({ id: e.id, label: e.label, before: e.state, after: u[i + 1]?.state ?? null })),
			// Undone ones hold the state after them. The first one's "before" is the
			// scene on screen, which has been put back to exactly that.
			...r.map((e, i) => ({ id: e.id, label: e.label, before: r[i - 1]?.state ?? this.#snapshot(), after: e.state }))
		];
	}
	/** How many of `steps` are in effect. */
	get stepsDone(): number { return this.#undo.length; }
	get historyTrimmed(): boolean { return this.#trimmed; }
	/** Jump to the point where exactly `done` steps are in effect. */
	goToStep(done: number) {
		this.#travel(done - this.#undo.length);
	}
	#words = new Map<number, string>();
	/** What a step did. Worked out once and kept, except for the latest. */
	describe(step: HistoryStep): string {
		if (step.label) return step.label;
		if (!step.after) return describeChange(step.before.json, this.#snapshot().json, editorStore.look);
		let words = this.#words.get(step.id);
		if (!words) this.#words.set(step.id, (words = describeChange(step.before.json, step.after.json, editorStore.look)));
		return words;
	}

	// ---- the scene itself ---------------------------------------------------
	/** Background, light and shadows: this document's own, or the person's
	 *  default until it has any. */
	get look(): SceneLook {
		return this.doc.scene ?? editorStore.look;
	}
	setLook(patch: Partial<SceneLook>) {
		this.mark('look:' + Object.keys(patch).join());
		this.doc.scene = { ...this.look, ...patch };
	}
	/** Give this document its own copy, so a later change to the default can't
	 *  reach a prop that's been saved. */
	keepLook() {
		this.doc.scene ??= { ...editorStore.look };
	}

	// ---- mutations --------------------------------------------------------
	newId(prefix = 'n') {
		return `${prefix}${this.doc.nextId++}`;
	}

	/** Insert a node directly after `afterId` so it appears as an adjacent sibling. */
	insertNode(node: SceneNode, afterId?: string) {
		const i = afterId ? this.doc.nodes.findIndex((n) => n.id === afterId) : -1;
		if (i < 0) this.doc.nodes.push(node);
		else this.doc.nodes.splice(i + 1, 0, node);
	}

	/** The end of the row of copies `id` heads, so they list as 1, 2, 3. */
	#lastOfRun(id: string): string {
		const node = this.node(id)!;
		const base = node.name.replace(/ \d+$/, '');
		const row = this.children(node.parentId);
		let i = row.findIndex((n) => n.id === id);
		while (row[i + 1] && row[i + 1].name.startsWith(base + ' ') && /^\d+$/.test(row[i + 1].name.slice(base.length + 1))) i++;
		return row[i].id;
	}

	/** "Leg" while it's the only one, then "Leg 2", "Leg 3". A name that's
	 *  already on screen is never handed out twice. */
	nextName(name: string): string {
		const base = name.replace(/ \d+$/, '');
		let top = 0;
		for (const n of this.doc.nodes) {
			if (n.name === base) top = Math.max(top, 1);
			else if (n.name.startsWith(base + ' ') && /^\d+$/.test(n.name.slice(base.length + 1)))
				top = Math.max(top, Number(n.name.slice(base.length + 1)));
		}
		return top ? `${base} ${top + 1}` : base;
	}

	/**
	 * Duplicate a subtree. The copy lands exactly on its source; where it goes
	 * next (beside it, a repeat of the last step, a mirrored corner) is the
	 * caller's business. The top-level clone is inserted directly below its
	 * original and takes the next free number.
	 *
	 *  - `link: null` makes a fully independent object: geometry, material and
	 *    mesh data are all cloned, so nothing you do to one reaches the other.
	 *  - `link: {...}` joins (or opens) a link group that shares the ticked
	 *    parts. Joining an existing group keeps that group's own choice, so
	 *    making a fifth table leg can't quietly change what the other four do.
	 */
	duplicate(id: string, link: LinkParts | null = null): string | null {
		const src = this.node(id);
		if (!src) return null;
		const copyName = this.nextName(src.name);

		const cloneInto = (srcId: string, parentId: string | null, sibling: boolean): string => {
			const s = this.node(srcId)!;
			const clone: SceneNode = structuredClone($state.snapshot(s)) as SceneNode;
			clone.id = this.newId();
			clone.parentId = parentId;
			clone.name = srcId === id ? copyName : s.name;
			if (link) {
				if (!s.dataLink) {
					s.dataLink = this.newId('link');
					s.linkParts = { ...link };
				}
				clone.dataLink = s.dataLink;
				clone.linkParts = { ...this.linkPartsOf(s) };
				const parts = clone.linkParts;
				if (!parts.shape) this.#ownShape(clone);
				if (!parts.material) this.#ownMaterial(clone);
			} else {
				clone.dataLink = null;
				clone.linkParts = null;
				clone.linkFlip = null;
				this.#ownShape(clone);
				this.#ownMaterial(clone);
			}
			this.insertNode(clone, sibling ? this.#lastOfRun(srcId) : undefined);
			for (const c of this.children(srcId)) cloneInto(c.id, clone.id, false);
			return clone.id;
		};

		return cloneInto(id, src.parentId, true);
	}

	/** Give a node a private copy of its mesh data (primitives carry theirs). */
	#ownShape(node: SceneNode) {
		if (isAuthoredMesh(node)) node.assetId = this.cloneMeshAsset(node.assetId) ?? node.assetId;
	}
	#ownMaterial(node: SceneNode) {
		if (isPrimitive(node) || isAuthoredMesh(node)) node.materialId = this.#cloneMaterial(node.materialId);
		else if (isImported(node) && node.materialOverride)
			node.materialOverride = this.#cloneMaterial(node.materialOverride);
	}

	linkPartsOf(node: SceneNode): LinkParts {
		return node.linkParts ?? DEFAULT_LINK_PARTS;
	}

	/**
	 * Change what a whole link group shares. Parts switched off are handed out
	 * as private copies so nobody's look changes; parts switched on start
	 * following from `node`'s version.
	 */
	setLinkParts(node: SceneNode, next: LinkParts) {
		const prev = this.linkPartsOf(node);
		const members = this.linkGroup(node.dataLink);
		for (const n of members) {
			if (n.id !== node.id) {
				if (prev.shape && !next.shape) this.#ownShape(n);
				if (prev.material && !next.material) this.#ownMaterial(n);
			}
			n.linkParts = { ...next };
		}
	}

	/** Every node in `link`, in document order. A group of one is a leftover
	 *  and gets cleaned up by `tidyLinks()`. */
	linkGroup(link: string | null): SceneNode[] {
		if (!link) return [];
		return this.doc.nodes.filter((n) => n.dataLink === link);
	}

	/** How many *other* nodes an edit to this one would also change. */
	linkedSiblingCount(node: SceneNode): number {
		if (!node.dataLink) return 0;
		return Math.max(0, this.linkGroup(node.dataLink).length - 1);
	}

	/**
	 * Take one node out of its link group, handing it private copies of
	 * everything the group was sharing so it keeps exactly the look it has
	 * right now and simply stops following the others.
	 */
	unlink(node: SceneNode): number {
		const link = node.dataLink;
		if (!link) return 0;
		const others = this.linkGroup(link).filter((n) => n.id !== node.id).length;
		const parts = this.linkPartsOf(node);
		if (parts.shape) this.#ownShape(node);
		if (parts.material) this.#ownMaterial(node);
		node.dataLink = null;
		node.linkParts = null;
		node.linkFlip = null;
		this.tidyLinks();
		return others;
	}

	/** A link group with only one member left says "linked" in the UI and
	 *  propagates to nobody, which is just a lie. Drop those. */
	tidyLinks() {
		const counts = new Map<string, number>();
		for (const n of this.doc.nodes) {
			if (n.dataLink) counts.set(n.dataLink, (counts.get(n.dataLink) ?? 0) + 1);
		}
		for (const n of this.doc.nodes) {
			if (n.dataLink && (counts.get(n.dataLink) ?? 0) < 2) {
				n.dataLink = null;
				n.linkParts = null;
				n.linkFlip = null;
			}
		}
	}

	/** Deep-copy a mesh asset (geometry payload included) and return the new
	 *  id, or null when there was nothing to copy. */
	cloneMeshAsset(id: string): string | null {
		const src = this.doc.assets[id];
		if (!src) return null;
		const nid = this.newId('mesh');
		const copy = structuredClone($state.snapshot(src)) as Asset;
		copy.id = nid;
		this.doc.assets[nid] = copy;
		return nid;
	}

	#cloneMaterial(id: string): string {
		const src = this.doc.materials[id];
		const nid = this.newId('m');
		this.doc.materials[nid] = src
			? (structuredClone($state.snapshot(src)) as MaterialSpec)
			: defaultMaterial();
		return nid;
	}

	remove(ids: string[]) {
		const doomed = new Set<string>();
		for (const id of ids) {
			doomed.add(id);
			for (const d of this.descendants(id)) doomed.add(d.id);
		}
		this.doc.nodes = this.doc.nodes.filter((n) => !doomed.has(n.id));
		// Deleting copies can leave a link group with a single member.
		this.tidyLinks();
		this.selectedIds = this.selectedIds.filter((id) => !doomed.has(id));
	}

	/**
	 * Move a node's slot in the flat array so it lands directly before
	 * `beforeId` (or last, when that's null). Sibling order is read off this
	 * array, so this is what "drop between these two rows" comes down to.
	 *
	 * Descendants aren't touched: they're located by parentId and keep their
	 * relative order, so the subtree travels with its root regardless of where
	 * the root's own slot ends up.
	 */
	moveInOrder(id: string, beforeId: string | null) {
		const from = this.doc.nodes.findIndex((n) => n.id === id);
		if (from < 0) return;
		const [node] = this.doc.nodes.splice(from, 1);
		const to = beforeId ? this.doc.nodes.findIndex((n) => n.id === beforeId) : -1;
		if (to < 0) this.doc.nodes.push(node);
		else this.doc.nodes.splice(to, 0, node);
	}

	/** The members of `ids` that have no ancestor also in `ids`, in document
	 *  order — the set a drag should actually move. */
	rootsOf(ids: string[]): SceneNode[] {
		const set = new Set(ids);
		return this.doc.nodes.filter((n) => {
			if (!set.has(n.id)) return false;
			let cur = n.parentId ? this.node(n.parentId) : undefined;
			while (cur) {
				if (set.has(cur.id)) return false;
				cur = cur.parentId ? this.node(cur.parentId) : undefined;
			}
			return true;
		});
	}

	/** True when this node, or any ancestor, is locked. */
	isLocked(id: string): boolean {
		let cur = this.node(id);
		while (cur) {
			if (cur.locked) return true;
			cur = cur.parentId ? this.node(cur.parentId) : undefined;
		}
		return false;
	}

	/** Reparent while preserving world position. `toLocal` is supplied by the
	 *  three.js layer, which owns the matrices. */
	reparent(id: string, newParentId: string | null, toLocal: (id: string, parentId: string | null) => Vec3 | null) {
		const n = this.node(id);
		if (!n || n.parentId === newParentId) return;
		n.parentId = newParentId;
		const local = toLocal(id, newParentId);
		if (local) n.transform.position = local;
	}
}

export const docStore = new DocumentStore();
