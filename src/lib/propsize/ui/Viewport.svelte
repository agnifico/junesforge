<script lang="ts">
	import { onMount, onDestroy } from 'svelte';
	import { docStore } from '$lib/propsize/core/document.svelte';
	import { editorStore } from '$lib/propsize/core/editor.svelte';
	import { runAction } from '$lib/propsize/core/commands';
	import { TOOLBAR_ICONS, TOOL_ICONS } from '$lib/propsize/core/icons';
	import { chordOf, keymap, type ActionId } from '$lib/propsize/core/keymap.svelte';
	import { importFilesAsSiblings, buildSiblingResolver } from '$lib/propsize/import/local-import';
	import { SUPPORTED_MODEL_LABEL } from '$lib/propsize/import/loaders';
	import { finalizeImport } from '$lib/propsize/import/import-flow';
	import type { SceneEngine } from '$lib/propsize/core/scene-engine.svelte';
	import type { Asset } from '$lib/propsize/core/types';
	import Dock from './Dock.svelte';

	let { engine }: { engine: SceneEngine } = $props();

	let holderEl: HTMLDivElement;
	const VIEWS: { id: ActionId; label: string; icon: string }[] = [
		{ id: 'view.front', label: 'From the front', icon: TOOL_ICONS.viewFront },
		{ id: 'view.right', label: 'From the side', icon: TOOL_ICONS.viewRight },
		{ id: 'view.top', label: 'From above', icon: TOOL_ICONS.viewTop },
		{ id: 'view.corner', label: 'From a corner', icon: TOOL_ICONS.viewCorner }
	];
	let dragDepth = $state(0); // nested dragenter/leave pairs, so the hint doesn't flicker
	let dropActive = $derived(dragDepth > 0);

	function onDragEnter(e: DragEvent) {
		if (!e.dataTransfer?.types.includes('Files')) return;
		e.preventDefault();
		dragDepth++;
	}
	function onDragOver(e: DragEvent) {
		if (!e.dataTransfer?.types.includes('Files')) return;
		e.preventDefault();
		e.dataTransfer.dropEffect = 'copy';
	}
	function onDragLeave(e: DragEvent) {
		if (!e.dataTransfer?.types.includes('Files')) return;
		dragDepth = Math.max(0, dragDepth - 1);
	}
	async function onDrop(e: DragEvent) {
		if (!e.dataTransfer?.types.includes('Files')) return;
		e.preventDefault();
		dragDepth = 0;
		if (editorStore.isolatedId) {
			editorStore.toast('Press Esc to finish editing points first');
			return;
		}
		const files = Array.from(e.dataTransfer.files ?? []);
		if (!files.length) return;
		editorStore.toast(`Importing ${files.length > 1 ? files.length + ' files' : files[0].name}…`);
		try {
			const resolver = buildSiblingResolver(files);
			const results = await importFilesAsSiblings(files);
			if (!results.length) {
				editorStore.toast(`Drop a model file (${SUPPORTED_MODEL_LABEL})`);
				return;
			}
			for (const r of results) {
				const decision = await finalizeImport(r, r.file, resolver);
				const meta = {
					name: r.file.name.replace(/\.[^.]+$/, ''),
					format: (r.file.name.split('.').pop()?.toLowerCase() ?? 'glb') as Asset['format'],
					source: { type: 'embedded', dataUrl: r.dataUrl } as const
				};
				if (decision.split) {
					engine.addImportedObjectSplit(decision.result.object, decision.parts, { ...meta, stats: decision.result.stats });
				} else {
					engine.addImportedObject(decision.result.object, { ...meta, stats: decision.result.stats });
				}
				if (decision.result.warnings.length) editorStore.toast(decision.result.warnings[0]);
			}
		} catch (err) {
			console.error(err);
			// loaders.ts turns three's internal failures into something
			// actionable; show that rather than "see console".
			editorStore.toast(err instanceof Error ? err.message : 'Import failed');
		}
	}

	// ---- keyboard ------------------------------------------------------------------
	/** A field that takes text. Sliders and tick boxes don't count, so a
	 *  shortcut still works right after you've dragged one. */
	function typingIn(el: Element | null): HTMLElement | null {
		if (el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) return el;
		if (el instanceof HTMLInputElement) return /^(range|checkbox|radio|color|button|file)$/.test(el.type) ? null : el;
		return el instanceof HTMLElement && el.isContentEditable ? el : null;
	}
	const CAMERA: Partial<Record<ActionId, string>> = { 'cam.forward': 'w', 'cam.back': 's', 'cam.left': 'a', 'cam.right': 'd' };
	/** Which physical key is holding which camera direction or tool, so letting
	 *  go works even if Shift changed in between. */
	const held = new Map<string, string>();

	function letGo() {
		held.clear();
		engine.heldKeys.clear();
		engine.pointsHeld = false;
	}
	function onKeyup(e: KeyboardEvent) {
		// macOS never reports a letter coming up while Cmd is down, so Cmd
		// itself coming up has to clear everything.
		if (e.key === 'Meta') return letGo();
		if (e.key === 'Shift') engine.heldKeys.delete('shift');
		const what = held.get(e.code);
		if (!what) return;
		held.delete(e.code);
		if (what === 'corners') engine.pointsHeld = false;
		else engine.heldKeys.delete(what);
	}
	function onKeydown(e: KeyboardEvent) {
		if (e.defaultPrevented || editorStore.blocked) return;
		if (e.key === 'Shift') {
			engine.heldKeys.add('shift');
			return;
		}
		const chord = chordOf(e);
		if (!chord) return;
		const inMesh = !!editorStore.isolatedId;
		let id = keymap.find(chord, inMesh);
		// Shift turns the camera instead of sliding it, so it isn't part of the key.
		if (!id && chord.startsWith('shift+')) {
			const bare = keymap.find(chord.slice(6), inMesh);
			if (bare && CAMERA[bare]) id = bare;
		}

		const field = typingIn(document.activeElement);
		if (field) {
			// Undo belongs to the text while you're typing, and to the scene once
			// you've committed the number.
			const idle = field.dataset.idle !== undefined;
			if (!(id === 'app.save' || id === 'app.export' || (idle && (id === 'edit.undo' || id === 'edit.redo')))) return;
		}

		if (!id) {
			const slider = document.activeElement instanceof HTMLInputElement || document.activeElement?.closest('[role=radiogroup],[role=tablist]');
			if (e.key.startsWith('Arrow') && !inMesh && !slider && !e.metaKey && !e.ctrlKey && !e.altKey) engine.nudgeByKey(e);
			return;
		}
		// Tab has to keep moving focus for anyone driving the panels by keyboard.
		if (chord === 'tab' && !inMesh && (!docStore.selectedIds.length || document.activeElement?.matches(':focus-visible'))) return;

		const cam = CAMERA[id];
		if (cam || id === 'hold.corners') {
			e.preventDefault();
			held.set(e.code, cam ?? 'corners');
			if (cam) engine.heldKeys.add(cam);
			else engine.pointsHeld = true;
			return;
		}
		if (runAction(id, engine)) e.preventDefault();
	}

	onMount(() => {
		keymap.load();
		engine.mount(holderEl);
		engine.onContextMenu = (x, y) => {
			editorStore.contextMenu = { x, y };
		};
		engine.requestSync();
		window.addEventListener('keydown', onKeydown);
		window.addEventListener('keyup', onKeyup);
		window.addEventListener('blur', letGo);
	});
	onDestroy(() => {
		window.removeEventListener('keydown', onKeydown);
		window.removeEventListener('keyup', onKeyup);
		window.removeEventListener('blur', letGo);
		engine.dispose();
	});
