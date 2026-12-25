<script lang="ts">
	/**
	 * A number you can type, nudge or drag.
	 *
	 * Drag sideways anywhere on it and the tape behind the number runs with
	 * you. Click to type; sums work, and so do "*2" and "+0.1". Arrow keys
	 * step, Shift steps by ten, Alt by a tenth.
	 */
	import { readNumber, round3 } from '$lib/propsize/core/utils';

	let {
		label,
		name = label,
		value,
		step = 0.1,
		min = -Infinity,
		tint = '',
		unit = '',
		mixed = false,
		disabled = false,
		onchange
	}: {
		label: string;
		/** Spoken name, when the visible label is a single letter. */
		name?: string;
		value: number;
		step?: number;
		min?: number;
		tint?: string;
		unit?: string;
		mixed?: boolean;
		disabled?: boolean;
		onchange: (v: number) => void;
	} = $props();

	let input: HTMLInputElement;
	let draft = $state<string | null>(null);
	let scrubbing = $state(false);
	let shown = $derived(draft ?? (mixed ? '' : String(round3(value))));

	const put = (v: number) => onchange(round3(Math.max(min, v)));

	function commit() {
		if (draft === null) return;
		const v = readNumber(draft, value);
		draft = null;
		if (v !== null && (mixed || round3(v) !== round3(value))) put(v);
	}

	function onkeydown(e: KeyboardEvent) {
		if (e.key === 'Enter') {
			commit();
			input.select();
		} else if (e.key === 'Escape') {
			draft = null;
			input.blur();
			e.stopPropagation();
		} else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
			e.preventDefault();
			const from = (draft !== null && readNumber(draft, value)) || value;
			draft = null;
			put(from + (e.key === 'ArrowUp' ? 1 : -1) * step * (e.shiftKey ? 10 : e.altKey ? 0.1 : 1));
		}
	}

	function onpointerdown(e: PointerEvent) {
		if (disabled || e.button !== 0 || document.activeElement === input) return;
		e.preventDefault();
		const box = e.currentTarget as HTMLElement;
		box.setPointerCapture(e.pointerId);
		let last = e.clientX;
		let moved = 0;
		let v = mixed ? 0 : value;
		const move = (ev: PointerEvent) => {
			const dx = ev.clientX - last;
			last = ev.clientX;
			moved += Math.abs(dx);
			if (moved < 3) return;
			scrubbing = true;
			v += (dx / 4) * step * (ev.shiftKey ? 10 : ev.altKey ? 0.1 : 1);
			v = Math.max(min, v);
			const fine = ev.altKey ? step / 10 : step;
			put(Math.round(v / fine) * fine);
		};
		const up = () => {
			box.removeEventListener('pointermove', move);
			box.removeEventListener('pointerup', up);
			box.removeEventListener('pointercancel', up);
			if (!scrubbing) {
				input.focus();
				input.select();
			}
			scrubbing = false;
		};
		box.addEventListener('pointermove', move);
		box.addEventListener('pointerup', up);
		box.addEventListener('pointercancel', up);
	}
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
	class="nf"
	class:scrubbing
	class:disabled
	style:--tint={tint || 'var(--ink-1)'}
	style:--run="{(mixed ? 0 : -value / step) * 4}px"
	{onpointerdown}
>
	<span class="tag" aria-hidden="true">{label}</span>
	<input
		bind:this={input}
		type="text"
		inputmode="decimal"
		autocomplete="off"
		spellcheck="false"
		aria-label={name}
		data-idle={draft === null ? '' : undefined}
		{disabled}
		placeholder={mixed ? 'mixed' : ''}
		value={shown}
		oninput={(e) => (draft = e.currentTarget.value)}
		onblur={commit}
		{onkeydown}
	/>
	{#if unit}<span class="unit" aria-hidden="true">{unit}</span>{/if}
</div>

<style>
	.nf {
		position: relative;
		display: flex;
		align-items: center;
		min-width: 0;
		height: 30px;
		padding: 0 7px;
		background: var(--bg-2);
		border: 1px solid var(--edge);
		border-radius: 5px;
		cursor: ew-resize;
		overflow: hidden;
		touch-action: none;
	}
	/* The tape: ticks every 4px, a longer one every fifth. */
	.nf::after {
		content: '';
		position: absolute;
		inset: auto 0 0 0;
		height: 5px;
		background:
			repeating-linear-gradient(90deg, var(--tint) 0 1px, transparent 1px 20px) var(--run) 0 / 100% 5px,
			repeating-linear-gradient(90deg, var(--tint) 0 1px, transparent 1px 4px) var(--run) 100% / 100% 2px no-repeat;
		background-repeat: repeat-x;
		opacity: 0;
		pointer-events: none;
	}
	.nf:hover::after {
		opacity: 0.35;
	}
	.nf.scrubbing::after {
		opacity: 0.9;
	}
	.nf:hover {
		background: var(--bg-3);
	}
	.nf:focus-within {
		border-color: var(--brass);
		background: var(--bg-0);
		cursor: text;
	}
	.nf:focus-within::after {
		opacity: 0;
	}
	.disabled {
		opacity: 0.4;
		pointer-events: none;
	}
	.tag {
		flex: none;
		min-width: 13px;
		font-size: 11.5px;
		font-weight: 600;
		color: var(--tint);
		user-select: none;
	}
	input {
		flex: 1;
		width: 100%;
		min-width: 0;
		padding: 0;
		background: none;
		border: 0;
		outline: 0;
		color: var(--ink-0);
		font: 500 12.5px/1 var(--font-body);
		font-variant-numeric: tabular-nums;
		text-align: right;
		cursor: inherit;
	}
	/* The whole field takes the press, so a drag can start on the digits. */
	input:not(:focus) {
		pointer-events: none;
	}
	input::placeholder {
		color: var(--ink-1);
		opacity: 1;
	}
	.unit {
		flex: none;
		margin-left: 1px;
		font-size: 11px;
		color: var(--ink-1);
	}
</style>
