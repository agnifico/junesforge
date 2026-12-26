<script lang="ts" generics="T extends string">
	/** The tabs along the top of a side panel. One Tab stop; the arrow keys move
	 *  between them. */
	let {
		label,
		tabs,
		value,
		panel,
		onchange
	}: {
		label: string;
		/** `off` greys one out and says why on hover. */
		tabs: { id: T; label: string; off?: string }[];
		value: T;
		/** Id of the element the tabs switch. Each tab's own id starts with it. */
		panel: string;
		onchange: (id: T) => void;
	} = $props();

	let row: HTMLDivElement;

	function onkeydown(e: KeyboardEvent) {
		const open = tabs.filter((t) => !t.off);
		const i = open.findIndex((t) => t.id === value);
		const to = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: open.length - 1 }[e.key];
		if (to === undefined) return;
		e.preventDefault();
		const next = open[(to + open.length) % open.length];
		onchange(next.id);
		row.querySelector<HTMLElement>(`#${panel}-${next.id}`)?.focus();
	}
</script>

<div class="tabs" role="tablist" aria-label={label} tabindex="-1" bind:this={row} {onkeydown}>
	{#each tabs as t (t.id)}
		<button
			type="button"
			role="tab"
			class="ptab"
			id="{panel}-{t.id}"
			aria-controls={panel}
			aria-selected={t.id === value}
			tabindex={t.id === value ? 0 : -1}
			disabled={!!t.off}
			title={t.off}
			onclick={() => onchange(t.id)}>{t.label}</button
		>
	{/each}
</div>

<style>
	/* A sunken tray with the open tab raised in it, so the others read as
	   buttons you can press too. */
	.tabs {
		flex: 1;
		min-width: 0;
		display: flex;
		gap: 3px;
		padding: 3px;
		background: var(--bg-0);
		border: 1px solid var(--line);
		border-radius: 7px;
	}
	button {
		flex: 1;
		min-width: 0;
		padding: 7px 4px;
		background: none;
		border: 1px solid transparent;
		border-radius: 5px;
		color: var(--ink-1);
		font: 500 12.5px/1.2 var(--font-body);
		white-space: nowrap;
		cursor: pointer;
	}
	button:hover:not(:disabled) {
		background: var(--bg-2);
		color: var(--ink-0);
	}
	button[aria-selected='true'],
	button[aria-selected='true']:hover {
		background: rgba(154, 143, 208, 0.24);
		border-color: var(--accent);
		color: var(--ink-0);
	}
	button:disabled {
		color: var(--ink-2);
		opacity: 0.6;
		cursor: not-allowed;
	}
	button:focus-visible {
		outline: 2px solid var(--accent-hi);
		outline-offset: 1px;
	}
</style>
