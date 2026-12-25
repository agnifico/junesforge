<script lang="ts">
	/**
	 * The Save menu: what's open, whether it's saved, and the way to everything
	 * else. Saved props live in the gallery (see gallery-store). The autosave at
	 * the bottom is a separate safety net and never writes to any of them.
	 */
	import { onDestroy, onMount } from 'svelte';
	import { editorStore } from '$lib/propsize/core/editor.svelte';
	import { galleryStore } from '$lib/propsize/core/gallery-store.svelte';
	import { autosaveInfo } from '$lib/propsize/core/serialize';
	import type { SceneEngine } from '$lib/propsize/core/scene-engine.svelte';

	let { engine }: { engine: SceneEngine } = $props();

	// localStorage isn't reactive, so the ticking clock is what re-reads it.
	let now = $state(Date.now());
	let auto = $derived.by(() => {
		void now;
		return autosaveInfo();
	});
	const timer = setInterval(() => (now = Date.now()), 1000);
	onDestroy(() => clearInterval(timer));
	onMount(() => void galleryStore.init());

	let current = $derived(galleryStore.current);
	let dirty = $derived(galleryStore.hasUnsavedChanges);
	/** What's typed for a scene that has no name of its own yet. */
	let draft = $state('');
	let saving = $state(false);

	function ago(ts: number) {
		if (!ts) return 'a while ago';
		const s = Math.max(0, Math.round((now - ts) / 1000));
		if (s < 60) return `${s}s ago`;
		if (s < 3600) return `${Math.floor(s / 60)}m ago`;
		if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
		return `${Math.floor(s / 86400)}d ago`;
	}

	async function store(asNew: boolean) {
		saving = true;
		const saved =
			asNew || !current ? await galleryStore.saveAsNew(engine, draft) : await galleryStore.save(engine);
		saving = false;
		if (!saved) return;
		draft = '';
		editorStore.toast(`Saved ${saved.name}`);
		editorStore.sessionOpen = false;
	}

	function openGallery() {
		editorStore.sessionOpen = false;
		editorStore.galleryOpen = true;
	}

	function recover() {
		if (galleryStore.recoverAutosave(engine)) {
			editorStore.toast('Autosave loaded');
			editorStore.sessionOpen = false;
		} else editorStore.toast('There is no autosave to load');
	}
</script>

<div class="ps-pop">
	<div class="pop-sec">
		{#if current}
			<input
				class="name"
				aria-label="Name of this prop"
				value={current.name}
				maxlength="80"
				spellcheck="false"
				onchange={(e) => void galleryStore.rename(current.id, e.currentTarget.value)}
			/>
		{:else}
			<input
				class="name"
				aria-label="Name for this scene"
				bind:value={draft}
				placeholder={galleryStore.suggestName()}
				maxlength="80"
				spellcheck="false"
				onkeydown={(e) => {
					if (e.key === 'Enter') void store(true);
				}}
			/>
		{/if}
		<p class="state" class:dirty role="status">
			{#if galleryStore.unavailable}
				This browser won't store props. Use Export to keep your work.
			{:else if !current}
				Not in your gallery yet
			{:else if dirty}
				Changed since you saved it {ago(current.updatedAt)}
			{:else}
				Saved {ago(current.updatedAt)}
			{/if}
		</p>
		<div class="buttons">
			<button
				type="button"
				class="btn primary"
				disabled={saving || galleryStore.unavailable || (!!current && !dirty)}
				onclick={() => void store(false)}>Save</button
			>
			{#if current}
				<button
					type="button"
					class="btn"
					disabled={saving || galleryStore.unavailable}
					onclick={() => void store(true)}>Save as new</button
				>
			{/if}
		</div>
	</div>

	<div class="pop-sec">
		<button type="button" class="btn wide" onclick={openGallery}>
			Open gallery
			{#if galleryStore.props.length}<span class="count">{galleryStore.props.length}</span>{/if}
		</button>
		{#if galleryStore.legacyCount > 0 && !galleryStore.unavailable}
			<div class="pop-row older">
				<span class="pop-label"
					>{galleryStore.legacyCount} older {galleryStore.legacyCount === 1 ? 'save' : 'saves'} in this browser</span
				>
				<button type="button" class="btn sm" onclick={() => void galleryStore.importLegacy()}>Bring in</button>
			</div>
		{/if}
	</div>

	<div class="pop-sec">
		<div class="pop-row">
			<span class="pop-label">
				{#if auto}
					Autosaved {ago(auto.savedAt)}, {auto.nodes} object{auto.nodes === 1 ? '' : 's'}
				{:else}
					Nothing autosaved yet
				{/if}
			</span>
			<button type="button" class="btn sm" disabled={!auto} onclick={recover}>Load it</button>
		</div>
		<div class="pop-note">Kept on its own in case the tab closes. It never changes what's in your gallery.</div>
	</div>
</div>

<style>
	.name {
		width: 100%;
		padding: 6px 8px;
		margin: -4px -2px 0;
		background: transparent;
		border: 1px solid transparent;
		border-radius: 5px;
		color: var(--ink-0);
		font-family: var(--font-disp);
		font-size: 16px;
		font-weight: 600;
		outline: none;
	}
	.name:hover {
		background: var(--bg-2);
	}
	.name:focus {
		background: var(--bg-2);
		border-color: var(--brass);
	}
	.name::placeholder {
		color: var(--ink-1);
	}
	.state {
		margin: 3px 0 11px 7px;
		color: var(--ink-1);
		font-size: 11.5px;
	}
	.state.dirty {
		color: var(--brass-hi);
	}
	.buttons {
		display: flex;
		gap: 6px;
	}
	.buttons .btn {
		flex: 1;
		justify-content: center;
	}
	.btn.wide {
		width: 100%;
		justify-content: center;
	}
	.count {
		color: var(--ink-1);
		font-family: var(--font-body);
	font-variant-numeric: tabular-nums;
		font-size: 11px;
	}
	.older {
		margin-top: 9px;
	}
	.btn:focus-visible {
		outline: 2px solid var(--brass-hi);
		outline-offset: 1px;
	}
</style>
