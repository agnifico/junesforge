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
	/* Folder tabs. The open one has the panel's own colour and runs straight
	   into it; the rest are a step darker, standing behind. Every tab has one
	   set width, so none of them moves when the panel gets wider. */
	.tabs {
		flex: 1;
		min-width: 0;
		display: flex;
		align-items: flex-end;
		gap: 2px;
	}
	button {
		position: relative;
		flex: 0 1 65px;
		min-width: min-content;
		height: 31px;
		padding: 0 2px;
		background: var(--frame);
		border: 0;
		border-radius: 7px 7px 0 0;
		color: var(--ink-2);
		font: 500 12.5px/1 var(--font-body);
		white-space: nowrap;
		cursor: pointer;
	}
	button:hover {
		background: color-mix(in srgb, var(--frame), var(--panel));
		color: var(--ink-0);
	}
	button[aria-selected='true'] {
		z-index: 1;
		height: 35px;
		background: var(--panel);
		color: var(--accent-hi);
		font-weight: 600;
	}
	/* The foot of the open tab curves out into the panel. */
	button[aria-selected='true']::before,
	button[aria-selected='true']::after {
		content: '';
		position: absolute;
		bottom: 0;
		width: 7px;
		height: 7px;
		pointer-events: none;
	}
	button[aria-selected='true']::before {
		right: 100%;
		background: radial-gradient(circle at 0 0, transparent 6.5px, var(--panel) 7px);
	}
	button[aria-selected='true']::after {
		left: 100%;
		background: radial-gradient(circle at 100% 0, transparent 6.5px, var(--panel) 7px);
	}
	button:focus-visible {
		outline: 2px solid var(--accent-hi);
		outline-offset: -3px;
	}
</style>
