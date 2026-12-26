<script lang="ts">
	/**
	 * The one small popup for yes/no and pick-one questions. Anything that needs
	 * to ask calls editorStore.prompt(...) instead of building its own.
	 */
	import { editorStore } from '$lib/propsize/core/editor.svelte';

	let dialog = $state<HTMLDialogElement>();
	let p = $derived(editorStore.activePrompt);

	$effect(() => {
		if (!p || !dialog) return;
		if (!dialog.open) dialog.showModal();
		dialog.querySelector<HTMLElement>('.primary')?.focus();
	});
</script>

{#if p}
	<dialog
		class="ps-modal prompt-modal"
		bind:this={dialog}
		aria-labelledby="prompt-title"
		oncancel={(e) => {
			e.preventDefault();
			editorStore.resolvePrompt(null);
		}}
		onkeydown={(e) => {
			if (e.key !== 'Escape') return;
			e.preventDefault();
			editorStore.resolvePrompt(null);
		}}
		onclick={(e) => e.target === e.currentTarget && editorStore.resolvePrompt(null)}
	>
		<div class="ps-modal-head"><h2 id="prompt-title">{p.title}</h2></div>
		{#if p.body}<div class="ps-modal-body"><p class="prompt-body">{p.body}</p></div>{/if}
		<div class="ps-modal-foot">
			{#each p.choices as choice (choice.value)}
				<button type="button" class="btn" class:primary={choice.primary} class:danger={choice.danger} onclick={() => editorStore.resolvePrompt(choice.value)}>{choice.label}</button>
			{/each}
		</div>
	</dialog>
{/if}

<style>
	dialog {
		margin: auto;
		padding: 0;
		color: var(--ink-0);
	}
	dialog::backdrop {
		background: rgba(9, 10, 11, 0.6);
	}
</style>
