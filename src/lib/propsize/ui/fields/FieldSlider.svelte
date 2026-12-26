<script lang="ts">
	import { round3 } from '$lib/propsize/core/utils';

	let {
		label,
		value,
		min,
		max,
		step,
		int = false,
		unit = '',
		mixed = false,
		note = '',
		oninput
	}: {
		label: string;
		value: number;
		min: number;
		max: number;
		step: number;
		int?: boolean;
		unit?: string;
		mixed?: boolean;
		/** A line underneath saying what it does. */
		note?: string;
		oninput: (v: number) => void;
	} = $props();
	const id = $props.id();

	/** Notches at round numbers, as close together as still reads: every whole
	 *  number for a short count, 15° at a time for an angle. Each row is the
	 *  gap, then how many of them make a middling and a tall one. */
	const NICE = [[0.01, 5, 10], [0.02, 5, 10], [0.05, 2, 10], [0.1, 5, 10], [0.2, 5, 10], [0.5, 2, 10], [1, 5, 10], [2, 5, 10], [5, 2, 10], [10, 5, 10]];
	const TURNS = [[5, 3, 9], [15, 3, 6]];
	let notches = $derived.by(() => {
		const room = max - min;
		if (!(room > 0)) return '';
		const list = (unit === '°' ? TURNS : NICE).filter(([gap]) => !int || gap >= 1);
		const [gap, mid, tall] = list.find(([g]) => room / g <= 36) ?? list[list.length - 1];
		let d = '';
		for (let n = Math.ceil(min / gap - 1e-6); n * gap <= max + 1e-6; n++) {
			const half = n % tall === 0 ? 6 : n % mid === 0 ? 4.5 : 3;
			d += `M${round3((n * gap - min) / room)} ${10 - half}v${half * 2}`;
		}
		return d;
	});

	// The slider's own step is for dragging comfortably; it shouldn't cap how
	// precise a value can be. Typing into the box is the exact path, so the
	// track gets a fine step and min/max become soft limits — a typed value may
	// sit past the end of the track, the way parametric editors usually work.
	let sliderStep = $derived(int ? Math.max(1, Math.round(step)) : Math.min(step, 0.01));

	// While the box has focus its raw text wins, so partial input like "0." or
	// "1.20" isn't reformatted from under the cursor mid-keystroke.
	let typing = $state<string | null>(null);
	let shown = $derived(typing ?? String(int ? Math.round(value) : round3(value)));

	function commit(raw: string, clampToMin: boolean) {
		if (raw.trim() === '') return;
		const v = int ? parseInt(raw, 10) : parseFloat(raw);
		if (!Number.isFinite(v)) return;
		// Mid-typing we only block values that would break the geometry
		// (negative sizes, too few segments). The full clamp waits for commit,
		// so typing "0.5" isn't snapped to the minimum at the "0" keystroke.
		oninput(clampToMin || int ? Math.max(min, v) : Math.max(0, v));
	}

	/** The notches come out while it's moving and go again soon after. */
	let moving = $state(false);
	let rest: ReturnType<typeof setTimeout> | undefined;
	function settle() {
		clearTimeout(rest);
		rest = setTimeout(() => (moving = false), 450);
	}
	$effect(() => () => clearTimeout(rest));

	function onSlider(e: Event) {
		typing = null;
		clearTimeout(rest);
		moving = true;
		const raw = (e.currentTarget as HTMLInputElement).value;
		oninput(int ? parseInt(raw, 10) : parseFloat(raw));
	}
	function onNumberInput(e: Event) {
		const raw = (e.currentTarget as HTMLInputElement).value;
		typing = raw;
		commit(raw, false);
	}
	function onNumberBlur(e: Event) {
		commit((e.currentTarget as HTMLInputElement).value, true);
		typing = null;
	}
</script>

<div class="field">
	<div class="field-label">
		<span class="fname">{label}</span>
		{#if mixed}
			<span class="fval">mixed</span>
		{:else}
			<span class="fnum-wrap">
				<input
					class="fnum"
					type="number"
					aria-label={label}
					step={int ? 1 : 'any'}
					value={shown}
					oninput={onNumberInput}
					onblur={onNumberBlur}
					onkeydown={(e) => {
						if (e.key === 'Enter') (e.currentTarget as HTMLInputElement).blur();
					}}
				/>{#if unit}<span class="funit">{unit}</span>{/if}
			</span>
		{/if}
	</div>
	<div class="rail" class:moving>
		<svg viewBox="0 0 1 20" preserveAspectRatio="none" aria-hidden="true"><path d={notches} /></svg>
		<input type="range" aria-label={label} aria-describedby={note ? id : undefined} {min} {max} step={sliderStep} {value} oninput={onSlider} onchange={settle} onpointerup={settle} onblur={settle} />
	</div>
	{#if note}<p class="field-note" {id}>{note}</p>{/if}
</div>

<style>
	.rail {
		position: relative;
		height: 20px;
	}
	/* The line. The notches cross it and share its colour, so the two read as
	   one ruler. */
	.rail::before {
		content: '';
		position: absolute;
		inset: 9px 0;
		border-radius: 1px;
		background: var(--control-hi);
	}
	/* The marker's middle stops half its own width short of each end. */
	svg {
		position: absolute;
		left: 3px;
		width: calc(100% - 6px);
		height: 20px;
		overflow: visible;
		opacity: 0;
	}
	path {
		stroke: var(--ink-2);
		stroke-width: 1px;
		vector-effect: non-scaling-stroke;
	}
	.moving::before {
		background: var(--ink-2);
	}
	.moving svg {
		opacity: 1;
	}
	.rail input {
		position: relative;
		display: block;
		margin: 0;
	}
	@media (prefers-reduced-motion: no-preference) {
		.rail::before,
		svg {
			transition:
				opacity 0.18s,
				background 0.18s;
		}
	}
</style>
