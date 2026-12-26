<script lang="ts">
	import { editorStore } from '$lib/propsize/core/editor.svelte';
	import Hierarchy from './Hierarchy.svelte';
	import HistoryPanel from './HistoryPanel.svelte';
	import LibraryPanel from './LibraryPanel.svelte';
	import Tabs from './fields/Tabs.svelte';
	import type { SceneEngine } from '$lib/propsize/core/scene-engine.svelte';

	let { engine }: { engine: SceneEngine } = $props();
</script>

<div id="hier">
	<div class="panel-tabs">
		<Tabs
			label="Left panel"
			panel="list-panel"
			tabs={[
				{ id: 'hierarchy', label: 'Objects' },
				{ id: 'library', label: 'My files' },
				{ id: 'history', label: 'History' }
			]}
			value={editorStore.leftTab}
			onchange={(id) => (editorStore.leftTab = id)}
		/>
		<button class="panel-collapse" title="Hide this panel" aria-label="Hide this panel" onclick={() => (editorStore.leftPanelOpen = false)}>
			<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M15 6 L9 12 L15 18" /></svg>
		</button>
	</div>

	<div class="panel-body" id="list-panel" role="tabpanel" aria-labelledby="list-panel-{editorStore.leftTab}">
		{#if editorStore.leftTab === 'hierarchy'}
			<Hierarchy {engine} />
		{:else if editorStore.leftTab === 'history'}
			<HistoryPanel {engine} />
		{:else}
			<LibraryPanel {engine} />
		{/if}
	</div>

	<!-- Pinned to the bottom of the panel, outside whatever is scrolling above. -->
	<div class="panel-footer">
		by <a href="/" class="brand-link">Junesforge</a>
	</div>
</div>
