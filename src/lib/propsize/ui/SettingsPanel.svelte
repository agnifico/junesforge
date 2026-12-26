<script lang="ts">
	/**
	 * Preferences that belong to the person rather than the scene: what the
	 * viewport looks like, which keys do what, and the amounts behind the Grid
	 * switch. All of it persists to localStorage, separately from any saved
	 * session.
	 *
	 * Every row is the same three columns: name, value, and a narrow one at the
	 * right edge for whatever finishes it off (a unit, a colour, a switch).
	 */
	import { editorStore } from '$lib/propsize/core/editor.svelte';
	import { PRESETS, keymap, type PresetId } from '$lib/propsize/core/keymap.svelte';
	import FieldToggle from './fields/FieldToggle.svelte';
	import FieldSegmented from './fields/FieldSegmented.svelte';
	import NumberField from './fields/NumberField.svelte';
	import type { SceneEngine } from '$lib/propsize/core/scene-engine.svelte';

	let { engine }: { engine: SceneEngine } = $props();

	function set<K extends keyof typeof editorStore>(key: K, value: (typeof editorStore)[K]) {
		editorStore[key] = value;
		editorStore.persistSettings();
	}
	/** Run a change, then remember it. */
	const kept = <T,>(apply: (v: T) => void) => (v: T) => {
		apply(v);
		editorStore.persistSettings();
	};
	const DEGREES = { px: 4, mid: 5, tall: 15 };
	let preset = $derived(PRESETS.find((p) => p.id === keymap.preset)!);
</script>

