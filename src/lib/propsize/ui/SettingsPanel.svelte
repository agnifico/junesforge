<script lang="ts">
	/**
	 * Preferences that belong to the person rather than the scene: what the
	 * viewport looks like, how much of the chrome is showing, and the amounts
	 * behind the snap toggle. All of it persists to localStorage, separately
	 * from any saved session.
	 */
	import { editorStore } from '$lib/propsize/core/editor.svelte';
	import { keymap } from '$lib/propsize/core/keymap.svelte';
	import FieldToggle from './fields/FieldToggle.svelte';
	import FieldSegmented from './fields/FieldSegmented.svelte';
	import type { SceneEngine } from '$lib/propsize/core/scene-engine.svelte';

	let { engine }: { engine: SceneEngine } = $props();

	function set<K extends keyof typeof editorStore>(key: K, value: (typeof editorStore)[K]) {
		editorStore[key] = value;
		editorStore.persistSettings();
	}

	function num(e: Event, min: number, apply: (v: number) => void) {
		const v = parseFloat((e.currentTarget as HTMLInputElement).value);
		if (!Number.isFinite(v) || v < min) return;
		apply(v);
		editorStore.persistSettings();
	}
</script>

<div class="ps-pop settings-pop">
	<div class="pop-sec">
		<div class="pop-head"><span>View</span></div>
		<div class="pop-row">
			<span class="pop-label">Background</span>
			<input
				class="pop-color"
				type="color"
				value={editorStore.bgColor}
				oninput={(e) => {
					engine.setBgColor((e.currentTarget as HTMLInputElement).value);
					editorStore.persistSettings();
				}}
			/>
			<span class="pop-meta mono">{editorStore.bgColor}</span>
		</div>
		<FieldToggle label="Lines along edges" value={editorStore.showEdges} onchange={(v) => set('showEdges', v)} />
	</div>

	<div class="pop-sec">
		<div class="pop-head"><span>Lighting</span></div>
		<div class="pop-row">
			<span class="pop-label">Main light</span>
			<input
				class="pop-color"
				type="color"
				value={editorStore.lightColor}
				oninput={(e) => {
					engine.setLightColor((e.currentTarget as HTMLInputElement).value);
					editorStore.persistSettings();
				}}
			/>
			<input
				class="pop-num"
				type="number"
				step="0.05"
				min="0"
				max="5"
				value={editorStore.lightIntensity}
				oninput={(e) => num(e, 0, (v) => engine.setLightIntensity(v))}
			/>
		</div>
		<div class="pop-row">
			<span class="pop-label">Fill light</span>
			<input
				class="pop-num"
				type="number"
				step="0.05"
				min="0"
				max="5"
				value={editorStore.ambientIntensity}
				oninput={(e) => num(e, 0, (v) => engine.setAmbientIntensity(v))}
			/>
		</div>
		<div class="pop-row">
			<span class="pop-label">Light from</span>
			<input
				class="pop-num"
				type="number"
				step="1"
				value={editorStore.lightAzimuth}
				oninput={(e) => num(e, -Infinity, (v) => engine.setLightAngle(v, editorStore.lightElevation))}
			/>
			<span class="pop-unit">°</span>
		</div>
		<div class="pop-row">
			<span class="pop-label">Light height</span>
			<input
				class="pop-num"
				type="number"
				step="1"
				min="1"
				max="89"
				value={editorStore.lightElevation}
				oninput={(e) => num(e, 1, (v) => engine.setLightAngle(editorStore.lightAzimuth, Math.min(89, v)))}
			/>
			<span class="pop-unit">°</span>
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
		<div class="pop-head"><span>Grid steps</span></div>
		<div class="pop-note">
			How far things jump when Grid is on in the tool bar.
		</div>
		<div class="pop-row">
			<span class="pop-label">Move</span>
			<input
				class="pop-num"
				type="number"
				step="0.05"
				min="0.01"
				value={editorStore.snapStep}
				oninput={(e) => num(e, 0.01, (v) => (editorStore.snapStep = v))}
			/>
			<span class="pop-unit">units</span>
		</div>
		<div class="pop-row">
			<span class="pop-label">Turn</span>
			<input
				class="pop-num"
				type="number"
				step="1"
				min="1"
				value={editorStore.snapAngle}
				oninput={(e) => num(e, 1, (v) => (editorStore.snapAngle = v))}
			/>
			<span class="pop-unit">degrees</span>
		</div>
	</div>

	<div class="pop-sec">
		<div class="pop-head"><span>Drop</span></div>
		<FieldSegmented
			label="Down is"
			value={editorStore.dropAxis}
			options={[
				{ value: 'y', label: 'Y' },
				{ value: 'x', label: 'X' },
				{ value: 'z', label: 'Z' }
			]}
			onchange={(v) => set('dropAxis', v as 'x' | 'y' | 'z')}
		/>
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
