<script lang="ts">
	/**
	 * Everything someone has made, standing on shelves.
	 *
	 * Covers the whole editor while it's open. The list on the left is where
	 * props get sorted: drag cards onto a collection, or pick them and use the
	 * bar along the bottom. All storage lives in gallery-store; this file only
	 * shows it and turns gestures into calls.
	 */
	import { onMount, tick, untrack } from 'svelte';
	import { editorStore } from '$lib/propsize/core/editor.svelte';
	import {
		COLLECTION_COLORS,
		galleryStore,
		type Collection,
		type PropMeta,
		type PropRef
	} from '$lib/propsize/core/gallery-store.svelte';
	import type { SceneEngine } from '$lib/propsize/core/scene-engine.svelte';
	import GalleryMenu, { type MenuEntry } from './GalleryMenu.svelte';

	let { engine }: { engine: SceneEngine } = $props();

	type View = 'all' | 'starred' | 'unsorted' | 'examples' | `c:${string}`;
	type Sort = 'recent' | 'name' | 'size';
	type Card = {
		key: string;
		ref: PropRef;
		name: string;
		parts: number;
		thumbnail: string;
		/** Null for the bundled examples, which can't be changed. */
		prop: PropMeta | null;
	};

	const PROPS_TYPE = 'application/x-gallery-props';
	const COLLECTION_TYPE = 'application/x-gallery-collection';

	let open = $derived(editorStore.galleryOpen);
	let view = $state<View>('all');
	let sort = $state<Sort>('recent');
	let query = $state('');
	let selected = $state.raw<Set<string>>(new Set());
	/** The one card Tab lands on; arrows move it. */
	let focusKey = $state<string | null>(null);
	let anchorKey: string | null = null;
	/** Card key or collection id whose name is being typed. */
	let renaming = $state<string | null>(null);
	let menu = $state<{ x: number; y: number; label: string; entries: MenuEntry[] } | null>(null);
	let dropOn = $state<string | null>(null);
	let dropLine = $state<{ id: string; after: boolean } | null>(null);
	let now = $state(Date.now());

	let rootEl = $state<HTMLDivElement>();
	let gridEl = $state<HTMLUListElement>();
	let searchEl = $state<HTMLInputElement>();

	let activeCollection = $derived(
		view.startsWith('c:') ? (galleryStore.collections.find((c) => c.id === view.slice(2)) ?? null) : null
	);
	let title = $derived(
		activeCollection?.name ??
			{ all: 'All props', starred: 'Starred', unsorted: 'Unsorted', examples: 'Examples' }[view as string] ??
			'All props'
	);

	let inView = $derived.by<Card[]>(() => {
		if (view === 'examples') {
			return galleryStore.examples.map((e) => ({
				key: `ex:${e.slug}`,
				ref: { kind: 'example', slug: e.slug },
				name: e.name,
				parts: e.parts,
				thumbnail: e.thumbnail,
				prop: null
			}));
		}
		return galleryStore.props
			.filter((p) =>
				activeCollection
					? p.collectionIds.includes(activeCollection.id)
					: view === 'starred'
						? p.starred
						: view === 'unsorted'
							? !p.collectionIds.length
							: true
			)
			.map((p) => ({
				key: p.id,
				ref: { kind: 'prop', id: p.id },
				name: p.name,
				parts: p.nodeCount,
				thumbnail: p.thumbnail,
				prop: p
			}));
	});
	let cards = $derived.by(() => {
		const q = query.trim().toLowerCase();
		const list = q ? inView.filter((c) => c.name.toLowerCase().includes(q)) : [...inView];
		if (sort === 'name') {
			list.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
		} else if (sort === 'size') list.sort((a, b) => b.parts - a.parts);
		else list.sort((a, b) => (b.prop?.updatedAt ?? 0) - (a.prop?.updatedAt ?? 0));
		return list;
	});
	let chosen = $derived(cards.filter((c) => selected.has(c.key)));
	let chosenIds = $derived(chosen.flatMap((c) => (c.prop ? [c.prop.id] : [])));
	let tabKey = $derived(cards.some((c) => c.key === focusKey) ? focusKey : (cards[0]?.key ?? null));

	/** The scene on screen has never been saved, so it gets a place to stand. */
	let showSaveSpot = $derived(
		!galleryStore.unavailable &&
			!query &&
			(view === 'all' || view === 'unsorted' || !!activeCollection) &&
			!galleryStore.current &&
			galleryStore.hasUnsavedChanges
	);
	let showLegacy = $derived(view === 'all' && galleryStore.legacyCount > 0 && !galleryStore.legacyDismissed);

	const count = (n: number, one: string) => `${n} ${n === 1 ? one : one + 's'}`;
	function ago(ts: number) {
		const s = Math.max(0, Math.round((now - ts) / 1000));
		if (s < 60) return 'just now';
		if (s < 3600) return `${Math.floor(s / 60)}m ago`;
		if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
		if (s < 86400 * 7) return `${Math.floor(s / 86400)}d ago`;
		return new Date(ts).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
	}
	function describe(c: Card) {
		const bits = [c.name, count(c.parts, 'part')];
		if (c.prop) {
			bits.push(`saved ${ago(c.prop.updatedAt)}`);
			if (c.prop.starred) bits.push('starred');
			if (c.prop.id === galleryStore.currentPropId) bits.push('open now');
			const where = galleryStore.collections.filter((x) => c.prop!.collectionIds.includes(x.id));
			if (where.length) bits.push(`in ${where.map((x) => x.name).join(' and ')}`);
		}
		return bits.join(', ');
	}

	// ---- opening, closing, focus -------------------------------------------------
	onMount(() => void galleryStore.init());

	function close() {
		menu = null;
		renaming = null;
		editorStore.galleryOpen = false;
	}

	$effect(() => {
		if (!open) return;
		const back = document.activeElement as HTMLElement | null;
		const clock = setInterval(() => (now = Date.now()), 30_000);
		window.addEventListener('keydown', guard, true);
		untrack(() => {
			now = Date.now();
			selected = new Set();
			focusKey = galleryStore.currentPropId;
			void galleryStore.fillThumbnails();
			void tick().then(() => focusCard(tabKey));
		});
		return () => {
			clearInterval(clock);
			window.removeEventListener('keydown', guard, true);
			if (back?.isConnected) back.focus();
		};
	});

	// A question on top of the gallery gets the keyboard, and hands it back.
	$effect(() => {
		if (!open || !editorStore.activePrompt) return;
		void tick().then(() => document.querySelector<HTMLElement>('.prompt-modal .btn.primary')?.focus());
		return () => void tick().then(() => editorStore.galleryOpen && focusCard(tabKey));
	});

	/** The editor listens for shortcuts on the window. While the gallery covers
	 *  it, a stray Delete must not reach the scene underneath. */
	function guard(e: KeyboardEvent) {
		if (editorStore.activePrompt || rootEl?.contains(e.target as Node)) return;
		e.stopImmediatePropagation();
		if (e.key === 'Escape') close();
		else if (e.target === document.body) rootEl?.focus();
	}

	function onRootKey(e: KeyboardEvent) {
		if (editorStore.activePrompt) return;
		e.stopPropagation();
		const typing = e.target instanceof HTMLInputElement;
		if (e.key === 'Escape') {
			e.preventDefault();
			if (e.target === searchEl && query) query = '';
			else close();
		} else if (e.key === '/' && !typing) {
			e.preventDefault();
			searchEl?.focus();
		} else if (e.key === 'Tab' && rootEl) {
			const stops = [...rootEl.querySelectorAll<HTMLElement>('button, input')].filter(
				(x) => x.tabIndex >= 0 && !(x as HTMLButtonElement).disabled && x.offsetParent !== null
			);
			const first = stops[0];
			const last = stops[stops.length - 1];
			const at = document.activeElement;
			if (e.shiftKey ? at === first || at === rootEl : at === last) {
				e.preventDefault();
				(e.shiftKey ? last : first)?.focus();
			}
		}
	}

	function cardButton(key: string | null) {
		return key ? gridEl?.querySelector<HTMLButtonElement>(`[data-key="${CSS.escape(key)}"]`) : null;
	}
	function focusCard(key: string | null) {
		(cardButton(key) ?? rootEl)?.focus();
	}

	function show(next: View) {
		view = next;
		selected = new Set();
		focusKey = null;
		anchorKey = null;
		if (next === 'examples') void loadExamples();
	}
	let loadingExamples = $state(false);
	async function loadExamples() {
		loadingExamples = true;
		await galleryStore.loadExamples();
		loadingExamples = false;
	}

	// ---- picking cards ------------------------------------------------------------
	function pickRange(to: string) {
		const a = cards.findIndex((c) => c.key === (anchorKey ?? to));
		const b = cards.findIndex((c) => c.key === to);
		if (a < 0 || b < 0) return;
		selected = new Set(cards.slice(Math.min(a, b), Math.max(a, b) + 1).map((c) => c.key));
	}
	function pickOnly(key: string) {
		selected = new Set([key]);
		anchorKey = key;
	}
	function pickToggle(key: string) {
		const next = new Set(selected);
		if (!next.delete(key)) next.add(key);
		selected = next;
		anchorKey = key;
	}
	function onCardClick(e: MouseEvent, c: Card) {
		focusKey = c.key;
		if (e.shiftKey) pickRange(c.key);
		else if (e.metaKey || e.ctrlKey) pickToggle(c.key);
		else pickOnly(c.key);
	}

	function columns(): number {
		return gridEl ? Math.max(1, getComputedStyle(gridEl).gridTemplateColumns.split(' ').length) : 1;
	}

	function onCardKey(e: KeyboardEvent, c: Card) {
		const i = cards.findIndex((x) => x.key === c.key);
		const steps: Record<string, () => number> = {
			ArrowLeft: () => i - 1,
			ArrowRight: () => i + 1,
			ArrowUp: () => i - columns(),
			ArrowDown: () => Math.min(i + columns(), i < cards.length - 1 ? cards.length - 1 : i),
			Home: () => 0,
			End: () => cards.length - 1
		};
		const mod = e.metaKey || e.ctrlKey;
		if (steps[e.key]) {
			e.preventDefault();
			const target = cards[steps[e.key]()];
			if (!target) return;
			focusKey = target.key;
			if (e.shiftKey) pickRange(target.key);
			else pickOnly(target.key);
			void tick().then(() => focusCard(target.key));
		} else if (e.key === 'Enter') {
			e.preventDefault();
			void openCard(c);
		} else if (e.key === ' ') {
			e.preventDefault();
			pickToggle(c.key);
		} else if (mod && e.key.toLowerCase() === 'a') {
			e.preventDefault();
			selected = new Set(cards.map((x) => x.key));
		} else if (e.key === 'F2' && c.prop) {
			e.preventDefault();
			renaming = c.key;
		} else if ((e.key === 'Delete' || e.key === 'Backspace') && c.prop) {
			e.preventDefault();
			void deleteCards(selected.has(c.key) ? chosenIds : [c.prop.id]);
		} else if (mod && e.key.toLowerCase() === 'd' && c.prop) {
			e.preventDefault();
			void copyCards(selected.has(c.key) ? chosenIds : [c.prop.id]);
		}
	}

	// ---- acting on cards ------------------------------------------------------------
	async function openCard(c: Card) {
		if (await galleryStore.open(c.ref, engine)) close();
	}
	async function addCards(list: Card[]) {
		if (await galleryStore.addToScene(list.map((c) => c.ref), engine)) close();
	}
	async function newScene() {
		if (await galleryStore.newScene(engine)) close();
	}
	async function saveScene() {
		const isNew = !galleryStore.current;
		const saved = isNew
			? await galleryStore.saveAsNew(engine, undefined, activeCollection?.id)
			: await galleryStore.save(engine);
		if (!saved) return;
		if (view === 'examples' || view === 'starred') view = 'all';
		query = '';
		pickOnly(saved.id);
		focusKey = saved.id;
		await tick();
		focusCard(saved.id);
		// A new prop only has a guess for a name, so offer it for typing over.
		if (isNew) renaming = saved.id;
		else editorStore.toast(`Saved ${saved.name}`);
	}
	async function deleteCards(ids: string[]) {
		if (!ids.length) return;
		const at = cards.findIndex((c) => c.prop && ids.includes(c.prop.id));
		await galleryStore.remove(ids);
		selected = new Set();
		await tick();
		const next = cards[Math.min(at, cards.length - 1)]?.key ?? null;
		focusKey = next;
		await tick();
		focusCard(next);
	}
	async function copyCards(ids: string[]) {
		const made = await galleryStore.duplicate(ids);
		if (!made.length) return;
		selected = new Set(made);
		focusKey = made[0];
		await tick();
		focusCard(made[0]);
	}
	async function finishRename(key: string, value: string, collection = false) {
		if (renaming !== key) return;
		renaming = null;
		if (collection) await galleryStore.updateCollection(key, { name: value });
		else await galleryStore.rename(key, value);
	}
	function renameKeys(e: KeyboardEvent, done: (value: string | null) => void) {
		e.stopPropagation();
		if (e.key !== 'Enter' && e.key !== 'Escape') return;
		e.preventDefault();
		done(e.key === 'Enter' ? (e.currentTarget as HTMLInputElement).value : null);
	}
	/** Focus a field and select what's in it, ready to type over. */
	function takeFocus(el: HTMLInputElement) {
		void tick().then(() => {
			el.focus();
			el.select();
		});
	}

	// ---- collections -----------------------------------------------------------------
	async function addCollection(ids: string[] = []) {
		const made = await galleryStore.createCollection();
		if (!made) return;
		if (ids.length) await galleryStore.sortInto(ids, made.id, activeCollection?.id ?? null);
		else show(`c:${made.id}`);
		renaming = made.id;
	}
	async function removeCollection(c: Collection) {
		if (view === `c:${c.id}`) show('all');
		await galleryStore.removeCollection(c.id);
		rootEl?.focus();
	}
	function onCollectionKey(e: KeyboardEvent, c: Collection, index: number) {
		if (e.key === 'F2') renaming = c.id;
		else if (e.key === 'Delete' || e.key === 'Backspace') void removeCollection(c);
		else if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
			const row = e.currentTarget as HTMLElement;
			void galleryStore
				.reorderCollection(c.id, index + (e.key === 'ArrowUp' ? -1 : 1))
				.then(() => tick())
				.then(() => row.focus());
		} else return;
		e.preventDefault();
	}

	// ---- menus ------------------------------------------------------------------------
	function sortEntries(ids: string[]): MenuEntry[] {
		const props = galleryStore.props.filter((p) => ids.includes(p.id));
		return [
			...galleryStore.collections.map((c): MenuEntry => {
				const inside = props.length > 0 && props.every((p) => p.collectionIds.includes(c.id));
				return {
					label: c.name,
					color: c.color,
					checked: inside,
					run: () => void (inside ? galleryStore.takeOut(ids, c.id) : galleryStore.sortInto(ids, c.id))
				};
			}),
			{ label: 'New collection with ' + (ids.length === 1 ? 'this' : 'these'), run: () => void addCollection(ids) }
		];
	}

	function cardMenu(x: number, y: number, c: Card) {
		if (!selected.has(c.key)) pickOnly(c.key);
		focusKey = c.key;
		const list = cards.filter((k) => selected.has(k.key));
		const ids = list.flatMap((k) => (k.prop ? [k.prop.id] : []));
		const one = list.length === 1;
		const entries: MenuEntry[] = [];
		if (one) entries.push({ label: c.prop ? 'Open' : 'Open a copy', hint: 'Enter', run: () => void openCard(c) });
		entries.push({ label: 'Add to this scene', run: () => void addCards(list) });
		if (ids.length) {
			const starred = list.every((k) => k.prop?.starred);
			entries.push({ kind: 'line' });
			if (one) entries.push({ label: 'Rename', hint: 'F2', run: () => (renaming = c.key) });
			entries.push(
				{ label: starred ? 'Remove star' : 'Star', run: () => void galleryStore.toggleStar(ids) },
				{ label: 'Duplicate', run: () => void copyCards(ids) },
				{ kind: 'line' },
				{ kind: 'label', label: 'Collections' },
				...sortEntries(ids),
				{ kind: 'line' },
				{ label: 'Delete', hint: 'Del', danger: true, run: () => void deleteCards(ids) }
			);
		}
		menu = { x, y, entries, label: one ? c.name : count(list.length, 'prop') };
	}

	function collectionMenu(x: number, y: number, c: Collection) {
		const i = galleryStore.collections.findIndex((k) => k.id === c.id);
		menu = {
			x,
			y,
			label: c.name,
			entries: [
				{
					kind: 'colors',
					label: 'Colour',
					value: c.color,
					options: COLLECTION_COLORS,
					pick: (color) => void galleryStore.updateCollection(c.id, { color })
				},
				{ kind: 'line' },
				{ label: 'Rename', hint: 'F2', run: () => (renaming = c.id) },
				{ label: 'Move up', disabled: i <= 0, run: () => void galleryStore.reorderCollection(c.id, i - 1) },
				{
					label: 'Move down',
					disabled: i >= galleryStore.collections.length - 1,
					run: () => void galleryStore.reorderCollection(c.id, i + 1)
				},
				{ kind: 'line' },
				{ label: 'Remove collection', danger: true, run: () => void removeCollection(c) }
			]
		};
	}
	function below(e: MouseEvent): [number, number] {
		const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
		return [r.left, r.bottom + 4];
	}

	// ---- dragging -----------------------------------------------------------------------
	function onCardDrag(e: DragEvent, c: Card) {
		if (!c.prop || !e.dataTransfer || renaming) {
			e.preventDefault();
			return;
		}
		if (!selected.has(c.key)) pickOnly(c.key);
		const ids = cards.flatMap((k) => (k.prop && selected.has(k.key) ? [k.prop.id] : []));
		e.dataTransfer.setData(PROPS_TYPE, JSON.stringify(ids));
		e.dataTransfer.effectAllowed = 'move';
		// A small tag under the pointer, so the list being aimed at stays visible.
		const tag = document.createElement('div');
		tag.className = 'gallery-drag-tag';
		tag.textContent = ids.length === 1 ? c.name : count(ids.length, 'prop');
		rootEl?.append(tag);
		e.dataTransfer.setDragImage(tag, 12, 12);
		setTimeout(() => tag.remove(), 0);
	}
	const carries = (e: DragEvent, type: string) => !!e.dataTransfer?.types.includes(type);

	function overTarget(e: DragEvent, target: string) {
		if (!carries(e, PROPS_TYPE)) return;
		e.preventDefault();
		dropOn = target;
	}
	function dropProps(e: DragEvent, target: string) {
		dropOn = null;
		const raw = e.dataTransfer?.getData(PROPS_TYPE);
		if (!raw) return;
		e.preventDefault();
		const ids = JSON.parse(raw) as string[];
		if (target === 'starred') void galleryStore.star(ids);
		else if (target === 'unsorted') void galleryStore.sortInto(ids, null);
		else if (target === 'new') void addCollection(ids);
		else if (target !== activeCollection?.id) void galleryStore.sortInto(ids, target, activeCollection?.id ?? null);
		selected = new Set();
	}
	function overCollection(e: DragEvent, c: Collection) {
		if (carries(e, COLLECTION_TYPE)) {
			e.preventDefault();
			const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
			dropLine = { id: c.id, after: e.clientY > r.top + r.height / 2 };
		} else overTarget(e, c.id);
	}
	function dropOnCollection(e: DragEvent, c: Collection) {
		const moving = e.dataTransfer?.getData(COLLECTION_TYPE);
		const line = dropLine;
		dropLine = null;
		if (!moving) return dropProps(e, c.id);
		e.preventDefault();
		if (moving === c.id || !line) return;
		const rest = galleryStore.collections.filter((k) => k.id !== moving);
		void galleryStore.reorderCollection(moving, rest.findIndex((k) => k.id === c.id) + (line.after ? 1 : 0));
	}
