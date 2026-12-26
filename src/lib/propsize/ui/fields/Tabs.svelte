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
		tabs: { id: T; label: string }[];
		value: T;
		/** Id of the element the tabs switch. Each tab's own id starts with it. */
		panel: string;
		onchange: (id: T) => void;
	} = $props();

	let row: HTMLDivElement;

	function onkeydown(e: KeyboardEvent) {
		const i = tabs.findIndex((t) => t.id === value);
		const to = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 }[e.key];
		if (to === undefined) return;
		e.preventDefault();
		const next = tabs[(to + tabs.length) % tabs.length];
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
			onclick={() => onchange(t.id)}>{t.label}</button
		>
	{/each}
</div>

<style>
	/* A sunken tray with the open tab raised in it. The tray is only a darker
	   surface: a line round it would double the one round the open tab. */
	.tabs {
		flex: 1;
		min-width: 0;
		display: flex;
		gap: 3px;
		padding: 3px;
		background: var(--well);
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
	button:hover {
		background: var(--control);
		color: var(--ink-0);
	}
	button[aria-selected='true'],
	button[aria-selected='true']:hover {
		background: rgba(154, 143, 208, 0.24);
		border-color: var(--accent);
		color: var(--ink-0);
	}
	button:focus-visible {
		outline: 2px solid var(--accent-hi);
		outline-offset: 1px;
	}
</style>
