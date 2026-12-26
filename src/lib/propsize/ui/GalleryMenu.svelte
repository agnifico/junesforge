<script module lang="ts">
	export type MenuEntry =
		| {
				kind?: 'item';
				label: string;
				run: () => void;
				hint?: string;
				danger?: boolean;
				disabled?: boolean;
				/** Shows a tick, for "is it in this collection" rows. */
				checked?: boolean;
				/** Colour dot in front of the label. */
				color?: string;
		  }
		| { kind: 'line' }
		| { kind: 'label'; label: string }
		| {
				kind: 'colors';
				label: string;
				value: string;
				options: { value: string; label: string }[];
				pick: (value: string) => void;
		  };
</script>

<script lang="ts">
	/**
	 * A small popup menu at a point on screen. Arrow keys move, Enter picks,
	 * Escape or a click elsewhere closes it and puts focus back where it was.
	 */
	import { onMount, tick } from 'svelte';

	let {
		x,
		y,
		entries,
		label,
		onclose
	}: { x: number; y: number; entries: MenuEntry[]; label: string; onclose: () => void } = $props();

	let el: HTMLDivElement;
	let pos = $state({ left: 0, top: 0 });
	let placed = $state(false);

	function items(): HTMLButtonElement[] {
		return [...el.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
	}

	onMount(() => {
		const back = document.activeElement as HTMLElement | null;
		// Measured before it's shown, so a menu near the edge opens inward rather
		// than off the screen.
		const r = el.getBoundingClientRect();
		pos = {
			left: Math.max(8, Math.min(x, window.innerWidth - r.width - 8)),
			top: Math.max(8, Math.min(y, window.innerHeight - r.height - 8))
		};
		placed = true;
		void tick().then(() => items()[0]?.focus());
		return () => {
			// Only if nothing else has claimed focus in the meantime (a rename
			// field opened from this very menu, for one).
			const at = document.activeElement;
			if (back?.isConnected && (!at || at === document.body || el?.contains(at))) back.focus();
		};
	});

	function onkeydown(e: KeyboardEvent) {
		const list = items();
		const i = list.indexOf(document.activeElement as HTMLButtonElement);
		const go = (n: number) => list[(n + list.length) % list.length]?.focus();
		if (e.key === 'ArrowDown' || e.key === 'ArrowRight') go(i + 1);
		else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') go(i - 1);
		else if (e.key === 'Home') go(0);
		else if (e.key === 'End') go(list.length - 1);
		else if (e.key === 'Escape' || e.key === 'Tab') onclose();
		else {
			e.stopPropagation(); // the grid's own shortcuts mustn't fire from here
			return;
		}
		e.preventDefault();
		e.stopPropagation();
	}
</script>

<div
	class="scrim"
	role="presentation"
	onpointerdown={onclose}
	oncontextmenu={(e) => {
		e.preventDefault();
		onclose();
	}}
></div>
<div
	bind:this={el}
	class="menu"
	class:placed
	role="menu"
	tabindex="-1"
	aria-label={label}
	style="left:{pos.left}px; top:{pos.top}px;"
	{onkeydown}
>
	{#each entries as entry, i (i)}
		{#if entry.kind === 'line'}
			<div class="line" role="separator"></div>
		{:else if entry.kind === 'label'}
			<div class="label" role="presentation">{entry.label}</div>
		{:else if entry.kind === 'colors'}
			<div class="colors" role="group" aria-label={entry.label}>
				{#each entry.options as c (c.value)}
					<button
						type="button"
						class="color"
						role="menuitemradio"
						aria-checked={c.value === entry.value}
						aria-label={c.label}
						title={c.label}
						style="--c:{c.value}"
						onclick={() => {
							entry.pick(c.value);
							onclose();
						}}
					></button>
				{/each}
			</div>
		{:else}
			<button
				type="button"
				class="item"
				class:danger={entry.danger}
				role={entry.checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
				aria-checked={entry.checked}
				disabled={entry.disabled}
				onclick={() => {
					onclose();
					entry.run();
				}}
			>
				{#if entry.color}<span class="dot" style="--c:{entry.color}"></span>{/if}
				<span class="text">{entry.label}</span>
				{#if entry.checked}
					<svg class="tick" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" aria-hidden="true"
						><path d="M5 12.5l4.5 4.5L19 7.5" /></svg
					>
				{:else if entry.hint}
					<kbd>{entry.hint}</kbd>
				{/if}
			</button>
		{/if}
	{/each}
</div>

<style>
	.scrim {
		position: fixed;
		inset: 0;
		z-index: 47;
	}
	.menu {
		position: fixed;
		z-index: 48;
		min-width: 196px;
		max-width: 280px;
		max-height: min(70vh, 460px);
		overflow-y: auto;
		padding: 5px;
		background: var(--control);
		border: 1px solid var(--line);
		border-radius: 9px;
		box-shadow: 0 16px 38px rgba(0, 0, 0, 0.5);
		visibility: hidden;
	}
	.menu.placed {
		visibility: visible;
	}
	.menu:focus {
		outline: none;
	}
	.item {
		display: flex;
		align-items: center;
		gap: 8px;
		width: 100%;
		padding: 7px 9px;
		background: none;
		border: none;
		border-radius: 5px;
		color: var(--ink-0);
		font-family: var(--font-body);
		font-size: 12.5px;
		text-align: left;
		cursor: pointer;
	}
	.item:hover:not(:disabled),
	.item:focus-visible {
		background: var(--control-hi);
		outline: none;
	}
	.item:focus-visible {
		box-shadow: inset 0 0 0 1.5px var(--accent-hi);
	}
	.item:disabled {
		color: var(--ink-2);
		cursor: default;
	}
	.item.danger {
		color: var(--danger-hi);
	}
	.text {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	kbd {
		font-family: var(--font-body);
	font-variant-numeric: tabular-nums;
		font-size: 10px;
		color: var(--ink-1);
	}
	.tick {
		width: 14px;
		height: 14px;
		color: var(--accent-hi);
		flex: none;
	}
	.dot {
		width: 9px;
		height: 9px;
		border-radius: 50%;
		background: var(--c);
		flex: none;
	}
	.line {
		height: 1px;
		margin: 5px 4px;
		background: var(--line);
	}
	.label {
		padding: 6px 9px 3px;
		font-size: 11px;
		color: var(--ink-1);
	}
	.colors {
		display: flex;
		gap: 4px;
		padding: 5px 7px;
	}
	.color {
		width: 24px;
		height: 24px;
		padding: 0;
		border: 2px solid transparent;
		border-radius: 50%;
		background: var(--c);
		background-clip: content-box;
		cursor: pointer;
	}
	.color[aria-checked='true'] {
		border-color: var(--ink-0);
		padding: 2px;
	}
	.color:hover {
		border-color: var(--ink-1);
		padding: 2px;
	}
	.color:focus-visible {
		outline: 2px solid var(--accent-hi);
		outline-offset: 1px;
	}
</style>
