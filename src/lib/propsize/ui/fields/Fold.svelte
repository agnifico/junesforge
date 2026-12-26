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
	/* A card lying on the panel, solid enough to cast a hard shadow, so each one
	   stays its own thing even with all of them open. No clipping: fields
	   inside grow. */
	.fold {
		--here: var(--card);
		margin: 0 0 14px;
		background: var(--card);
		border-radius: 8px;
		box-shadow: var(--ledge);
	}
	h3 {
		margin: 0;
	}
	button {
		display: flex;
		align-items: center;
		justify-content: space-between;
		width: 100%;
		padding: 11px 12px;
		background: none;
		border: 0;
		border-radius: 8px;
		color: var(--ink-0);
		font: 600 12.5px/1.2 var(--font-disp);
		cursor: pointer;
	}
	button:hover {
		background: var(--control);
	}
	/* Open, the heading gets a lid of its own shade, so it stands apart from
	   what's under it. */
	.open button {
		background: var(--control);
		border-radius: 8px 8px 0 0;
		color: var(--accent-hi);
	}
	.open button:hover {
		background: var(--control-hi);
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
		padding: 12px 12px 4px;
	}
	@media (prefers-reduced-motion: reduce) {
		svg {
			transition: none;
		}
	}
</style>
