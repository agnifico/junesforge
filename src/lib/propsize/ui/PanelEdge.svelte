<script lang="ts">
	/**
	 * The edge between a side panel and the viewport. Drag it, or focus it and
	 * use the arrow keys. Double-click puts it back.
	 */
	let {
		area,
		side,
		label,
		value,
		min,
		max,
		onresize,
		onreset,
		ondone,
		sizing = $bindable(false)
	}: {
		/** Which grid column it belongs to. */
		area: 'hier' | 'inspect';
		/** Which side of the window that column is on right now. */
		side: 'left' | 'right';
		label: string;
		value: number;
		min: number;
		max: number;
		onresize: (width: number) => void;
		onreset: () => void;
		ondone: () => void;
		sizing?: boolean;
	} = $props();

	let from = { x: 0, width: 0 };
	let out = $derived(side === 'left' ? 1 : -1);
	const set = (w: number) => onresize(Math.round(Math.min(max, Math.max(min, w))));

	function onpointerdown(e: PointerEvent) {
		if (e.button) return;
		(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
		from = { x: e.clientX, width: value };
		sizing = true;
	}
	function onpointermove(e: PointerEvent) {
		if (sizing) set(from.width + (e.clientX - from.x) * out);
	}
	function stop() {
		if (!sizing) return;
		sizing = false;
		ondone();
	}
	function onkeydown(e: KeyboardEvent) {
		const step = e.shiftKey ? 40 : 10;
		const to = { ArrowRight: value + step * out, ArrowLeft: value - step * out, Home: min, End: max }[e.key];
		if (to === undefined) return;
		e.preventDefault();
		set(to);
		ondone();
	}
</script>

<!-- A separator you can move is a control, whatever the linter thinks. -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
<div
	class="edge {side}"
	class:sizing
	style:grid-area={area}
	role="separator"
	aria-orientation="vertical"
	aria-label={label}
	aria-valuenow={value}
	aria-valuemin={min}
	aria-valuemax={max}
	tabindex="0"
	title="Drag to resize, double-click to reset"
	{onpointerdown}
	{onpointermove}
	onpointerup={stop}
	onpointercancel={stop}
	{onkeydown}
	ondblclick={() => {
		onreset();
		ondone();
	}}
></div>

<style>
	.edge {
		position: relative;
		z-index: 4;
		width: 9px;
		cursor: col-resize;
		touch-action: none;
	}
	.left {
		justify-self: end;
		margin-right: -4px;
	}
	.right {
		justify-self: start;
		margin-left: -4px;
	}
	.edge::after {
		content: '';
		position: absolute;
		inset: 0 3px;
		border-radius: 2px;
		background: var(--accent);
		opacity: 0;
	}
	.edge:hover::after {
		opacity: 0.6;
	}
	.edge:focus-visible {
		outline: 0;
	}
	.edge:focus-visible::after,
	.sizing::after {
		opacity: 1;
		background: var(--accent-hi);
	}
	@media (prefers-reduced-motion: no-preference) {
		.edge::after {
			transition: opacity 0.12s 0.05s;
		}
	}
	/* The panels sit over or under the view here, not beside it. */
	@media (max-width: 860px) {
		.edge {
			display: none;
		}
	}
</style>