</script>

<div
	id="view"
	role="application"
	aria-label="3D viewport"
	ondragenter={onDragEnter}
	ondragover={onDragOver}
	ondragleave={onDragLeave}
	ondrop={onDrop}
>
	<div id="canvas-holder" bind:this={holderEl}></div>
	{#if dropActive}
		<div class="drop-hint">Drop a model ({SUPPORTED_MODEL_LABEL}) to add it to the scene</div>
	{/if}

	{#if editorStore.isolatedId}
		<div class="editing" role="status">
			<span>Editing the points of <b>{docStore.node(editorStore.isolatedId)?.name ?? 'object'}</b></span>
			<button type="button" class="btn primary sm" title={keymap.title('Back to the scene', 'mesh.toggle')} onclick={() => engine.exitIsolation()}>Done</button>
		</div>
	{/if}

	<div class="views" role="toolbar" aria-label="View">
		{#each VIEWS as v (v.id)}
			<button type="button" title={keymap.title(v.label, v.id)} aria-label={v.label} onclick={() => runAction(v.id, engine)}>{@html v.icon}</button>
		{/each}
		<button type="button" title={keymap.title(docStore.selectedIds.length ? 'Zoom to selection' : 'Zoom to fit', 'view.frame')} aria-label="Zoom to selection" onclick={() => engine.focusOnSelection()}>{@html TOOLBAR_ICONS.focus}</button>
		<button type="button" title="Show the floor grid" aria-label="Floor grid" aria-pressed={editorStore.showGrid} onclick={() => engine.toggleGrid()}>{@html TOOLBAR_ICONS.grid}</button>
		<button type="button" title="See through to the wireframe" aria-label="Wireframe" aria-pressed={editorStore.wireAll} onclick={() => engine.toggleWire()}>{@html TOOLBAR_ICONS.wire}</button>
	</div>

	{#each engine.guideLabels as g, i (i)}
		<span class="gap" style="left:{g.x}px;top:{g.y}px">{g.text}</span>
	{/each}
	{#if engine.dragReadout}
		<output class="tape" style="left:{engine.dragReadout.x}px;top:{engine.dragReadout.y}px">{engine.dragReadout.text}</output>
	{/if}

	{#if editorStore.marquee}
		<div
			class="marquee"
			style="left:{editorStore.marquee.x}px;top:{editorStore.marquee.y}px;width:{editorStore.marquee.w}px;height:{editorStore.marquee.h}px"
		></div>
	{/if}

	<Dock {engine} />
</div>

<style>
	.editing {
		position: absolute;
		top: 12px;
		left: 50%;
		transform: translateX(-50%);
		z-index: 2;
		display: flex;
		align-items: center;
		gap: 14px;
		padding: 7px 7px 7px 14px;
		background: var(--bg-1);
		border: 1px solid var(--brass-dim);
		border-radius: 9px;
		font-size: 13px;
		white-space: nowrap;
	}
	.editing b {
		font-weight: 600;
	}
	.views {
		position: absolute;
		top: 12px;
		right: 12px;
		z-index: 2;
		display: flex;
		padding: 3px;
		background: var(--bg-1);
		border: 1px solid var(--line);
		border-radius: 8px;
	}
	.views button {
		display: grid;
		place-items: center;
		width: 28px;
		height: 28px;
		padding: 0;
		background: none;
		border: 0;
		border-radius: 5px;
		color: var(--ink-1);
		cursor: pointer;
	}
	.views button :global(svg) {
		width: 17px;
		height: 17px;
	}
	.views button:hover {
		color: var(--ink-0);
		background: var(--bg-2);
	}
	.views button[aria-pressed='true'] {
		color: var(--brass-hi);
	}
	.views button:focus-visible {
		outline: 2px solid var(--brass-hi);
		outline-offset: -2px;
	}
	/* A bit of tape measure pulled out beside the cursor. */
	.tape {
		position: absolute;
		z-index: 4;
		padding: 5px 9px 9px;
		translate: 18px 18px;
		border-radius: 2px;
		background:
			repeating-linear-gradient(90deg, #201a10 0 1px, transparent 1px 25px) left bottom / 100% 7px no-repeat,
			repeating-linear-gradient(90deg, #201a10 0 1px, transparent 1px 5px) left bottom / 100% 4px no-repeat,
			#f3c64f;
		box-shadow: 0 4px 12px rgba(0, 0, 0, 0.45);
		color: #201a10;
		font: 600 12.5px/1.2 var(--font-body);
		font-variant-numeric: tabular-nums;
		white-space: pre;
		pointer-events: none;
	}
	.gap {
		position: absolute;
		z-index: 3;
		translate: -50% -50%;
		padding: 2px 6px;
		border-radius: 3px;
		background: #ffe9c7;
		color: #201a10;
		font: 600 11.5px/1.3 var(--font-body);
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
		pointer-events: none;
	}
</style>
