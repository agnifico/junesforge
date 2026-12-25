<script lang="ts">
	/**
	 * The tools, along the bottom of the view. Every button keeps its place
	 * whatever is selected; ones that don't apply yet are dimmed, and their
	 * tooltip says what they need.
	 */
	import { untrack } from 'svelte';
	import { docStore } from '$lib/propsize/core/document.svelte';
	import { editorStore, type Axis, type GizmoMode, type RepeatHow } from '$lib/propsize/core/editor.svelte';
	import { runAction } from '$lib/propsize/core/commands';
	import { TOOLBAR_ICONS, TOOL_ICONS } from '$lib/propsize/core/icons';
	import { keymap, showChord, type ActionId } from '$lib/propsize/core/keymap.svelte';
	import type { SceneEngine } from '$lib/propsize/core/scene-engine.svelte';
	import type { AttachKind } from '$lib/propsize/core/attach';
	import { MARK_COLOR } from '$lib/propsize/core/guides-view';
	import ToolMenu from './ToolMenu.svelte';
	import FieldSegmented from './fields/FieldSegmented.svelte';
	import NumberField from './fields/NumberField.svelte';

	let { engine }: { engine: SceneEngine } = $props();

	type Tool = { id: ActionId; label: string; icon: string; tip: string; on?: boolean; off?: boolean };

	let count = $derived(docStore.selectionRoots().length);
	const mode = (m: GizmoMode) => editorStore.gizmoMode === m;

	let groups = $derived.by((): Tool[][] => {
		if (editorStore.isolatedId)
			return [
				[
					{ id: 'mesh.vertex', label: 'Points', icon: TOOL_ICONS.vertex, tip: 'Pick points', on: editorStore.editSelectMode === 'vertex' },
					{ id: 'mesh.edge', label: 'Edges', icon: TOOL_ICONS.edge, tip: 'Pick edges', on: editorStore.editSelectMode === 'edge' },
					{ id: 'mesh.face', label: 'Faces', icon: TOOL_ICONS.face, tip: 'Pick faces', on: editorStore.editSelectMode === 'face' }
				],
				[
					{ id: 'mesh.extrude', label: 'Pull out', icon: TOOL_ICONS.extrude, tip: 'Pull the picked faces out' },
					{ id: 'mesh.inset', label: 'Inset', icon: TOOL_ICONS.inset, tip: 'Make a smaller face inside each picked face' },
					{ id: 'mesh.cut', label: 'Cut', icon: TOOL_ICONS.cut, tip: 'Cut a loop across the picked edge' },
					{ id: 'mesh.bevel', label: 'Bevel', icon: TOOL_ICONS.bevel, tip: 'Take the corner off the picked edges' },
					{ id: 'mesh.merge', label: 'Merge', icon: TOOL_ICONS.merge, tip: 'Merge the picked points into one' },
					{ id: 'edit.delete', label: 'Delete', icon: TOOLBAR_ICONS.delBtn, tip: 'Delete what is picked' }
				],
				[{ id: 'mesh.falloff', label: 'Soft', icon: TOOL_ICONS.soft, tip: 'Nearby points follow, less the further they are', on: editorStore.modelProportional }]
			];
		return [
			[
				{ id: 'tool.move', label: 'Move', icon: TOOL_ICONS.move, tip: 'Move', on: mode('translate') },
				{ id: 'tool.rotate', label: 'Rotate', icon: TOOL_ICONS.rotate, tip: 'Rotate', on: mode('rotate') },
				{ id: 'tool.resize', label: 'Resize', icon: TOOL_ICONS.resize, tip: 'Resize', on: mode('scale') },
				{
					id: 'tool.corners',
					label: 'Attach',
					icon: TOOL_ICONS.attach,
					tip: `Put a corner, edge or face on another object. Hold ${keymap.hint('hold.corners') || 'its key'} to borrow this for one move`,
					on: mode('points')
				}
			],
			[
				{ id: 'place.smart', label: 'Snap', icon: TOOL_ICONS.magnet, tip: 'Line up with other objects while dragging', on: editorStore.smartSnap },
				{ id: 'place.grid', label: `Grid ${editorStore.snapStep}`, icon: TOOLBAR_ICONS.grid, tip: `Move in steps of ${editorStore.snapStep}, turn in steps of ${editorStore.snapAngle}°`, on: editorStore.snapEnabled }
			],
			[
				{ id: 'edit.duplicate', label: 'Copy', icon: TOOLBAR_ICONS.dupBtn, tip: count ? 'Copy. Move the copy and press again to repeat the same step' : 'Select something to copy', off: !count },
				{ id: 'edit.linked', label: 'Linked', icon: TOOLBAR_ICONS.linkBtn, tip: count ? 'Linked copy. Change one and the others follow' : 'Select something to copy', off: !count }
			]
		];
	});
	const DROPS = [
		{ id: 'drop', action: 'place.drop', label: 'Drop', icon: TOOLBAR_ICONS.dropBtn, tip: 'Drop onto whatever is below' },
		{ id: 'flat', action: 'place.flat', label: 'Lay flat', icon: TOOL_ICONS.flat, tip: 'Turn it the least it takes to rest on a flat side, then drop it' }
	] as const;
	let drop = $derived(DROPS.find((d) => d.id === editorStore.dropWay)!);
	function useDrop(id: string) {
		editorStore.dropWay = id as 'drop' | 'flat';
		editorStore.persistSettings();
		if (!count) return editorStore.toast('Select something to drop');
		runAction(DROPS.find((d) => d.id === id)!.action, engine);
	}

	const KINDS: { kind: AttachKind; label: string; mark: string }[] = [
		{ kind: 'corner', label: 'Corners', mark: 'M3 3h10v10H3z' },
		{ kind: 'edge', label: 'Edges', mark: 'M8 2.5 14 13H2z' },
		{ kind: 'face', label: 'Faces', mark: 'M8 2.5a5.5 5.5 0 1 1 0 11 5.5 5.5 0 0 1 0-11z' }
	];

	const mac = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform);
	const cmd = showChord('mod'), alt = mac ? '⌥' : 'Alt', shift = mac ? '⇧' : 'Shift';
	let tip = $derived.by(() => {
		if (!editorStore.showShortcutStrip || editorStore.repeat.open) return '';
		if (editorStore.isolatedId) return 'Click to pick, Shift-click to pick more, drag to move them';
		if (!count && editorStore.gizmoMode !== 'points') return 'Drag to look around. Right-drag to slide. Scroll to zoom';
		if (editorStore.gizmoMode === 'points') return `Drag a corner, edge or face onto another object. ${shift} keeps it from turning`;
		if (editorStore.gizmoMode === 'rotate') return `${shift} turns in ${editorStore.snapAngle}° steps`;
		if (editorStore.gizmoMode === 'scale') return `${shift} keeps proportions. ${alt} grows from the middle. ${cmd} ignores snapping`;
		return `${shift} goes straight. ${alt} leaves a copy behind. ${cmd} ignores snapping`;
	});

	// ---- repeat ------------------------------------------------------------------
	const HOW: { id: RepeatHow; label: string; icon: string }[] = [
		{ id: 'line', label: 'In a line', icon: TOOL_ICONS.inLine },
		{ id: 'circle', label: 'In a circle', icon: TOOL_ICONS.inCircle },
		{ id: 'corners', label: 'To corners', icon: TOOL_ICONS.legs }
	];
	const rep = editorStore.repeat;
	let repeatEl = $state<HTMLDivElement>();
	let repeatBtn: HTMLElement | null = null;
	/** Room to leave for the menu of ways, so the panel slides up above it. */
	let lift = $state(0);

	function setHow(how: string) {
		rep.how = how as RepeatHow;
		editorStore.persistSettings();
	}
	function openRepeat(button: HTMLElement) {
		repeatBtn = button;
		runAction('place.repeat', engine);
	}
	$effect(() => {
		if (!repeatEl) return;
		if (!rep.open) {
			if (repeatEl.matches(':popover-open')) {
				const had = repeatEl.contains(document.activeElement);
				repeatEl.hidePopover();
				if (had) repeatBtn?.focus();
			}
			return;
		}
		const at = (repeatBtn ?? document.querySelector('[data-repeat] button'))?.getBoundingClientRect();
		if (at) {
			repeatEl.style.left = `${Math.max(8, Math.min(at.left + at.width / 2 - 135, window.innerWidth - 278))}px`;
			repeatEl.style.bottom = `${window.innerHeight - at.top + 10}px`;
		}
		repeatEl.showPopover();
	});
	// Nothing left to repeat, or off to edit points: the panel has no job.
	$effect(() => {
		if (rep.open && (!count || editorStore.isolatedId)) rep.open = false;
	});
	// The see-through copies follow every setting here. The engine redraws them
	// itself when the object changes.
	$effect(() => {
		void [rep.open, rep.how, rep.many, rep.axis, rep.gap, rep.radius, rep.across];
		untrack(() => engine.refreshRepeat());
	});
	function repeat() {
		engine.runRepeat();
		rep.open = false;
	}
