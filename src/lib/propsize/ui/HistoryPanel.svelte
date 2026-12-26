<script lang="ts">
	/**
	 * Every change so far, newest first. Clicking one goes to the moment right
	 * after it. The ones above stay in the list, dimmed, until you change
	 * something else.
	 */
	import { docStore } from '$lib/propsize/core/document.svelte';
	import { trackDocument } from '$lib/propsize/core/serialize';
	import type { SceneEngine } from '$lib/propsize/core/scene-engine.svelte';

	let { engine }: { engine: SceneEngine } = $props();

	type Row = { done: number; words: string };
	let rows = $state.raw<Row[]>([]);
	let listEl = $state<HTMLOListElement>();

	function read() {
		rows = docStore.steps.map((step, i) => ({ done: i + 1, words: docStore.describe(step) })).reverse();
	}
	// The newest step is still growing while something is being dragged, and
	// naming it means comparing two whole scenes. A short wait keeps that out of
	// the drag.
	$effect(() => {
		trackDocument();
		void docStore.stepsDone;
		const wait = setTimeout(read, rows.length ? 120 : 0);
		return () => clearTimeout(wait);
	});

	let at = $derived(docStore.stepsDone);

	/** One Tab stop for the whole list; the arrow keys move inside it. */
	function onKeydown(e: KeyboardEvent) {
		const buttons = [...(listEl?.querySelectorAll('button') ?? [])];
		const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
		const to = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: buttons.length - 1 }[e.key];
		if (to === undefined || i < 0) return;
		e.preventDefault();
		buttons[Math.min(buttons.length - 1, Math.max(0, to))].focus();
	}
</script>

{#snippet step(done: number, words: string)}
	<li>
		<button
			type="button"
			class:undone={done > at}
			aria-current={done === at ? 'step' : undefined}
			tabindex={done === at ? 0 : -1}
			title={done > at ? 'Undone. Click to bring it back' : undefined}
			onclick={() => engine.goToStep(done)}>{words}{#if done > at}<span class="sr">, undone</span>{/if}</button
		>
	</li>
{/snippet}

<div class="scroll">
	{#if rows.length}
		<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
		<ol bind:this={listEl} aria-label="Changes, newest first" onkeydown={onKeydown}>
			{#each rows as row (row.done)}
				{@render step(row.done, row.words)}
			{/each}
			{@render step(0, docStore.historyTrimmed ? 'Earlier changes are gone' : 'Start')}
		</ol>
		<p>Click a change to go back to it. The last 100 are kept until you close or reload the page.</p>
	{:else}
		<p>Nothing yet. Each change you make is listed here, and clicking one takes you back to it.</p>
	{/if}
</div>

<style>
	.scroll {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
		padding: 8px 6px 14px;
		scrollbar-width: thin;
		scrollbar-color: var(--control-hi) transparent;
	}
	ol {
		margin: 0;
		padding: 0;
		list-style: none;
	}
	button {
		position: relative;
		display: block;
		width: 100%;
		padding: 6px 8px 6px 22px;
		background: none;
		border: 0;
		border-radius: 5px;
		color: var(--ink-0);
		font: 400 12.5px/1.35 var(--font-body);
		text-align: left;
		overflow-wrap: anywhere;
		cursor: pointer;
	}
	button:hover {
		background: var(--control);
	}
	button.undone {
		color: var(--ink-2);
	}
	button[aria-current] {
		background: rgba(154, 143, 208, 0.16);
		color: var(--accent-hi);
	}
	button[aria-current]::before {
		content: '';
		position: absolute;
		left: 9px;
		top: calc(6px + 0.675em - 3px);
		width: 6px;
		height: 6px;
		border-radius: 50%;
		background: currentColor;
	}
	button:focus-visible {
		outline: 2px solid var(--accent-hi);
		outline-offset: -2px;
	}
	p {
		margin: 10px 8px 0;
		font-size: 12px;
		line-height: 1.5;
		color: var(--ink-1);
	}
	.sr {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
	}
</style>
