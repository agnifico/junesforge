<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import { page } from '$app/stores';
	import '$lib/propsize/ui/theme.css';
	import { editorStore, PANEL_WIDTHS } from '$lib/propsize/core/editor.svelte';
	import { libraryStore } from '$lib/propsize/library/library-store.svelte';
	import { seedStarterScene } from '$lib/propsize/core/seed';
	import {
		scheduleAutosave,
		trackDocument,
		loadProjectFromJSON,
		autosaveInfo,
		loadAutosave
	} from '$lib/propsize/core/serialize';
	import { SceneEngine } from '$lib/propsize/core/scene-engine.svelte';
	import Topbar from '$lib/propsize/ui/Topbar.svelte';
	import LeftPanel from '$lib/propsize/ui/LeftPanel.svelte';
	import Viewport from '$lib/propsize/ui/Viewport.svelte';
	import Inspector from '$lib/propsize/ui/Inspector.svelte';
	import PanelEdge from '$lib/propsize/ui/PanelEdge.svelte';
	import ContextMenu from '$lib/propsize/ui/ContextMenu.svelte';
	import Gallery from '$lib/propsize/ui/Gallery.svelte';
	import Shortcuts from '$lib/propsize/ui/Shortcuts.svelte';
	import ExportModal from '$lib/propsize/ui/ExportModal.svelte';
	import Toast from '$lib/propsize/ui/Toast.svelte';
	import PromptModal from '$lib/propsize/ui/PromptModal.svelte';

	const engine = new SceneEngine();

	// My files needs more room than the object list, and a hidden panel gives its
	// width back to the viewport. On a small window neither takes over: the
	// width someone picked on a big one is kept, just not used in full.
	let leftMin = $derived(editorStore.leftTab === 'library' ? PANEL_WIDTHS.library : PANEL_WIDTHS.left.min);
	let leftWidth = $derived(Math.max(leftMin, editorStore.leftWidth));
	const column = (open: boolean, px: number) => (open ? `min(${px}px, max(270px, 36vw))` : '0px');
	let sizing = $state(false);

	/**
	 * The home page's hero/marquee link here with `?sample=<slug>` to open one
	 * of the bundled showcase models pre-loaded — same documents that drive
	 * the propsize-stage previews there, fetched from the static copy so the
	 * editor doesn't need its own bundled duplicate.
	 */
	async function loadSampleFromUrl(): Promise<boolean> {
		const slug = $page.url.searchParams.get('sample');
		if (!slug) return false;
		try {
			const res = await fetch(`/showcase/models/${slug}.json`);
			if (!res.ok) return false;
			const json = await res.text();
			const ok = loadProjectFromJSON(json);
			if (ok) {
				const name = (JSON.parse(json)?.name as string | undefined) ?? slug;
				editorStore.toast(`Loaded ${name} from the sample library`);
			}
			return ok;
		} catch (e) {
			console.error('Joratali: could not load sample', slug, e);
			return false;
		}
	}

	/** Reopen whatever was on screen last time. An autosave of an empty scene
	 *  isn't worth restoring over the starter scene. */
	function restoreAutosave(): boolean {
		const info = autosaveInfo();
		if (!info || info.nodes === 0) return false;
		const ok = loadAutosave();
		if (ok) editorStore.toast('Restored your last session');
		return ok;
	}

	onMount(() => {
		if (window.innerWidth <= 860) editorStore.leftPanelOpen = false;
		editorStore.loadRecentColors();
		// Preferences before the first render of the scene, so the saved
		// background colour doesn't flash the default first.
		editorStore.loadSettings();
		(async () => {
			const loadedSample = await loadSampleFromUrl();
			// Without this the last session was never brought back: the
			// starter scene went in instead and the autosave below
			// overwrote the real work with it ~1.5s later.
			if (!loadedSample && !restoreAutosave()) seedStarterScene();
			engine.requestSync();
			docReady = true;
		})();
	});

	// Library models can't be re-read without folder permission, so a restored
	// document may reference models we can't draw yet. Try a silent reconnect
	// first; whatever's still missing after that gets surfaced as a prompt
	// (see the banner in Library.svelte) rather than silent placeholder boxes.
	$effect(() => {
		const missing = engine.missingAssetIds();
		if (!missing.length) {
			libraryStore.missingCount = 0;
			return;
		}
		untrack(async () => {
			if (!libraryStore.connected) await libraryStore.trySilentReconnect();
			if (libraryStore.connected) await libraryStore.restoreMissing(engine);
			else libraryStore.refreshMissingCount(engine);
			const n = libraryStore.missingCount;
			if (n > 0) {
				editorStore.toast(
					`${n} model${n === 1 ? ' needs' : 's need'} the folder reconnected — open Model library`
				);
			}
		});
	});

	// Debounced autosave: trackDocument() reads every node/material/asset, so
	// any edit anywhere reschedules the save. Held until the first document
	// is in, so a slow sample fetch can't autosave the empty scene over the
	// last session.
	let docReady = $state(false);
	$effect(() => {
		if (!docReady) return;
		trackDocument();
		scheduleAutosave();
	});
