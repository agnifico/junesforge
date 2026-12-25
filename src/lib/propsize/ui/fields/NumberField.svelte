<script lang="ts">
	/**
	 * A number you can type, nudge or drag.
	 *
	 * Drag sideways anywhere on it and the tape slides under a fixed needle,
	 * which always points at the value: tall ticks are whole numbers, middling
	 * ones are halves. Click to type; sums work, and so do "*2" and "+0.1". Arrow keys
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
		ticks,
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
		/** Pixels per step, and how many steps between middling and tall ticks. */
		ticks?: { px: number; mid: number; tall: number };
		mixed?: boolean;
		disabled?: boolean;
		onchange: (v: number) => void;
	} = $props();

	let input: HTMLInputElement;
	let draft = $state<string | null>(null);
	let scrubbing = $state(false);
	/** Counting in whole numbers gets one wide notch each. Anything finer is
	 *  marked like a ruler. */
	let tape = $derived.by(() => {
		if (ticks) return ticks;
		if (step >= 1) return { px: 12, mid: 1, tall: 5 };
		const whole = Math.round(1 / step);
		return { px: whole > 12 ? 4 : 8, mid: whole / 2, tall: whole };
	});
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
			v += (dx / tape.px) * step * (ev.shiftKey ? 10 : ev.altKey ? 0.1 : 1);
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
	style:--run="{(mixed ? 0 : -value / step) * tape.px}px"
	style:--short="{tape.px}px"
	style:--mid="{tape.px * tape.mid}px"
	style:--tall="{tape.px * tape.tall}px"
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
		height: 32px;
		padding: 0 7px 3px;
		background: var(--bg-2);
		border: 1px solid var(--edge);
		border-radius: 5px;
		cursor: ew-resize;
		overflow: hidden;
		touch-action: none;
	}
	/* The tape. Each layer is one tick drawn in the middle of its own tile, so
	   the tiles meet without a seam and a tick at the value sits dead centre. */
	.nf::before,
	.nf::after {
		content: '';
		position: absolute;
		bottom: 0;
		opacity: 0;
		pointer-events: none;
		transition: opacity 0.1s;
	}
	.nf::before {
		--tick: linear-gradient(90deg, transparent calc(50% - 0.5px), var(--tint) 0 calc(50% + 0.5px), transparent 0);
		left: 0;
		right: 0;
		height: 7px;
		background:
			var(--tick) calc(50% + var(--run)) 100% / var(--tall) 7px repeat-x,
			var(--tick) calc(50% + var(--run)) 100% / var(--mid) 5px repeat-x,
			var(--tick) calc(50% + var(--run)) 100% / var(--short) 2.5px repeat-x;
		mask: linear-gradient(90deg, transparent, #000 25% 75%, transparent);
	}
	/* The needle. */
	.nf::after {
		left: calc(50% - 1px);
		width: 2px;
		height: 9px;
		background: var(--brass-hi);
	}
	.nf:hover::before {
		opacity: 0.6;
	}
	.nf:hover::after {
		opacity: 0.9;
	}
	.nf.scrubbing::before,
	.nf.scrubbing::after {
		opacity: 1;
	}
	.nf:hover {
		background: var(--bg-3);
	}
	.nf:focus-within {
		border-color: var(--brass);
		background: var(--bg-0);
		cursor: text;
	}
	.nf:focus-within::before,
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
