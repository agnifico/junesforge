<script lang="ts">
	/**
	 * A number you can type, nudge or drag.
	 *
	 * Drag sideways anywhere on it and the tape slides under a fixed needle:
	 * tall ticks are whole numbers, middling ones are halves. The tape goes
	 * with the pointer and only settles on the value when you let go, because
	 * a tape that jumps a whole tick at a time looks as if it never moved. Click to type; sums work, and so do "*2" and "+0.1". Arrow keys
	 * step, Shift steps by ten, Alt by a tenth.
	 */
	import { readNumber, round3 } from '$lib/propsize/core/utils';

	let {
		label,
		name = label,
		value,
		step = 0.1,
		min = -Infinity,
		max = Infinity,
		tint = '',
		unit = '',
		ticks,
		mixed = false,
		disabled = false,
		plate = false,
		onchange
	}: {
		label: string;
		/** Spoken name, when the visible label is a single letter. */
		name?: string;
		value: number;
		step?: number;
		min?: number;
		max?: number;
		tint?: string;
		unit?: string;
		/** Pixels per step, and how many steps between middling and tall ticks. */
		ticks?: { px: number; mid: number; tall: number };
		mixed?: boolean;
		disabled?: boolean;
		/** The number sits on a raised plate of its own, with the ruler coming out
		 *  from under it. For a field with room around it. */
		plate?: boolean;
		onchange: (v: number) => void;
	} = $props();

	let input: HTMLInputElement;
	let draft = $state<string | null>(null);
	/** Where the pointer has dragged to, before rounding. Null when it hasn't. */
	let pulled = $state<number | null>(null);
	let scrubbing = $derived(pulled !== null);
	/** Counting in whole numbers gets one wide notch each. Anything finer is
	 *  marked like a ruler. */
	let tape = $derived.by(() => {
		if (ticks) return ticks;
		if (step >= 1) return { px: 12, mid: 1, tall: 5 };
		const whole = Math.round(1 / step);
		return { px: whole > 12 ? 4 : 8, mid: whole / 2, tall: whole };
	});
	let shown = $derived(draft ?? (mixed ? '' : String(round3(value))));

	const put = (v: number) => onchange(round3(Math.min(max, Math.max(min, v))));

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
			let from = (draft !== null && readNumber(draft, value)) || value;
			// The smallest value is often off the scale (0.01, then 0.05), and
			// counting up from it would miss every round number after.
			if (from === min) from = Math.floor(min / step) * step;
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
			v += (dx / tape.px) * step * (ev.shiftKey ? 10 : ev.altKey ? 0.1 : 1);
			v = Math.min(max, Math.max(min, v));
			pulled = v;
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
			pulled = null;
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
	class:plate
	style:--tint={tint || 'var(--ink-1)'}
	style:--run="{(mixed ? 0 : -(pulled ?? value) / step) * tape.px}px"
	style:--short="{tape.px}px"
	style:--mid="{tape.px * tape.mid}px"
	style:--tall="{tape.px * tape.tall}px"
	{onpointerdown}
>
	<span class="face" aria-hidden="true"></span>
	{#if label}<span class="tag" aria-hidden="true">{label}</span>{/if}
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
	/* The field keeps this size in the layout. Its face is what grows. */
	.nf {
		position: relative;
		display: flex;
		align-items: center;
		min-width: 0;
		height: 32px;
		padding: 0 8px 3px;
		cursor: ew-resize;
		touch-action: none;
	}
	.nf:hover,
	.nf.scrubbing {
		z-index: 5;
	}
	.nf > :not(.face) {
		position: relative;
	}
	/* Grows down over whatever is below to make room for the ruler. It lets the
	   pointer through, so reaching for something underneath just closes it. */
	.face {
		position: absolute;
		inset: 0;
		background: var(--control);
		border: 1px solid var(--edge);
		border-radius: 5px;
		overflow: hidden;
		pointer-events: none;
	}
	.nf:hover:not(:focus-within) .face,
	.nf.scrubbing .face {
		bottom: -14px;
		background: var(--control-hi);
		border-color: var(--line);
		box-shadow: 0 8px 18px rgba(0, 0, 0, 0.45);
	}
	.nf:focus-within .face {
		border-color: var(--accent);
		background: var(--well);
	}
	/* The tape. Each layer is one tick drawn in the middle of its own tile, so
	   the tiles meet without a seam and a tick at the value sits dead centre. */
	.face::before,
	.face::after {
		content: '';
		position: absolute;
		bottom: 0;
		opacity: 0;
	}
	.face::before {
		--tick: linear-gradient(90deg, transparent calc(50% - 0.5px), var(--tint) 0 calc(50% + 0.5px), transparent 0);
		left: 0;
		right: 0;
		height: 12px;
		background:
			var(--tick) calc(50% + var(--run)) 100% / var(--tall) 12px repeat-x,
			var(--tick) calc(50% + var(--run)) 100% / var(--mid) 8px repeat-x,
			var(--tick) calc(50% + var(--run)) 100% / var(--short) 4px repeat-x;
		mask: linear-gradient(90deg, transparent, #000 25% 75%, transparent);
	}
	/* The needle: a point sitting on a stem, so it can't pass for a tick. */
	.face::after {
		left: calc(50% - 4px);
		width: 8px;
		height: 18px;
		background: var(--accent-hi);
		clip-path: polygon(0 0, 100% 0, 62.5% 28%, 62.5% 100%, 37.5% 100%, 37.5% 28%);
	}
	.nf:hover:not(:focus-within) .face::before {
		opacity: 0.65;
	}
	.nf:hover:not(:focus-within) .face::after,
	.nf.scrubbing .face::before,
	.nf.scrubbing .face::after {
		opacity: 1;
	}
	@media (prefers-reduced-motion: no-preference) {
		.face {
			transition: bottom 0.13s ease-out;
		}
		.face::before,
		.face::after {
			transition: opacity 0.13s;
		}
		/* Settling after a drag, and sliding for the arrow keys. */
		.nf:not(.scrubbing) .face::before {
			transition:
				opacity 0.13s,
				background-position 0.22s ease-out;
		}
		/* A beat before opening, so crossing a panel doesn't set off every field. */
		.nf:hover .face,
		.nf:hover .face::before,
		.nf:hover .face::after {
			transition-delay: 0.05s, 0s;
		}
	}
	.nf:focus-within {
		cursor: text;
	}
	/* Two surfaces: a darker base the ruler slides out of, and the number on a
	   lighter plate standing on it. */
	.plate {
		align-items: flex-start;
		height: 40px;
		padding: 0 8px;
	}
	.plate .face,
	.nf.plate:hover:not(:focus-within) .face,
	.nf.plate.scrubbing .face,
	.nf.plate:focus-within .face {
		top: 8px;
		background: var(--well);
		border-color: var(--line);
	}
	.plate .tag {
		margin-top: 8px;
		line-height: 31px;
	}
	.plate input {
		height: 33px;
		padding: 0 10px;
		background: var(--control-hi);
		border: 1px solid var(--line);
		border-radius: 5px;
		box-shadow: 0 2px 5px rgba(0, 0, 0, 0.3);
	}
	.plate:focus-within input {
		border-color: var(--accent);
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