</script>

<svelte:head>
	<title>Joratali Editor</title>
	<!-- theme.css styles the whole editor in Space Grotesk / Inter / JetBrains Mono.
	     None of those are in app.html's global font link, so without this the editor
	     only rendered correctly when you arrived here via a client-side nav from
	     /joratali (which leaves its own font <link> in the head) — a direct load or
	     a refresh fell back to system fonts and looked broken. -->
	<link rel="preconnect" href="https://fonts.googleapis.com" />
	<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin="anonymous" />
	<link
		href="https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@400;500;600;700&family=Inter:wght@400;500;600&family=JetBrains+Mono:wght@400;500&display=swap"
		rel="stylesheet"
	/>
</svelte:head>

{#snippet list(side: 'left' | 'right')}
	{#if editorStore.leftPanelOpen}
		<LeftPanel {engine} />
		<PanelEdge
			area="hier"
			{side}
			label="Width of the object list"
			value={leftWidth}
			min={leftMin}
			max={PANEL_WIDTHS.left.max}
			onresize={(w) => (editorStore.leftWidth = w)}
			onreset={() => (editorStore.leftWidth = PANEL_WIDTHS.left.start)}
			ondone={() => editorStore.persistSettings()}
			bind:sizing
		/>
	{/if}
{/snippet}
{#snippet properties(side: 'left' | 'right')}
	{#if editorStore.rightPanelOpen}
		<Inspector {engine} />
		<PanelEdge
			area="inspect"
			{side}
			label="Width of the properties"
			value={editorStore.rightWidth}
			min={PANEL_WIDTHS.right.min}
			max={PANEL_WIDTHS.right.max}
			onresize={(w) => (editorStore.rightWidth = w)}
			onreset={() => (editorStore.rightWidth = PANEL_WIDTHS.right.start)}
			ondone={() => editorStore.persistSettings()}
			bind:sizing
		/>
	{/if}
{/snippet}

<div class="propsize-shell">
	<div
		class="propsize-app"
		class:swapped={editorStore.panelsSwapped}
		class:sizing
		style="--left-w:{column(editorStore.leftPanelOpen, leftWidth)}; --right-w:{column(editorStore.rightPanelOpen, editorStore.rightWidth)};"
	>
		<Topbar {engine} />
		<!-- In the order they appear on screen, so Tab goes left to right too. -->
		{#if editorStore.panelsSwapped}{@render properties('left')}{:else}{@render list('left')}{/if}
		<Viewport {engine} />
		{#if editorStore.panelsSwapped}{@render list('right')}{:else}{@render properties('right')}{/if}
	</div>
	<Gallery {engine} />
	<ExportModal {engine} />
	<Shortcuts />
	<ContextMenu {engine} />
	<Toast />
	<PromptModal />
</div>

<style>
	.propsize-shell {
		margin: 0;
		padding: 0;
	}
</style>