{#snippet colour(name: string, value: string, apply: (v: string) => void)}
	<input class="pop-color" type="color" aria-label={name} {value} oninput={(e) => kept(apply)(e.currentTarget.value)} />
{/snippet}

<div class="ps-pop settings-pop">
	<div class="pop-sec">
		<div class="pop-head"><span>View</span></div>
		<div class="line">
			<span>Background</span>
			<span class="hex">{editorStore.bgColor}</span>
			{@render colour('Background', editorStore.bgColor, (v) => engine.setBgColor(v))}
		</div>
		<FieldToggle label="Lines along edges" value={editorStore.showEdges} onchange={(v) => set('showEdges', v)} />
	</div>

	<div class="pop-sec">
		<div class="pop-head"><span>Lighting</span></div>
		<div class="line">
			<span>Main light</span>
			<NumberField label="" name="Main light" min={0} max={5} step={0.05} value={editorStore.lightIntensity} onchange={kept((v) => engine.setLightIntensity(v))} />
			{@render colour('Main light colour', editorStore.lightColor, (v) => engine.setLightColor(v))}
		</div>
		<div class="line">
			<span>Fill light</span>
			<NumberField label="" name="Fill light" min={0} max={5} step={0.05} value={editorStore.ambientIntensity} onchange={kept((v) => engine.setAmbientIntensity(v))} />
		</div>
		<div class="line">
			<span>Light from</span>
			<NumberField label="" name="Light from, degrees" step={1} ticks={DEGREES} value={editorStore.lightAzimuth} onchange={kept((v) => engine.setLightAngle(v, editorStore.lightElevation))} />
			<span class="unit">°</span>
		</div>
		<div class="line">
			<span>Light height</span>
			<NumberField label="" name="Light height, degrees" min={1} max={89} step={1} ticks={DEGREES} value={editorStore.lightElevation} onchange={kept((v) => engine.setLightAngle(editorStore.lightAzimuth, v))} />
			<span class="unit">°</span>
		</div>
		<div class="pop-note">The main light casts the shadows. The fill light keeps them from going black.</div>
	</div>

	<div class="pop-sec">
		<div class="pop-head"><span>Navigation</span></div>
		<FieldToggle
			label="Orbit around selection"
			value={editorStore.orbitAroundSelection}
			onchange={(v) => set('orbitAroundSelection', v)}
		/>
		<div class="pop-note">
			On, the view turns around whatever you select. Off, it turns around the same spot until you slide the view or press {keymap.hint('view.frame')}.
		</div>
	</div>

	<div class="pop-sec">
		<div class="pop-head"><span>Shortcuts</span></div>
		<div class="line wide">
			<FieldSegmented
				label="Keys"
				value={keymap.preset}
				options={PRESETS.map((p) => ({ value: p.id, label: p.label }))}
				onchange={(v) => keymap.usePreset(v as PresetId)}
			/>
		</div>
		<div class="pop-note">
			{preset.note}
			<button
				type="button"
				class="all"
				onclick={() => {
					editorStore.settingsOpen = false;
					editorStore.shortcutsOpen = true;
				}}>See or change every key</button
			>
		</div>
	</div>

	<div class="pop-sec">
		<div class="pop-head"><span>Grid steps</span></div>
		<div class="line">
			<span>Move</span>
			<NumberField label="" name="Move step" min={0.01} step={0.05} value={editorStore.snapStep} onchange={kept((v) => (editorStore.snapStep = v))} />
			<span class="unit">units</span>
		</div>
		<div class="line">
			<span>Turn</span>
			<NumberField label="" name="Turn step, degrees" min={1} max={180} step={1} ticks={DEGREES} value={editorStore.snapAngle} onchange={kept((v) => (editorStore.snapAngle = v))} />
			<span class="unit">°</span>
		</div>
		<div class="pop-note">How far things jump when Grid is on in the tool bar.</div>
	</div>

	<div class="pop-sec">
		<div class="pop-head"><span>Drop</span></div>
		<div class="line wide">
			<FieldSegmented
				label="Down is"
				value={editorStore.dropAxis}
				options={[
					{ value: 'y', label: 'Y' },
					{ value: 'x', label: 'X' },
					{ value: 'z', label: 'Z' }
				]}
				onchange={(v) => {
					set('dropAxis', v as 'x' | 'y' | 'z');
					engine.flashFloor();
				}}
			/>
		</div>
		<div class="pop-note">Which way Drop sends things. Y is the usual one.</div>
	</div>

	<div class="pop-sec">
		<div class="pop-head"><span>Interface</span></div>
		<FieldToggle
			label="Tips above the tools"
			value={editorStore.showShortcutStrip}
			onchange={(v) => set('showShortcutStrip', v)}
		/>
		<FieldToggle
			label="Show the open project file button"
			value={editorStore.showImportJson}
			onchange={(v) => set('showImportJson', v)}
		/>
		<div class="pop-note">
			Adds a button for opening a project file saved from Export.
		</div>
	</div>
</div>

<style>
	.line,
	.settings-pop :global(.toggle-row) {
		min-height: 32px;
		margin: 0 0 4px;
	}
	.line {
		display: grid;
		grid-template-columns: 1fr 116px 32px;
		align-items: center;
		gap: 8px;
	}
	.settings-pop :global(.fname) {
		font-size: 12px;
		color: var(--ink-1);
	}
	.hex {
		text-align: right;
		font-variant-numeric: tabular-nums;
		color: var(--ink-2);
	}
	.line :global(.pop-color) {
		width: 32px;
	}
	.unit {
		font-size: 11.5px;
		color: var(--ink-2);
	}
	/* A choice between names needs both value columns. */
	.wide :global(.field) {
		display: contents;
	}
	.wide :global(.field-label) {
		margin: 0;
	}
	.wide :global(.seg) {
		grid-column: 2 / 4;
	}
	.settings-pop .pop-note {
		margin-top: 4px;
	}
	.all {
		padding: 0;
		background: none;
		border: 0;
		color: var(--accent-hi);
		font: inherit;
		text-decoration: underline;
		text-underline-offset: 3px;
		cursor: pointer;
	}
	.all:focus-visible {
		outline: 2px solid var(--accent-hi);
		outline-offset: 2px;
	}
</style>
