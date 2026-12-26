<script lang="ts">
	/** The open file's name. Click it and type to rename. */
	import { galleryStore } from '$lib/propsize/core/gallery-store.svelte';

	let input: HTMLInputElement;

	function commit() {
		galleryStore.setTitle(input.value);
		// An empty name isn't a name, so the old one comes back.
		input.value = galleryStore.title;
	}
	function onkeydown(e: KeyboardEvent) {
		if (e.key === 'Enter') {
			commit();
			input.blur();
		} else if (e.key === 'Escape') {
			input.value = galleryStore.title;
			input.blur();
			e.stopPropagation();
		} else if (e.metaKey || e.ctrlKey) commit(); // so Save uses what's typed
	}
</script>

<label class="rename" title="Rename">
	<input
		bind:this={input}
		aria-label="File name"
		value={galleryStore.title}
		maxlength="80"
		spellcheck="false"
		autocomplete="off"
		onmousedown={(e) => {
			// The first click picks the whole name, ready to type over. Left to
			// themselves, Firefox and Safari drop that again on the way up.
			if (document.activeElement === input) return;
			e.preventDefault();
			input.focus();
			input.select();
		}}
		onfocus={() => input.select()}
		onblur={commit}
		{onkeydown}
	/>
	<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
		<path d="M4 20h4L19 9l-4-4L4 16z" /><path d="m13 7 4 4" />
	</svg>
</label>

<style>
	.rename {
		position: relative;
		display: flex;
		align-items: center;
	}
	input {
		width: 100%;
		min-width: 0;
		height: 24px;
		padding: 0 24px 0 7px;
		background: transparent;
		border: 1px solid transparent;
		border-radius: 5px;
		color: var(--ink-0);
		font: 600 14px/1.2 var(--font-disp);
		text-overflow: ellipsis;
		cursor: text;
	}
	input:hover {
		background: var(--control);
		border-color: var(--line);
	}
	input:focus {
		outline: 0;
		background: var(--well);
		border-color: var(--accent);
	}
	svg {
		position: absolute;
		right: 7px;
		width: 13px;
		height: 13px;
		color: var(--ink-2);
		pointer-events: none;
	}
	.rename:hover svg {
		color: var(--ink-0);
	}
	input:focus + svg {
		visibility: hidden;
	}
</style>