</script>

{#snippet star(filled: boolean)}
	<svg viewBox="0 0 24 24" fill={filled ? 'currentColor' : 'none'} stroke="currentColor" stroke-width="1.7" aria-hidden="true"
		><path stroke-linejoin="round" d="M12 3.6l2.6 5.3 5.8.8-4.2 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8L3.6 9.7l5.8-.8Z" /></svg
	>
{/snippet}
{#snippet dots()}
	<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"
		><circle cx="5" cy="12" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="19" cy="12" r="1.8" /></svg
	>
{/snippet}

{#snippet viewRow(id: 'all' | 'starred' | 'unsorted' | 'examples', label: string, n: number | null)}
	<li>
		<button
			type="button"
			class="row"
			class:over={dropOn === id}
			aria-current={view === id ? 'page' : undefined}
			onclick={() => show(id)}
			ondragover={(e) => (id === 'starred' || id === 'unsorted') && overTarget(e, id)}
			ondragleave={() => (dropOn = null)}
			ondrop={(e) => dropProps(e, id)}
		>
			<span class="row-name">{label}</span>
			{#if n !== null}<span class="row-count">{n}</span>{/if}
		</button>
	</li>
{/snippet}

{#if open}
	<div
		bind:this={rootEl}
		class="gallery"
		role="dialog"
		aria-modal="true"
		aria-labelledby="gallery-title"
		aria-busy={!!galleryStore.busy}
		tabindex="-1"
		onkeydown={onRootKey}
	>
		<header>
			<h1 id="gallery-title">Gallery</h1>
			<label class="search">
				<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"
					><circle cx="11" cy="11" r="6.5" /><path d="M16 16l4.5 4.5" /></svg
				>
				<input
					bind:this={searchEl}
					bind:value={query}
					type="search"
					aria-label="Search by name"
					placeholder={`Search ${title.toLowerCase()}`}
					spellcheck="false"
				/>
			</label>
			<div class="header-actions">
				{#if galleryStore.busy}<span class="busy" role="status">{galleryStore.busy}</span>{/if}
				<button type="button" class="btn" onclick={newScene}>New scene</button>
				{#if galleryStore.hasUnsavedChanges && !galleryStore.unavailable}
					<button type="button" class="btn primary" onclick={saveScene}>
						{galleryStore.current ? `Save changes to ${galleryStore.current.name}` : 'Save this scene'}
					</button>
				{/if}
				<button type="button" class="btn icon-only" aria-label="Close gallery" title="Close (Esc)" onclick={close}>
					<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"
						><path d="M6 6L18 18M18 6L6 18" /></svg
					>
				</button>
			</div>
		</header>

		<nav aria-label="Gallery sections">
			<ul>
				{@render viewRow('all', 'All props', galleryStore.props.length)}
				{@render viewRow('starred', 'Starred', galleryStore.props.filter((p) => p.starred).length)}
				{@render viewRow('unsorted', 'Unsorted', galleryStore.props.filter((p) => !p.collectionIds.length).length)}
				{@render viewRow('examples', 'Examples', null)}
			</ul>
			<h2>Collections</h2>
			<ul>
				{#each galleryStore.collections as c, i (c.id)}
					<li
						class="collection"
						class:line-before={dropLine?.id === c.id && !dropLine.after}
						class:line-after={dropLine?.id === c.id && dropLine.after}
						draggable={renaming !== c.id}
						ondragstart={(e) => {
							e.dataTransfer?.setData(COLLECTION_TYPE, c.id);
							if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
						}}
						ondragover={(e) => overCollection(e, c)}
						ondragleave={() => {
							dropOn = null;
							dropLine = null;
						}}
						ondragend={() => (dropLine = null)}
						ondrop={(e) => dropOnCollection(e, c)}
						oncontextmenu={(e) => {
							e.preventDefault();
							collectionMenu(e.clientX, e.clientY, c);
						}}
					>
						{#if renaming === c.id}
							<input
								class="rename"
								value={c.name}
								aria-label="Collection name"
								maxlength="60"
								{@attach takeFocus}
								onkeydown={(e) =>
									renameKeys(e, (v) => {
										if (v === null) renaming = null;
										else void finishRename(c.id, v, true);
										void tick().then(() =>
											rootEl?.querySelector<HTMLElement>(`[data-collection="${CSS.escape(c.id)}"]`)?.focus()
										);
									})}
								onblur={(e) => void finishRename(c.id, e.currentTarget.value, true)}
							/>
						{:else}
							<button
								type="button"
								class="row"
								data-collection={c.id}
								class:over={dropOn === c.id}
								aria-current={view === `c:${c.id}` ? 'page' : undefined}
								onclick={() => show(`c:${c.id}`)}
								ondblclick={() => (renaming = c.id)}
								onkeydown={(e) => onCollectionKey(e, c, i)}
							>
								<span class="chip" style="--c:{c.color}"></span>
								<span class="row-name">{c.name}</span>
								<span class="row-count">{galleryStore.countIn(c.id)}</span>
							</button>
							<button
								type="button"
								class="more"
								aria-label={`Options for ${c.name}`}
								aria-haspopup="menu"
								onclick={(e) => collectionMenu(...below(e), c)}>{@render dots()}</button
							>
						{/if}
					</li>
				{/each}
				<li>
					<button
						type="button"
						class="row add"
						class:over={dropOn === 'new'}
						disabled={galleryStore.unavailable}
						onclick={() => void addCollection()}
						ondragover={(e) => overTarget(e, 'new')}
						ondragleave={() => (dropOn = null)}
						ondrop={(e) => dropProps(e, 'new')}
					>
						<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"
							><path d="M12 5v14M5 12h14" /></svg
						>
						<span class="row-name">New collection</span>
					</button>
				</li>
			</ul>
		</nav>

		<main>
			<div class="bar">
				<h2>
					{#if activeCollection}<span class="chip" style="--c:{activeCollection.color}"></span>{/if}
					{title}
				</h2>
				<div class="sorts" role="group" aria-label="Sort by">
					{#each [['recent', 'Recent'], ['name', 'Name'], ['size', 'Most parts']] as const as [id, label] (id)}
						{#if !(id === 'recent' && view === 'examples')}
							<button
								type="button"
								aria-pressed={sort === id}
								onclick={() => (sort = id)}>{label}</button
							>
						{/if}
					{/each}
				</div>
			</div>

			{#if galleryStore.unavailable}
				<div class="note" role="status">
					<p>This browser won't let the gallery store anything, which usually means a private window.</p>
					<p>You can still open the examples. Use Export to keep your work as a file.</p>
				</div>
			{/if}
			{#if showLegacy}
				<div class="note legacy">
					<p>
						{galleryStore.legacyCount === 1
							? 'There is an older save in this browser that is not in the gallery yet.'
							: `There are ${galleryStore.legacyCount} older saves in this browser that are not in the gallery yet.`}
					</p>
					<button type="button" class="btn primary" onclick={() => void galleryStore.importLegacy()}>
						Bring in your old saves
					</button>
					<button type="button" class="btn" onclick={() => galleryStore.dismissLegacy()}>Not now</button>
				</div>
			{/if}

			{#if cards.length || showSaveSpot}
				<ul class="shelves" bind:this={gridEl} aria-label={title}>
					{#if showSaveSpot}
						<li>
							<button type="button" class="card spot" onclick={saveScene}>
								<span class="pic">
									<svg viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="1.6" stroke-dasharray="4 4" aria-hidden="true"
										><path d="M32 6L56 19V45L32 58L8 45V19Z" /><path d="M8 19L32 32L56 19M32 32V58" /></svg
									>
								</span>
								<span class="tag">Save this scene</span>
								<span class="meta">Not in the gallery yet</span>
							</button>
						</li>
					{/if}
					{#each cards as c, i (c.key)}
						{@const isOpen = !!c.prop && c.prop.id === galleryStore.currentPropId}
						<li
							class:selected={selected.has(c.key)}
							style="--i:{Math.min(i, 14)}"
							draggable={!!c.prop && renaming !== c.key}
							ondragstart={(e) => onCardDrag(e, c)}
							oncontextmenu={(e) => {
								e.preventDefault();
								cardMenu(e.clientX, e.clientY, c);
							}}
						>
							<button
								type="button"
								class="card"
								data-key={c.key}
								tabindex={c.key === tabKey ? 0 : -1}
								aria-pressed={selected.has(c.key)}
								aria-label={describe(c)}
								title={c.name}
								onclick={(e) => onCardClick(e, c)}
								ondblclick={() => void openCard(c)}
								onkeydown={(e) => onCardKey(e, c)}
							>
								<span class="pic">
									{#if c.thumbnail}
										<img src={c.thumbnail} alt="" draggable="false" />
									{:else}
										<svg class="waiting" viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"
											><path d="M32 6L56 19V45L32 58L8 45V19Z" /><path d="M8 19L32 32L56 19M32 32V58" /></svg
										>
									{/if}
								</span>
								<span class="tag" class:hidden={renaming === c.key}>{c.name}</span>
								<span class="meta">
									{#if isOpen}
										<b>{galleryStore.hasUnsavedChanges ? 'Open, not saved yet' : 'Open now'}</b>
									{:else}
										{count(c.parts, 'part')}{#if c.prop}, {ago(c.prop.updatedAt)}{/if}
									{/if}
									{#if c.prop && !activeCollection}
										{#each galleryStore.collections as k (k.id)}
											{#if c.prop.collectionIds.includes(k.id)}
												<span class="chip small" style="--c:{k.color}"></span>
											{/if}
										{/each}
									{/if}
								</span>
							</button>
							{#if renaming === c.key}
								<input
									class="rename tag-input"
									value={c.name}
									aria-label="Prop name"
									maxlength="80"
									{@attach takeFocus}
									onkeydown={(e) =>
										renameKeys(e, (v) => {
											if (v === null) renaming = null;
											else void finishRename(c.key, v);
											void tick().then(() => focusCard(c.key));
										})}
									onblur={(e) => void finishRename(c.key, e.currentTarget.value)}
								/>
							{/if}
							{#if c.prop}
								{@const p = c.prop}
								<button
									type="button"
									class="corner star"
									class:on={p.starred}
									tabindex={c.key === tabKey ? 0 : -1}
									aria-pressed={p.starred}
									aria-label={`Star ${p.name}`}
									onclick={() => void galleryStore.toggleStar([p.id])}>{@render star(p.starred)}</button
								>
							{/if}
							<button
								type="button"
								class="corner more"
								tabindex={c.key === tabKey ? 0 : -1}
								aria-label={`Options for ${c.name}`}
								aria-haspopup="menu"
								onclick={(e) => cardMenu(...below(e), c)}>{@render dots()}</button
							>
						</li>
					{/each}
				</ul>
			{:else if galleryStore.ready}
				<div class="empty">
					{#if query.trim()}
						<p>Nothing here is called "{query.trim()}".</p>
						<button type="button" class="btn" onclick={() => (query = '')}>Clear search</button>
					{:else if view === 'examples'}
						{#if loadingExamples}
							<p>Loading the examples…</p>
						{:else}
							<p>The examples could not be loaded. Check your connection.</p>
							<button type="button" class="btn" onclick={() => void loadExamples()}>Try again</button>
						{/if}
					{:else if view === 'starred'}
						<p>Star the props you reach for most and they will be here.</p>
					{:else if activeCollection}
						<p>Nothing in {activeCollection.name} yet. Drag props onto its name in the list to put them here.</p>
						<button type="button" class="btn" onclick={() => show('all')}>Show all props</button>
					{:else if view === 'unsorted' && galleryStore.props.length}
						<p>Every prop is in a collection.</p>
					{:else}
						<p>Your shelves are empty. Props you save will stand here.</p>
						<button type="button" class="btn" onclick={() => show('examples')}>Look at the examples</button>
					{/if}
				</div>
			{/if}
		</main>

		{#if chosen.length}
			<div class="actions" role="toolbar" aria-label="Actions for the selected props">
				<span class="picked" role="status">{chosen.length === 1 ? chosen[0].name : `${chosen.length} selected`}</span>
				{#if chosen.length === 1}
					<button type="button" class="btn primary" onclick={() => void openCard(chosen[0])}>
						{chosen[0].prop ? 'Open' : 'Open a copy'}
					</button>
				{/if}
				<button type="button" class="btn" onclick={() => void addCards(chosen)}>Add to this scene</button>
				{#if chosenIds.length}
					<button
						type="button"
						class="btn"
						aria-haspopup="menu"
						onclick={(e) => {
							const [x, y] = below(e);
							menu = { x, y, label: 'Collections', entries: sortEntries(chosenIds) };
						}}>Sort into…</button
					>
					<button type="button" class="btn" onclick={() => void copyCards(chosenIds)}>Duplicate</button>
					<button type="button" class="btn danger" onclick={() => void deleteCards(chosenIds)}>Delete</button>
				{/if}
				<button
					type="button"
					class="btn icon-only"
					aria-label="Clear selection"
					onclick={() => {
						selected = new Set();
						focusCard(tabKey);
					}}
				>
					<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"
						><path d="M6 6L18 18M18 6L6 18" /></svg
					>
				</button>
			</div>
		{/if}

		{#if menu}
			<GalleryMenu x={menu.x} y={menu.y} entries={menu.entries} label={menu.label} onclose={() => (menu = null)} />
		{/if}
	</div>
{/if}

<style>
	.gallery {
		--pic: 166px;
		--row: 246px;
		--plank-top: color-mix(in srgb, var(--accent-dim) 78%, var(--frame));
		--plank: color-mix(in srgb, var(--accent-dim) 42%, var(--frame));
		position: fixed;
		inset: 0;
		z-index: 45;
		display: grid;
		grid-template: 56px 1fr / 226px 1fr;
		grid-template-areas: 'head head' 'nav main';
		background: var(--well);
		color: var(--ink-0);
		font-family: var(--font-body);
		font-size: 13px;
		animation: arrive 0.16s ease-out;
	}
	.gallery:focus {
		outline: none;
	}
	@keyframes arrive {
		from {
			opacity: 0;
		}
	}
	h1,
	h2,
	p,
	ul {
		margin: 0;
		padding: 0;
	}
	ul {
		list-style: none;
	}
	button:focus-visible,
	input:focus-visible {
		outline: 2px solid var(--accent-hi);
		outline-offset: 1px;
	}

	/* ---- header ---- */
	header {
		grid-area: head;
		display: flex;
		align-items: center;
		gap: 16px;
		padding: 0 14px 0 20px;
		background: var(--frame);
		border-bottom: 1px solid var(--line);
	}
	h1 {
		width: 190px;
		flex: none;
		font-family: var(--font-disp);
		font-size: 19px;
		font-weight: 700;
		letter-spacing: -0.01em;
	}
	.search {
		display: flex;
		align-items: center;
		gap: 8px;
		flex: 0 1 320px;
		padding: 0 10px;
		height: 34px;
		background: var(--well);
		border: 1px solid var(--edge);
		border-radius: 17px;
		color: var(--ink-1);
	}
	.search:focus-within {
		border-color: var(--accent);
	}
	.search svg {
		width: 15px;
		height: 15px;
		flex: none;
	}
	.search input {
		flex: 1;
		min-width: 0;
		background: none;
		border: none;
		outline: none;
		color: var(--ink-0);
		font: inherit;
	}
	.search input::placeholder {
		color: var(--ink-1);
	}
	.search input::-webkit-search-cancel-button {
		filter: invert(0.7);
	}
	.header-actions {
		display: flex;
		align-items: center;
		gap: 8px;
		margin-left: auto;
		min-width: 0;
	}
	.header-actions .btn {
		max-width: 280px;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.busy {
		color: var(--accent-hi);
		font-size: 12px;
	}

	/* ---- list on the left ---- */
	nav {
		grid-area: nav;
		overflow-y: auto;
		padding: 14px 10px 24px;
		background: var(--frame);
		border-right: 1px solid var(--line);
	}
	nav h2 {
		padding: 20px 10px 7px;
		font-family: var(--font-disp);
		font-size: 13px;
		font-weight: 600;
		color: var(--ink-1);
	}
	.row {
		display: flex;
		align-items: center;
		gap: 9px;
		width: 100%;
		min-height: 32px;
		padding: 6px 10px;
		background: none;
		border: none;
		border-radius: 6px;
		color: var(--ink-1);
		font: inherit;
		text-align: left;
		cursor: pointer;
	}
	.row:hover:not(:disabled) {
		background: var(--control);
		color: var(--ink-0);
	}
	.row[aria-current] {
		background: var(--control-hi);
		color: var(--ink-0);
		font-weight: 600;
	}
	.row.over {
		background: color-mix(in srgb, var(--accent) 26%, var(--frame));
		color: var(--ink-0);
		box-shadow: inset 0 0 0 1.5px var(--accent-hi);
	}
	.row:disabled {
		opacity: 0.45;
		cursor: default;
	}
	.row svg {
		width: 13px;
		height: 13px;
		flex: none;
	}
	.row-name {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.row-count {
		font-family: var(--font-body);
	font-variant-numeric: tabular-nums;
		font-size: 11px;
		font-weight: 400;
		color: var(--ink-1);
	}
	.collection {
		position: relative;
	}
	.collection .more {
		position: absolute;
		top: 4px;
		right: 4px;
		opacity: 0;
	}
	.collection:hover .more,
	.collection:focus-within .more {
		opacity: 1;
	}
	.collection:hover .row-count,
	.collection:focus-within .row-count {
		visibility: hidden;
	}
	.line-before::before,
	.line-after::after {
		content: '';
		position: absolute;
		left: 8px;
		right: 8px;
		height: 2px;
		border-radius: 1px;
		background: var(--accent-hi);
		pointer-events: none;
	}
	.line-before::before {
		top: -1px;
	}
	.line-after::after {
		bottom: -1px;
	}
	/* A paper corner, like the coloured dot stuck on a museum label. */
	.chip {
		display: inline-block;
		width: 11px;
		height: 11px;
		flex: none;
		border-radius: 50%;
		background: var(--c);
	}
	.chip.small {
		width: 7px;
		height: 7px;
	}
	.more {
		display: grid;
		place-items: center;
		width: 24px;
		height: 24px;
		padding: 0;
		background: var(--control-hi);
		border: none;
		border-radius: 5px;
		color: var(--ink-1);
		cursor: pointer;
	}
	.more:hover {
		color: var(--ink-0);
	}
	.more svg {
		width: 15px;
		height: 15px;
	}
	.rename {
		width: 100%;
		height: 32px;
		padding: 0 9px;
		background: var(--ink-0);
		border: none;
		border-radius: 6px;
		color: var(--well);
		font: inherit;
		font-weight: 600;
		outline: 2px solid var(--accent-hi);
	}

	/* ---- shelves ---- */
	main {
		grid-area: main;
		overflow-y: auto;
		padding: 0 0 90px;
		scrollbar-gutter: stable;
	}
	.bar {
		position: sticky;
		top: 0;
		z-index: 3;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 16px;
		padding: 16px 26px 12px;
		background: linear-gradient(var(--well) 78%, transparent);
	}
	.bar h2 {
		display: flex;
		align-items: center;
		gap: 10px;
		min-width: 0;
		font-family: var(--font-disp);
		font-size: 22px;
		font-weight: 600;
		letter-spacing: -0.015em;
	}
	.sorts {
		display: flex;
		gap: 2px;
		flex: none;
	}
	.sorts button {
		padding: 6px 10px;
		background: none;
		border: none;
		border-radius: 6px;
		color: var(--ink-1);
		font: inherit;
		font-size: 12px;
		cursor: pointer;
	}
	.sorts button:hover {
		color: var(--ink-0);
	}
	.sorts button[aria-pressed='true'] {
		background: var(--control);
		color: var(--ink-0);
	}

	/* The planks belong to the wall, not to the cards: they run the full width
	   whether or not a row is full, and every card is cut to the same height so
	   its picture ends exactly where a plank begins. */
	.shelves {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(196px, 1fr));
		grid-auto-rows: var(--row);
		padding: 0 26px;
		background-image: repeating-linear-gradient(
			to bottom,
			transparent 0 var(--pic),
			var(--plank-top) var(--pic) calc(var(--pic) + 2px),
			var(--plank) calc(var(--pic) + 2px) calc(var(--pic) + 12px),
			rgba(0, 0, 0, 0.42) calc(var(--pic) + 12px),
			transparent calc(var(--pic) + 34px) var(--row)
		);
	}
	.shelves li {
		position: relative;
		min-width: 0;
	}
	.card {
		display: flex;
		flex-direction: column;
		align-items: center;
		width: 100%;
		height: calc(var(--row) - 8px);
		padding: 0 8px;
		background: none;
		border: none;
		border-radius: 8px;
		color: inherit;
		font: inherit;
		cursor: pointer;
	}
	.card:focus-visible {
		outline-offset: -2px;
	}
	.pic {
		position: relative;
		display: flex;
		align-items: flex-end;
		justify-content: center;
		width: 100%;
		height: var(--pic);
		flex: none;
	}
	/* Light on the wall behind whatever is being looked at. */
	.pic::before {
		content: '';
		position: absolute;
		inset: 4px 0 0;
		background: radial-gradient(closest-side, rgba(189, 178, 240, 0.2), transparent);
		opacity: 0;
		transition: opacity 0.18s;
	}
	.card:hover .pic::before,
	.selected .pic::before {
		opacity: 1;
	}
	.pic img {
		position: relative;
		max-width: 100%;
		height: calc(var(--pic) - 6px);
		object-fit: contain;
		object-position: bottom;
		transition: transform 0.2s cubic-bezier(0.2, 0.9, 0.3, 1.25);
		animation: set-down 0.32s cubic-bezier(0.25, 0.9, 0.35, 1.15) backwards;
		animation-delay: calc(var(--i) * 22ms);
	}
	.card:hover .pic img {
		transform: translateY(-7px);
	}
	@keyframes set-down {
		from {
			opacity: 0;
			transform: translateY(-16px);
		}
	}
	.pic > svg {
		position: relative;
		width: 74px;
		height: 74px;
		margin-bottom: 14px;
		color: var(--ink-2);
	}
	.waiting {
		opacity: 0.45;
	}
	/* Paper label slotted into the front of the plank. */
	.tag {
		position: relative;
		max-width: 100%;
		margin-top: 5px;
		padding: 4px 11px 5px;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		background: var(--ink-0);
		border-radius: 2px;
		box-shadow: 0 2px 5px rgba(0, 0, 0, 0.45);
		color: #1b1a18;
		font-size: 12.5px;
		font-weight: 600;
		transition: background 0.12s;
	}
	li:nth-child(5n + 2) .tag {
		transform: rotate(-0.8deg);
	}
	li:nth-child(7n + 4) .tag {
		transform: rotate(0.7deg);
	}
	.tag.hidden {
		visibility: hidden;
	}
	.selected .tag {
		background: var(--accent-hi);
	}
	.meta {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 5px;
		max-width: 100%;
		margin-top: 9px;
		color: var(--ink-1);
		font-size: 11.5px;
		white-space: nowrap;
	}
	.meta b {
		color: var(--accent-hi);
		font-weight: 600;
	}
	.tag-input {
		position: absolute;
		top: calc(var(--pic) + 3px);
		left: 10px;
		width: calc(100% - 20px);
		height: 28px;
		border-radius: 2px;
		text-align: center;
		font-size: 12.5px;
	}
	.spot {
		color: var(--ink-1);
	}
	.spot .tag {
		background: var(--well);
		box-shadow: inset 0 0 0 1px var(--accent-hi);
		color: var(--accent-hi);
	}
	.spot:hover .pic > svg {
		color: var(--accent-hi);
	}
	.corner {
		position: absolute;
		top: 8px;
		display: grid;
		place-items: center;
		width: 28px;
		height: 28px;
		padding: 0;
		background: color-mix(in srgb, var(--frame) 80%, transparent);
		border: none;
		border-radius: 6px;
		color: var(--ink-1);
		cursor: pointer;
		opacity: 0;
		transition: opacity 0.12s;
	}
	.corner svg {
		width: 16px;
		height: 16px;
	}
	.corner.star {
		left: 10px;
	}
	.corner.more {
		right: 10px;
	}
	.corner.on {
		opacity: 1;
		background: none;
		color: var(--accent-hi);
	}
	.corner:hover {
		color: var(--ink-0);
	}
	li:hover .corner,
	li:focus-within .corner,
	.selected .corner {
		opacity: 1;
	}
	:global(.gallery-drag-tag) {
		position: absolute;
		top: -100px;
		left: 0;
		max-width: 220px;
		padding: 5px 11px 6px;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		background: var(--accent-hi);
		border-radius: 2px;
		color: #1b1a18;
		font-size: 12.5px;
		font-weight: 600;
	}

	/* ---- messages ---- */
	.note {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px;
		margin: 4px 26px 18px;
		padding: 12px 14px;
		background: var(--control);
		border-radius: 8px;
		color: var(--ink-0);
		line-height: 1.5;
	}
	.legacy p {
		flex: 1 1 260px;
	}
	.empty {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 14px;
		max-width: 420px;
		padding: 30px 26px;
		color: var(--ink-1);
		font-size: 14px;
		line-height: 1.55;
	}

	/* ---- what to do with the picked cards ---- */
	.actions {
		position: absolute;
		bottom: 20px;
		left: calc(226px + (100% - 226px) / 2);
		z-index: 4;
		display: flex;
		align-items: center;
		gap: 6px;
		max-width: calc(100% - 226px - 32px);
		padding: 8px;
		transform: translateX(-50%);
		background: var(--control);
		border: 1px solid var(--line);
		border-radius: 11px;
		box-shadow: 0 14px 34px rgba(0, 0, 0, 0.5);
	}
	.picked {
		max-width: 200px;
		padding: 0 10px 0 8px;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-weight: 600;
	}
	.actions .btn {
		background: var(--control-hi);
	}
	.actions .btn.primary {
		background: var(--accent);
	}

	@media (max-width: 860px) {
		.gallery {
			grid-template-columns: 168px 1fr;
		}
		h1 {
			width: auto;
		}
		.actions {
			left: 50%;
			max-width: calc(100% - 24px);
			overflow-x: auto;
		}
	}
	@media (hover: none) {
		.corner,
		.collection .more {
			opacity: 1;
		}
		.collection .row-count {
			visibility: hidden;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.gallery,
		.pic img {
			animation: none;
		}
		.pic img,
		.pic::before,
		.tag,
		.corner {
			transition: none;
		}
		.card:hover .pic img {
			transform: none;
		}
	}
</style>
