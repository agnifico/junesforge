<script lang="ts">
	/** A section that folds away and remembers whether you left it open. */
	import type { Snippet } from 'svelte';
	import { editorStore } from '$lib/propsize/core/editor.svelte';

	let { title, open = false, children }: { title: string; open?: boolean; children: Snippet } = $props();
	let isOpen = $derived(editorStore.openSections[title] ?? open);
</script>

<section class="fold" class:open={isOpen}>
	<h3>
		<button type="button" aria-expanded={isOpen} onclick={() => editorStore.toggleSection(title, !isOpen)}>
			{title}
			<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"
				><path d="M9 6 L15 12 L9 18" /></svg
			>
		</button>
	</h3>
	{#if isOpen}<div class="body">{@render children()}</div>{/if}
</section>

<style>
	/* A box of its own with a raised lid, so it reads as something to open and
	   not as a heading for what's under it. No clipping: fields inside grow. */
	.fold {
		margin: 0 0 8px;
		border: 1px solid var(--line);
		border-radius: 7px;
	}
	h3 {
		margin: 0;
	}
	button {
		display: flex;
		align-items: center;
		justify-content: space-between;
		width: 100%;
		padding: 10px 11px;
		background: var(--bg-2);
		border: 0;
		border-radius: 6px;
		color: var(--ink-0);
		font: 600 12.5px/1.2 var(--font-disp);
		cursor: pointer;
	}
	.open button {
		border-bottom: 1px solid var(--line);
		border-radius: 6px 6px 0 0;
	}
	button:hover {
		background: var(--bg-3);
	}
	button:focus-visible {
		outline: 2px solid var(--accent-hi);
		outline-offset: 1px;
	}
	svg {
		width: 13px;
		height: 13px;
		color: var(--ink-1);
		transition: transform 0.12s;
	}
	.open svg {
		transform: rotate(90deg);
	}
	.body {
		padding: 12px 11px 4px;
	}
	@media (prefers-reduced-motion: reduce) {
		svg {
			transition: none;
		}
	}
</style>
