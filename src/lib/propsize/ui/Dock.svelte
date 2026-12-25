<script lang="ts">
	/**
	 * The tools, along the bottom of the view. Every button keeps its place
	 * whatever is selected; ones that don't apply yet are dimmed, and their
	 * tooltip says what they need.
	 */
	import { docStore } from '$lib/propsize/core/document.svelte';
	import { editorStore, type Axis, type GizmoMode } from '$lib/propsize/core/editor.svelte';
	import { runAction } from '$lib/propsize/core/commands';
	import { TOOLBAR_ICONS, TOOL_ICONS } from '$lib/propsize/core/icons';
	import { keymap, showChord, type ActionId } from '$lib/propsize/core/keymap.svelte';
	import type { SceneEngine } from '$lib/propsize/core/scene-engine.svelte';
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
					label: 'Corners',
					icon: TOOL_ICONS.corners,
					tip: `Carry a corner onto another object's corner. Hold ${keymap.hint('hold.corners') || 'its key'} to borrow this for one move`,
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
	let place = $derived<Tool[]>([
		{
			id: 'place.corners',
			label: 'To corners',
			icon: TOOL_ICONS.legs,
			tip: count > 1 ? 'Copy the smaller piece to the matching corners of the bigger one' : 'Select a piece and the bigger thing it belongs to, like a leg and a table top',
			off: count < 2
		},
		{ id: 'place.drop', label: 'Drop', icon: TOOLBAR_ICONS.dropBtn, tip: count ? 'Drop onto whatever is below' : 'Select something to drop', off: !count }
	]);

	const mac = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform);
	const cmd = showChord('mod'), alt = mac ? '⌥' : 'Alt', shift = mac ? '⇧' : 'Shift';
	let tip = $derived.by(() => {
		if (!editorStore.showShortcutStrip) return '';
		if (editorStore.isolatedId) return 'Click to pick, Shift-click to pick more, drag to move them';
		if (!count) return 'Drag to look around. Right-drag to slide. Scroll to zoom';
		if (engine.dragReadout || editorStore.gizmoMode === 'points') {
			if (editorStore.gizmoMode === 'points') return "Drag any corner onto another object's corner";
		}
		if (editorStore.gizmoMode === 'rotate') return `${shift} turns in ${editorStore.snapAngle}° steps`;
		if (editorStore.gizmoMode === 'scale') return `${shift} keeps proportions. ${alt} grows from the middle. ${cmd} ignores snapping`;
		return `${shift} goes straight. ${alt} leaves a copy behind. ${cmd} ignores snapping`;
	});

	// ---- repeat ------------------------------------------------------------------
	let repeatEl = $state<HTMLDivElement>();
	let repeatOpen = $state(false);
	let how = $state<'line' | 'circle'>('line');
	let many = $state(4);
	let axis = $state<Axis>('x');
	let gap = $state(0.25);
	let radius = $state(2);
	let linked = $state(true);

	function repeat() {
		repeatEl?.hidePopover();
		if (how === 'line') engine.repeatInLine(many, axis, gap, linked);
		else engine.repeatInCircle(many, radius, linked);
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
					<button
						type="button"
						class="tool"
						class:on={repeatOpen}
						aria-disabled={!count}
						aria-expanded={repeatOpen}
						title={count ? 'Several copies in a line or a circle' : 'Select something to repeat'}
						onclick={(e) => {
							if (!count) return editorStore.toast('Select something to repeat');
							const r = e.currentTarget.getBoundingClientRect();
							if (!repeatEl || repeatOpen) return;
							repeatEl.style.left = `${Math.max(8, r.left + r.width / 2 - 125)}px`;
							repeatEl.style.bottom = `${window.innerHeight - r.top + 12}px`;
							repeatEl.showPopover();
						}}
					>
						{@html TOOL_ICONS.repeat}<span>Repeat</span>
					</button>
				{/if}
			</div>
		{/each}
		{#if !editorStore.isolatedId}
			<div class="set">{#each place as t (t.id)}{@render tool(t)}{/each}</div>
		{/if}
	</div>
</div>

<div class="repeat" popover="auto" bind:this={repeatEl} role="dialog" aria-label="Repeat" ontoggle={(e) => (repeatOpen = e.newState === 'open')}>
	<FieldSegmented
		value={how}
		options={[
			{ value: 'line', label: 'In a line' },
			{ value: 'circle', label: 'In a circle' }
		]}
		onchange={(v) => (how = v as 'line' | 'circle')}
	/>
	<div class="pair">
		<div><span>How many</span><NumberField label="#" name="How many" value={many} min={2} step={1} onchange={(v) => (many = Math.min(200, Math.max(2, Math.round(v))))} /></div>
		{#if how === 'line'}
			<div><span>Space between</span><NumberField label="↔" name="Space between" value={gap} step={0.05} onchange={(v) => (gap = v)} /></div>
		{:else}
			<div><span>Circle size</span><NumberField label="R" name="Radius" value={radius} min={0.01} step={0.1} onchange={(v) => (radius = v)} /></div>
		{/if}
	</div>
	{#if how === 'line'}
		<FieldSegmented
			value={axis}
			options={[
				{ value: 'x', label: 'Sideways' },
				{ value: 'y', label: 'Up' },
				{ value: 'z', label: 'Forward' }
			]}
			onchange={(v) => (axis = v as Axis)}
		/>
	{/if}
	<label><input type="checkbox" bind:checked={linked} /> Linked, so changing one changes all</label>
	<button type="button" class="btn primary" onclick={repeat}>Make {many - 1} more</button>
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
		font-size: 12px;
		line-height: 1.4;
		text-align: center;
		color: var(--ink-1);
		text-shadow: 0 1px 3px #000, 0 0 8px #000;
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
	.tool {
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
	.tool :global(svg) {
		width: 20px;
		height: 20px;
	}
	.tool:hover {
		background: var(--bg-2);
		color: var(--ink-0);
	}
	.tool.on {
		background: rgba(201, 138, 75, 0.2);
		color: var(--brass-hi);
	}
	.tool[aria-disabled='true'] {
		opacity: 0.45;
	}
	.tool:focus-visible {
		outline: 2px solid var(--brass-hi);
		outline-offset: -2px;
	}
	@container (max-width: 700px) {
		.tool {
			min-width: 0;
			padding: 8px 7px;
		}
		.tool span {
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
		width: 250px;
		padding: 12px;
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
