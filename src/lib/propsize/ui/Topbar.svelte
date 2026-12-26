<script lang="ts">
	import { docStore } from '$lib/propsize/core/document.svelte';
	import { editorStore } from '$lib/propsize/core/editor.svelte';
	import { PRIMITIVE_TYPES, GEO_DEFS } from '$lib/propsize/core/geometry';
	import { ICONS, TOOLBAR_ICONS } from '$lib/propsize/core/icons';
	import { loadProjectFromJSON, lastLoadRepairs } from '$lib/propsize/core/serialize';
	import { galleryStore } from '$lib/propsize/core/gallery-store.svelte';
	import { TOOL_ICONS } from '$lib/propsize/core/icons';
	import { keymap } from '$lib/propsize/core/keymap.svelte';
	import FileName from './FileName.svelte';
	import HomeLink from './HomeLink.svelte';
	import SessionMenu from './SessionMenu.svelte';
	import SettingsPanel from './SettingsPanel.svelte';
	import type { PrimitiveType } from '$lib/propsize/core/types';
	import type { SceneEngine } from '$lib/propsize/core/scene-engine.svelte';

	let { engine }: { engine: SceneEngine } = $props();

	let fileInputEl: HTMLInputElement;

	// ---- shape tray ---------------------------------------------------------
	// Only the first few shapes sit in the bar; the rest live in a panel that
	// opens on hover. It opens at full size rather than growing into place —
	// an expanding strip means the thing you're aiming at keeps moving, which
	// is what makes hover menus feel flickery. A short grace period on the way
	// out covers the diagonal path from the button to the panel.
	const quickTypes: PrimitiveType[] = ['box', 'cylinder', 'sphere', 'cone', 'torus', 'plane'];

	let shapesOpen = $state(false);
	let shapesPinned = $state(false);
	let shapesPos = $state({ top: 0, left: 0 });
	let closeTimer: ReturnType<typeof setTimeout> | null = null;

	function cancelClose() {
		if (closeTimer) clearTimeout(closeTimer);
		closeTimer = null;
	}
	function openShapes(e: MouseEvent) {
		// Anchored to the tray, not the button inside it, so the panel's left
		// edge lines up with the tray — and so with the left panel below.
		const el = e.currentTarget as HTMLElement;
		const r = (el.closest('.tray') ?? el).getBoundingClientRect();
		// Sits flush against the tray; the panel's own padding forms the gap,
		// so there's no dead strip in between to fall through.
		shapesPos = { top: r.bottom, left: Math.min(r.left, window.innerWidth - 530) };
		cancelClose();
		shapesOpen = true;
	}
	function scheduleClose() {
		if (shapesPinned) return;
		cancelClose();
		closeTimer = setTimeout(() => (shapesOpen = false), 180);
	}
	function closeShapes() {
		cancelClose();
		shapesOpen = false;
		shapesPinned = false;
	}
	function onShapesClick(e: MouseEvent) {
		if (shapesPinned) {
			closeShapes();
			return;
		}
		openShapes(e);
		shapesPinned = true;
	}
	/** One click places the shape and dismisses the panel. */
	function pickShape(type: (typeof PRIMITIVE_TYPES)[number]) {
		engine.addPrimitive(type);
		closeShapes();
	}

	// The popovers can't live inside .tbar-actions — that strip scrolls
	// horizontally, which would clip them. They're rendered outside it and
	// pinned to the button they belong to instead.
	let popPos = $state({ top: 0, left: 0, tail: 0 });

	/** Only one popover at a time, and clicking outside closes it. */
	function toggle(which: 'session' | 'settings', e: MouseEvent) {
		const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
		const left = Math.max(8, Math.min(r.left, window.innerWidth - 308));
		popPos = { top: r.bottom + 8, left, tail: r.left + r.width / 2 - left - 5 };
		const opening = which === 'session' ? !editorStore.sessionOpen : !editorStore.settingsOpen;
		editorStore.sessionOpen = which === 'session' && opening;
		editorStore.settingsOpen = which === 'settings' && opening;
	}
	/** What the title says: saved, changed since, or never kept. */
	let kept = $derived(!galleryStore.current ? 'Not saved' : galleryStore.hasUnsavedChanges ? 'Changed' : 'Saved');

	function closePopovers() {
		editorStore.sessionOpen = false;
		editorStore.settingsOpen = false;
	}

	function onImportChange(e: Event) {
		const input = e.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		input.value = '';
		if (!file) return;
		const reader = new FileReader();
		reader.onload = () => {
			if (loadProjectFromJSON(String(reader.result))) {
				engine.resetSceneObjects();
				const repairs = lastLoadRepairs();
				editorStore.toast(
					repairs.length ? `Project opened. ${repairs.join(', ')}` : 'Project opened'
				);
			} else {
				editorStore.toast('Could not read that file');
			}
		};
		reader.readAsText(file);
	}
