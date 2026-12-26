<script lang="ts">
	/**
	 * A tool with more than one way to do it. Click uses it. Press and hold,
	 * right-click, or the small arrow brings up the ways: let go over one to
	 * pick it, or just click it.
	 */
	import { tick } from 'svelte';
	import { TOOL_ICONS } from '$lib/propsize/core/icons';

	type Way = { id: string; label: string; icon: string; hint?: string };

	let {
		label,
		icon,
		title,
		off = false,
		pressed,
		expanded,
		ways,
		current,
		onuse,
		onpick,
		onlift
	}: {
		label: string;
		icon: string;
		title: string;
		off?: boolean;
		/** For a tool that stays on. */
		pressed?: boolean;
		/** For a tool that opens a panel. */
		expanded?: boolean;
		ways: Way[];
		current: string;
		onuse: (button: HTMLElement) => void;
		onpick: (id: string, button: HTMLElement) => void;
		/** How tall the menu is while it's open, for anything that has to make room. */
		onlift?: (px: number) => void;
	} = $props();

	const HOLD = 320;
	let main: HTMLButtonElement;
	let menu: HTMLDivElement;
	let open = $state(false);
	let timer: ReturnType<typeof setTimeout> | undefined;
	/** The press that opened the menu isn't also a click on the tool. */
	let swallow = false;

	async function show(focus = true) {
		if (open) return;
		open = true;
		await tick();
		const r = main.getBoundingClientRect();
		menu.showPopover();
		menu.style.left = `${Math.max(8, Math.min(r.left + r.width / 2 - menu.offsetWidth / 2, window.innerWidth - menu.offsetWidth - 8))}px`;
		menu.style.bottom = `${window.innerHeight - r.top + 10}px`;
		onlift?.(menu.offsetHeight + 8);
		window.addEventListener('pointerdown', outside, true);
		if (focus) menu.querySelector<HTMLElement>('[aria-checked=true]')?.focus();
	}
	function hide(refocus = false) {
		if (!open) return;
		open = false;
		menu.hidePopover();
		onlift?.(0);
		window.removeEventListener('pointerdown', outside, true);
		if (refocus) main.focus();
	}
	function outside(e: PointerEvent) {
		const t = e.target as Node;
		if (!menu.contains(t) && !main.parentElement!.contains(t)) hide();
	}
	function pick(id: string) {
		hide(menu.contains(document.activeElement));
		onpick(id, main);
	}

	function onpointerdown(e: PointerEvent) {
		swallow = false;
		if (e.button !== 0) return;
		clearTimeout(timer);
		timer = setTimeout(() => {
			swallow = true;
			void show();
		}, HOLD);
		const up = (ev: PointerEvent) => {
			clearTimeout(timer);
			window.removeEventListener('pointerup', up);
			window.removeEventListener('pointercancel', up);
			if (!swallow || ev.type === 'pointercancel') return;
			const over = document.elementFromPoint(ev.clientX, ev.clientY)?.closest<HTMLElement>('[data-way]');
			if (over && menu.contains(over)) pick(over.dataset.way!);
		};
		window.addEventListener('pointerup', up);
		window.addEventListener('pointercancel', up);
	}
	function onclick() {
		if (swallow) return void (swallow = false);
		hide();
		onuse(main);
	}
	function onkeydown(e: KeyboardEvent) {
		const items = [...menu.querySelectorAll<HTMLElement>('[data-way]')];
		const i = items.indexOf(document.activeElement as HTMLElement);
		if (e.key === 'ArrowDown') items[(i + 1) % items.length].focus();
		else if (e.key === 'ArrowUp') items[(i <= 0 ? items.length : i) - 1].focus();
		else if (e.key === 'Home') items[0].focus();
		else if (e.key === 'End') items[items.length - 1].focus();
		else if (e.key === 'Escape' || e.key === 'Tab') hide(true);
		else return;
		e.preventDefault();
		e.stopPropagation();
	}

	$effect(() => () => {
		clearTimeout(timer);
		window.removeEventListener('pointerdown', outside, true);
	});
</script>

<div class="split" class:open>
	<button
		type="button"
		class="tool"
		class:on={pressed || expanded}
		aria-pressed={pressed}
		aria-expanded={expanded}
		aria-disabled={off}
		{title}
		bind:this={main}
		{onpointerdown}
		{onclick}
		oncontextmenu={(e) => {
			e.preventDefault();
			void show();
		}}
		onkeydown={(e) => {
			if (e.key !== 'ArrowUp') return;
			e.preventDefault();
			e.stopPropagation();
			void show();
		}}
	>
		{@html icon}<span>{label}</span>
	</button>
	<button
		type="button"
		class="more"
		aria-label="Other ways to {label.toLowerCase()}"
		title="Other ways. Or press and hold {label}"
		aria-haspopup="menu"
		aria-expanded={open}
		onclick={() => (open ? hide() : show())}>{@html TOOL_ICONS.more}</button
	>
	<div class="ways" popover="manual" role="menu" tabindex="-1" aria-label={label} bind:this={menu} {onkeydown}>
		{#each ways as w (w.id)}
			<button type="button" role="menuitemradio" tabindex="-1" aria-checked={w.id === current} data-way={w.id} onclick={() => pick(w.id)}>
				{@html w.icon}<span>{w.label}</span>{#if w.hint}<kbd>{w.hint}</kbd>{/if}
			</button>
		{/each}
	</div>
</div>

<style>
	.split {
		display: flex;
		border-radius: 7px;
	}
	.split:hover,
	.split.open {
		background: var(--control);
	}
	.split .tool {
		padding-right: 1px;
	}
	.more {
		display: grid;
		place-items: center;
		width: 24px;
		padding: 0;
		background: none;
		border: 0;
		border-radius: 7px;
		color: var(--ink-1);
		cursor: pointer;
	}
	.more :global(svg) {
		width: 13px;
		height: 13px;
	}
	.more:hover,
	.open .more {
		color: var(--ink-0);
	}
	.more:focus-visible {
		outline: 2px solid var(--accent-hi);
		outline-offset: -2px;
	}
	.ways {
		position: fixed;
		inset: auto;
		margin: 0;
		min-width: 168px;
		padding: 5px;
		background: var(--card);
		border: 1px solid var(--line);
		border-radius: 10px;
		box-shadow: 0 12px 30px rgba(0, 0, 0, 0.5);
	}
	.ways button {
		display: flex;
		align-items: center;
		gap: 9px;
		width: 100%;
		min-height: 34px;
		padding: 0 10px 0 8px;
		background: none;
		border: 0;
		border-radius: 6px;
		color: var(--ink-0);
		font: 400 12.5px/1 var(--font-body);
		text-align: left;
		cursor: pointer;
	}
	.ways button :global(svg) {
		width: 18px;
		height: 18px;
		color: var(--ink-1);
	}
	.ways button:hover,
	.ways button:focus-visible {
		background: var(--control-hi);
		outline: none;
	}
	.ways button:focus-visible {
		box-shadow: inset 0 0 0 2px var(--accent-hi);
	}
	.ways [aria-checked='true'],
	.ways [aria-checked='true'] :global(svg) {
		color: var(--accent-hi);
	}
	kbd {
		margin-left: auto;
		padding-left: 14px;
		color: var(--ink-1);
		font: inherit;
		font-size: 11.5px;
	}
</style>