</script>

{#snippet tool(t: Tool)}
	<button
		type="button"
		class="tool"
		class:on={t.on}
		aria-pressed={t.on}
		aria-disabled={t.off}
		title={keymap.title(t.tip, t.id)}
		onclick={() => (t.off ? editorStore.toast(t.tip) : runAction(t.id, engine))}
	>
		{@html t.icon}<span>{t.label}</span>
	</button>
{/snippet}

<div class="dock">
	{#if tip}<p class="tip">{tip}</p>{/if}
	{#if editorStore.gizmoMode === 'points' && !editorStore.isolatedId}
		<div class="kinds" role="group" aria-label="What Attach can hold and land on">
			{#each KINDS as k (k.kind)}
				<button type="button" aria-pressed={editorStore.attachTo[k.kind]} style:--mark={MARK_COLOR[k.kind]} onclick={() => editorStore.toggleAttach(k.kind)}>
					<svg viewBox="0 0 16 16" aria-hidden="true"><path d={k.mark} /></svg>{k.label}
				</button>
			{/each}
		</div>
	{/if}
	{#if count > 1 && !editorStore.isolatedId && (editorStore.gizmoMode === 'rotate' || editorStore.gizmoMode === 'scale')}
		<div class="style">
			<FieldSegmented
				value={editorStore.transformStyle}
				options={[
					{ value: 'together', label: 'As one', title: 'Around the middle of everything selected' },
					{ value: 'each', label: 'Each on its own', title: 'Each around its own middle' }
				]}
				onchange={(v) => (editorStore.transformStyle = v as 'together' | 'each')}
			/>
		</div>
	{/if}
	<div class="bar" role="toolbar" aria-label={editorStore.isolatedId ? 'Point editing tools' : 'Tools'}>
		{#each groups as g, i (i)}
			<div class="set">
				{#each g as t (t.id)}{@render tool(t)}{/each}
				{#if i === 2 && !editorStore.isolatedId}
					<div data-repeat>
						<ToolMenu
							label="Repeat"
							icon={TOOL_ICONS.repeat}
							title={count ? keymap.title('Several copies in a line, a circle, or to matching corners', 'place.repeat') : 'Select something to repeat'}
							off={!count}
							expanded={rep.open}
							ways={HOW}
							current={rep.how}
							onuse={openRepeat}
							onpick={(id, button) => {
								setHow(id);
								if (!rep.open) openRepeat(button);
							}}
							onlift={(px) => (lift = px)}
						/>
					</div>
				{/if}
			</div>
		{/each}
		{#if !editorStore.isolatedId}
			<div class="set">
				<ToolMenu
					label={drop.label}
					icon={drop.icon}
					title={count ? keymap.title(drop.tip, drop.action) : 'Select something to drop'}
					off={!count}
					ways={DROPS.map((d) => ({ id: d.id, label: d.label, icon: d.icon, hint: keymap.hint(d.action) }))}
					current={drop.id}
					onuse={() => useDrop(drop.id)}
					onpick={useDrop}
				/>
			</div>
		{/if}
	</div>
</div>

<div class="repeat" popover="manual" bind:this={repeatEl} role="dialog" aria-label="Repeat" style:translate="0 {-lift}px">
	<div class="head">
		<FieldSegmented value={rep.how} options={HOW.map((h) => ({ value: h.id, label: h.label }))} onchange={setHow} />
		<button type="button" class="close" aria-label="Close" title="Close (Esc)" onclick={() => (rep.open = false)}>{@html TOOLBAR_ICONS.close}</button>
	</div>
	{#if rep.how === 'corners'}
		<FieldSegmented
			value={rep.across}
			options={[
				{ value: 'both', label: 'All corners' },
				{ value: 'x', label: 'Side to side' },
				{ value: 'z', label: 'Front to back' }
			]}
			onchange={(v) => (rep.across = v as 'both' | 'x' | 'z')}
		/>
		<p>Mirrors the smaller piece across the bigger one, like a leg under a table top. The copies stay linked, so moving one moves them all.</p>
	{:else}
		<div class="pair">
			<div><span>How many</span><NumberField label="#" name="How many" value={rep.many} min={2} step={1} onchange={(v) => (rep.many = Math.min(200, Math.max(2, Math.round(v))))} /></div>
			{#if rep.how === 'line'}
				<div><span>Space between</span><NumberField label="↔" name="Space between" value={rep.gap} step={0.05} onchange={(v) => (rep.gap = v)} /></div>
			{:else}
				<div><span>Circle size</span><NumberField label="R" name="Radius" value={rep.radius} min={0.01} step={0.1} onchange={(v) => (rep.radius = v)} /></div>
			{/if}
		</div>
		{#if rep.how === 'line'}
			<FieldSegmented
				value={rep.axis}
				options={[
					{ value: 'x', label: 'Sideways' },
					{ value: 'y', label: 'Up' },
					{ value: 'z', label: 'Forward' }
				]}
				onchange={(v) => (rep.axis = v as Axis)}
			/>
		{/if}
		<label><input type="checkbox" bind:checked={rep.linked} /> Linked, so changing one changes all</label>
	{/if}
	{#if engine.repeatWhy}
		<p class="why">{engine.repeatWhy}</p>
	{:else}
		<button type="button" class="btn primary" onclick={repeat}>Make {engine.repeatCount} more</button>
	{/if}
</div>

<style>
	.dock {
		position: absolute;
		left: 0;
		right: 0;
		bottom: 14px;
		z-index: 2;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 8px;
		padding: 0 10px;
		pointer-events: none;
		container-type: inline-size;
	}
	.tip {
		margin: 0;
		padding: 3px 9px;
		background: color-mix(in srgb, var(--bg-0) 88%, transparent);
		border-radius: 6px;
		font-size: 12px;
		line-height: 1.4;
		text-align: center;
		color: var(--ink-1);
	}
	.bar,
	.style {
		pointer-events: auto;
	}
	.style {
		width: 230px;
	}
	.bar {
		display: flex;
		max-width: 100%;
		background: var(--bg-1);
		border: 1px solid var(--line);
		border-radius: 10px;
		box-shadow: 0 10px 30px rgba(0, 0, 0, 0.4);
	}
	.set {
		display: flex;
		padding: 4px;
	}
	.set + .set {
		border-left: 1px solid var(--line);
	}
	.kinds {
		display: flex;
		gap: 2px;
		padding: 3px;
		background: var(--bg-1);
		border: 1px solid var(--line);
		border-radius: 8px;
		pointer-events: auto;
	}
	.kinds button {
		display: flex;
		align-items: center;
		gap: 7px;
		min-height: 28px;
		padding: 0 11px 0 9px;
		background: none;
		border: 0;
		border-radius: 5px;
		color: var(--ink-1);
		font: 400 12px/1 var(--font-body);
		cursor: pointer;
	}
	.kinds button:hover {
		color: var(--ink-0);
	}
	.kinds svg {
		width: 13px;
		height: 13px;
		fill: none;
		stroke: currentColor;
		stroke-width: 1.5;
	}
	.kinds [aria-pressed='true'] {
		background: var(--bg-3);
		color: var(--ink-0);
	}
	.kinds [aria-pressed='true'] svg {
		fill: var(--mark);
		stroke: var(--mark);
	}
	.kinds button:focus-visible,
	.close:focus-visible {
		outline: 2px solid var(--brass-hi);
		outline-offset: -2px;
	}
	/* Shared with the tools that have a menu, which are their own component. */
	.dock :global(.tool) {
		display: grid;
		justify-items: center;
		gap: 4px;
		min-width: 52px;
		padding: 7px 5px 6px;
		background: none;
		border: 0;
		border-radius: 7px;
		color: var(--ink-1);
		font: 400 11px/1 var(--font-body);
		white-space: nowrap;
		cursor: pointer;
	}
	.dock :global(.tool svg) {
		width: 20px;
		height: 20px;
	}
	.dock :global(.tool:hover) {
		background: var(--bg-2);
		color: var(--ink-0);
	}
	.dock :global(.tool.on) {
		background: rgba(201, 138, 75, 0.2);
		color: var(--brass-hi);
	}
	.dock :global(.tool[aria-disabled='true']) {
		opacity: 0.45;
	}
	.dock :global(.tool:focus-visible) {
		outline: 2px solid var(--brass-hi);
		outline-offset: -2px;
	}
	@container (max-width: 700px) {
		.dock :global(.tool) {
			min-width: 0;
			padding: 8px 7px;
		}
		.dock :global(.tool span) {
			position: absolute;
			clip-path: inset(50%);
			width: 1px;
			height: 1px;
			overflow: hidden;
		}
	}
	@container (max-width: 470px) {
		.bar {
			flex-wrap: wrap;
			justify-content: center;
		}
		.set + .set {
			border: 0;
		}
	}
	.repeat {
		position: fixed;
		inset: auto;
		margin: 0;
		width: 270px;
		padding: 12px;
		transition: translate 0.14s ease-out;
		background: var(--bg-1);
		border: 1px solid var(--line);
		border-radius: 10px;
		box-shadow: 0 12px 30px rgba(0, 0, 0, 0.5);
		color: var(--ink-0);
	}
	.pair {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 8px;
		margin: 12px 0;
	}
	.pair span {
		display: block;
		margin-bottom: 4px;
		font-size: 11.5px;
		color: var(--ink-1);
	}
	.head {
		display: flex;
		align-items: flex-start;
		gap: 6px;
	}
	.head :global(.field) {
		flex: 1;
	}
	.close {
		display: grid;
		place-items: center;
		flex: none;
		width: 28px;
		height: 28px;
		margin-right: -4px;
		padding: 0;
		background: none;
		border: 0;
		border-radius: 5px;
		color: var(--ink-1);
		cursor: pointer;
	}
	.close:hover {
		color: var(--ink-0);
		background: var(--bg-2);
	}
	.close :global(svg) {
		width: 14px;
		height: 14px;
	}
	.repeat p {
		margin: 12px 0;
		font-size: 12px;
		line-height: 1.5;
		color: var(--ink-1);
	}
	.repeat .why {
		margin-bottom: 2px;
		color: var(--ink-0);
	}
	@media (prefers-reduced-motion: reduce) {
		.repeat {
			transition: none;
		}
	}
	label {
		display: flex;
		align-items: center;
		gap: 7px;
		margin: 12px 0;
		font-size: 12px;
		cursor: pointer;
	}
	label input {
		margin: 0;
		accent-color: var(--brass);
	}
	.repeat .btn {
		width: 100%;
		justify-content: center;
	}
</style>