</script>

<svelte:window
	onkeydown={(e) => {
		if (e.key === 'Escape' && (editorStore.sessionOpen || editorStore.settingsOpen || shapesOpen)) {
			closePopovers();
			closeShapes();
			e.stopImmediatePropagation();
		}
	}}
/>

{#snippet panel(side: 'left' | 'right')}
	{@const key = (side === 'left') === editorStore.panelsSwapped ? 'rightPanelOpen' : 'leftPanelOpen'}
	{@const label = key === 'leftPanelOpen' ? 'Show the object list' : 'Show properties'}
	<button class="btn icon-only panel-toggle" title={label} aria-label={label} aria-pressed={editorStore[key]} onclick={() => (editorStore[key] = !editorStore[key])}>
		<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"
			><rect x="3" y="4" width="18" height="16" rx="2" /><path d={side === 'left' ? 'M9 4v16' : 'M15 4v16'} />{#if editorStore[key]}<rect x={side === 'left' ? 3 : 15} y="4" width="6" height="16" fill="currentColor" stroke="none" />{/if}</svg
		>
	</button>
{/snippet}

<div id="topbar">
	<div class="brand">
		<HomeLink />
		<div class="file">
			<FileName />
			<button type="button" class="status" aria-expanded={editorStore.sessionOpen} title="Save and open" onclick={(e) => toggle('session', e)}>
				<span class:kept={kept === 'Saved'}>{kept}</span>
				<svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m3 4.5 3 3 3-3" /></svg>
			</button>
		</div>
	</div>

	<div class="tray">
		{#each quickTypes as type (type)}
			<button
				type="button"
				class="tray-btn"
				title="Add {GEO_DEFS[type].label.toLowerCase()}"
				aria-label="Add {GEO_DEFS[type].label.toLowerCase()}"
				onclick={() => engine.addPrimitive(type)}
			>
				{@html GEO_DEFS[type].icon}
			</button>
		{/each}
		<button
			type="button"
			class="tray-btn tray-more"
			class:active={shapesOpen}
			aria-expanded={shapesOpen}
			onmouseenter={openShapes}
			onmouseleave={scheduleClose}
			onclick={onShapesClick}
		>
			All shapes
		</button>
		<div class="sep"></div>
		<button
			type="button"
			class="tray-btn"
			title="Add an empty group"
			aria-label="Add an empty group"
			onclick={() => engine.addGroup()}
		>
			{@html ICONS.group}
		</button>
	</div>

	<div class="tbar-actions">
		<button
			class="btn icon-only"
			title={keymap.title('Undo', 'edit.undo')}
			aria-label="Undo"
			disabled={!docStore.canUndo}
			onclick={() => engine.undo()}
		>
			<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"
				><path d="M9 14L4 9l5-5" /><path d="M4 9h10a6 6 0 0 1 0 12h-2.5" /></svg
			>
		</button>
		<button
			class="btn icon-only"
			title={keymap.title('Redo', 'edit.redo')}
			aria-label="Redo"
			disabled={!docStore.canRedo}
			onclick={() => engine.redo()}
		>
			<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"
				><path d="M15 14l5-5-5-5" /><path d="M20 9H10a6 6 0 0 0 0 12h2.5" /></svg
			>
		</button>
		<div class="sep"></div>
		<!-- Each button sits on the same side as the panel it shows. -->
		{@render panel('left')}
		{@render panel('right')}
		<button class="btn icon-only" title={keymap.title('Shortcuts', 'app.shortcuts')} aria-label="Shortcuts" onclick={() => (editorStore.shortcutsOpen = true)}>?</button>
		<button
			class="btn icon-only"
			class:active={editorStore.settingsOpen}
			title="Settings"
			aria-label="Settings"
			aria-expanded={editorStore.settingsOpen}
			onclick={(e) => toggle('settings', e)}
		>
			{@html TOOLBAR_ICONS.settings}
		</button>

		{#if editorStore.showImportJson}
			<button class="btn" onclick={() => fileInputEl.click()}>Open project file</button>
		{/if}
		<input
			type="file"
			accept="application/json"
			bind:this={fileInputEl}
			onchange={onImportChange}
			style="display:none;"
		/>
		<div class="sep"></div>
		<button class="btn" title={keymap.title('Your saved props', 'app.gallery')} onclick={() => (editorStore.galleryOpen = true)}>{@html TOOL_ICONS.gallery}Gallery</button>
		<button class="btn primary" title={keymap.title('Export', 'app.export')} onclick={() => (editorStore.exportOpen = true)}>Export</button>
	</div>
</div>

{#if shapesOpen}
	<!-- Rendered outside the topbar so neither strip can clip it. -->
	<div
		class="shape-layer"
		style="top:{shapesPos.top}px; left:{shapesPos.left}px;"
		role="presentation"
		onmouseenter={cancelClose}
		onmouseleave={scheduleClose}
	>
		<div class="shape-panel">
			<div class="shape-grid">
				{#each PRIMITIVE_TYPES as type (type)}
					<button class="shape-cell" onclick={() => pickShape(type)}>
						{@html GEO_DEFS[type].icon}
						<span>{GEO_DEFS[type].label}</span>
					</button>
				{/each}
				<button
					class="shape-cell"
					onclick={() => {
						engine.addGroup();
						closeShapes();
					}}
				>
					{@html ICONS.group}
					<span>Group</span>
				</button>
			</div>
		</div>
	</div>
	{#if shapesPinned}
		<div class="pop-scrim" role="presentation" onclick={closeShapes}></div>
	{/if}
{/if}

{#if editorStore.sessionOpen || editorStore.settingsOpen}
	<!-- Catches the next click anywhere else, the way any menu does. -->
	<div class="pop-scrim" role="presentation" onclick={closePopovers}></div>
	<div class="pop-layer" style="top:{popPos.top}px; left:{popPos.left}px; --tail:{popPos.tail}px;">
		{#if editorStore.sessionOpen}
			<SessionMenu {engine} />
		{:else}
			<SettingsPanel {engine} />
		{/if}
	</div>
{/if}

<style>
	.file {
		flex: 1;
		min-width: 130px;
		display: grid;
		justify-items: start;
		margin-right: 12px;
	}
	.file > :global(.rename) {
		width: 100%;
	}
	.status {
		display: flex;
		align-items: center;
		gap: 3px;
		height: 18px;
		padding: 0 4px 0 8px;
		background: none;
		border: 0;
		border-radius: 5px;
		color: var(--accent-hi);
		font: 400 11.5px/1.2 var(--font-body);
		letter-spacing: 0;
		cursor: pointer;
	}
	.status:hover,
	.status[aria-expanded='true'] {
		background: var(--control);
	}
	.status .kept {
		color: var(--ink-1);
	}
	.status svg {
		width: 11px;
		height: 11px;
		color: var(--ink-1);
	}
	.panel-toggle[aria-pressed='true'] {
		color: var(--accent-hi);
	}
	.panel-toggle[aria-pressed='false'] {
		color: var(--ink-2);
	}
	button:focus-visible {
		outline: 2px solid var(--accent-hi);
		outline-offset: 1px;
	}
</style>
