<script lang="ts">
	/**
	 * The right panel when nothing is selected: the scene itself. All of it is
	 * saved with the prop and can be undone, like any change to an object.
	 */
	import { docStore } from '$lib/propsize/core/document.svelte';
	import { editorStore } from '$lib/propsize/core/editor.svelte';
	import { STANDARD_LOOK, sameLook, type ShadowDetail } from '$lib/propsize/core/look';
	import FieldColor from './fields/FieldColor.svelte';
	import FieldSegmented from './fields/FieldSegmented.svelte';
	import FieldSlider from './fields/FieldSlider.svelte';
	import FieldToggle from './fields/FieldToggle.svelte';
	import Fold from './fields/Fold.svelte';

	let look = $derived(docStore.look);
	let count = $derived(docStore.doc.nodes.length);

	function keepForNew() {
		editorStore.look = { ...look };
		editorStore.persistSettings();
		editorStore.toast('New scenes will start like this one');
	}
</script>

<header>
	<strong>Scene</strong>
	<span>{count} object{count === 1 ? '' : 's'}</span>
</header>

<div class="body">
	<p class="hint">
		{count ? 'Nothing is selected, so this is the whole scene. Click an object to change that instead.' : 'Pick a shape from the top bar to put it down, then click it to change its size and colour.'}
	</p>

	<Fold title="Background" open>
		<FieldColor label="Colour" showRecents={false} value={look.background} onchange={(v) => docStore.setLook({ background: v })} />
	</Fold>

	<Fold title="Light" open>
		<FieldSlider label="Exposure" note="How bright the whole picture is, like the setting on a camera. It doesn't touch the lights." value={look.exposure} min={0.2} max={3} step={0.05} oninput={(v) => docStore.setLook({ exposure: Math.min(4, Math.max(0.1, v)) })} />
		<FieldSlider label="Main light" note="The one that casts the shadows." value={look.lightIntensity} min={0} max={5} step={0.05} oninput={(v) => docStore.setLook({ lightIntensity: Math.max(0, v) })} />
		<FieldColor label="Main light colour" showRecents={false} value={look.lightColor} onchange={(v) => docStore.setLook({ lightColor: v })} />
		<FieldSlider label="Direction" value={look.lightAzimuth} min={-180} max={180} step={1} int unit="°" oninput={(v) => docStore.setLook({ lightAzimuth: v })} />
		<FieldSlider label="Height" note="Low for long shadows, high for short ones." value={look.lightElevation} min={1} max={89} step={1} int unit="°" oninput={(v) => docStore.setLook({ lightElevation: Math.min(89, Math.max(1, v)) })} />
		<FieldSlider label="Fill light" note="Comes from everywhere, so the dark side isn't black." value={look.fill} min={0} max={5} step={0.05} oninput={(v) => docStore.setLook({ fill: Math.max(0, v) })} />
	</Fold>

	<Fold title="Shadows" open>
		<FieldToggle label="Shadows" value={look.shadows} onchange={(v) => docStore.setLook({ shadows: v })} />
		{#if look.shadows}
			<FieldSegmented
				label="Quality"
				value={look.shadowDetail}
				options={[
					{ value: 'low', label: 'Low' },
					{ value: 'medium', label: 'Medium' },
					{ value: 'high', label: 'High' }
				]}
				onchange={(v) => docStore.setLook({ shadowDetail: v as ShadowDetail })}
			/>
			<p class="note">Also called shadow map size. Higher gives cleaner edges and is more work for the computer.</p>
			<FieldSlider label="Softness" note="Blurs the edge. Very soft shadows look grainy up close." value={look.shadowSoftness} min={0} max={6} step={0.1} oninput={(v) => docStore.setLook({ shadowSoftness: Math.min(6, Math.max(0, v)) })} />
		{/if}
	</Fold>

	<div class="ends">
		<button type="button" class="btn sm" disabled={sameLook(look, editorStore.look)} onclick={keepForNew}>Use for new scenes</button>
		<button type="button" class="btn sm" disabled={sameLook(look, STANDARD_LOOK)} onclick={() => docStore.setLook({ ...STANDARD_LOOK })}>Back to standard</button>
	</div>
</div>

<style>
	header {
		flex: none;
		display: grid;
		gap: 1px;
		padding: 14px 14px 10px;
	}
	strong {
		font: 600 15px/1.3 var(--font-disp);
		color: var(--ink-0);
	}
	header span {
		font-size: 11.5px;
		color: var(--ink-1);
	}
	.body {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
		padding: 0 14px 24px;
		scrollbar-width: thin;
		scrollbar-color: var(--bg-3) transparent;
	}
	.hint {
		margin: 0 0 14px;
		font-size: 12px;
		line-height: 1.5;
		color: var(--ink-1);
	}
	.note {
		margin: -2px 0 12px;
		font-size: 11.5px;
		line-height: 1.45;
		color: var(--ink-1);
	}
	.ends {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		margin: 0 -14px;
		padding: 14px 14px 0;
		border-top: 1px solid var(--line);
	}
</style>
