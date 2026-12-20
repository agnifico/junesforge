<script>
	import { design as c } from '../content.js';
	import BrandMark from '../BrandMark.svelte';

	/* `tone`: 'light' (the default, which /legacy2 still shows) is cream
	   copy beside the mark on dark rust. 'dark' (home, since 2026-12-20)
	   is one surface under both halves (the screen's ground: black now,
	   brick before), no grain of its own, with the mark's orange for
	   the accents. */
	let { tone = 'light' } = $props();
	const light = $derived(tone === 'light');
</script>

{#if light}<div class="jf-grain on-light"></div>{/if}

<div class="jf-split" class:brick={!light}>
	<div class="jf-split-text jf-scroll jf-pad jf-in">
		<div class="head">
			<span class="mk" class:jf-rust={light}>{c.index}</span><span>{c.kicker}</span>
		</div>
		<h2 class="jf-display">{c.heading}</h2>
		<p class="jf-lede" class:on-light={light}>{c.lede}</p>

		<div class="jf-list" class:on-light={light}>
			{#each c.items as it}
				<div class="jf-row">
					<span class="jf-row-n mk" class:jf-rust={light}>{it.n}</span>
					<div style="flex:1 1 auto; min-width:0">
						<div class="jf-row-title">{it.title}</div>
						<div class="jf-row-blurb">{it.blurb}</div>
					</div>
				</div>
			{/each}
			<!-- the mini branding kit: one more row, its "New" where a number goes -->
			<a class="jf-row kit" href={c.kit.href}>
				<span class="jf-row-n mk" class:jf-rust={light}>{c.kit.tag}</span>
				<div style="flex:1 1 auto; min-width:0">
					<div class="jf-row-title">{c.kit.title}</div>
					<div class="jf-row-blurb">{c.kit.line}</div>
					<div class="go">{c.kit.cta} <span class="arr" aria-hidden="true">→</span></div>
				</div>
			</a>
		</div>
	</div>

	<div class="jf-side art">
		<div class="art-inner">
			<BrandMark label={c.art.caption} />
		</div>
	</div>
</div>

<style>
	.head {
		display: flex;
		align-items: baseline;
		gap: 14px;
		font-family: var(--mono);
		font-size: 10.5px;
		letter-spacing: 0.22em;
		text-transform: uppercase;
		color: var(--stone-dk);
	}
	.kit {
		color: inherit;
		text-decoration: none;
	}
	.kit .jf-row-n {
		text-transform: uppercase;
	}
	.go {
		margin-top: 8px;
		font-family: var(--mono);
		font-size: 11px;
		letter-spacing: 0.18em;
		text-transform: uppercase;
		color: var(--rust);
	}
	.arr {
		display: inline-block;
		transition: transform 0.2s ease;
	}
	.kit:hover .arr {
		transform: translateX(3px);
	}
	.kit:focus-visible {
		outline: 2px solid var(--rust);
		outline-offset: 2px;
	}
	@media (prefers-reduced-motion: reduce) {
		.arr {
			transition: none;
		}
	}
	.art {
		background: var(--dark-rust);
	}
	/* ---- brick tone (home) -------------------------------------
	   Accents take the mark's own orange (6.3:1 on the brick): the
	   emerald and the deck's rust both fought the terracotta. Hover is
	   a white wash rather than the dark list's green one. */
	.brick {
		--accent: #ff9e49;
	}
	.brick .head {
		color: rgba(244, 244, 241, 0.62);
	}
	.brick .mk,
	.brick .go {
		color: var(--accent);
	}
	.brick .jf-lede,
	.brick .jf-row-blurb {
		color: rgba(244, 244, 241, 0.74);
	}
	.brick .jf-row {
		padding-block: clamp(14px, 1.8vw, 24px);
	}
	.brick .jf-row:hover {
		background: rgba(244, 244, 241, 0.06);
	}
	.brick .kit:focus-visible {
		outline-color: var(--accent);
	}
	.brick .art {
		background: none;
	}
	/* the mark at a medium size, with room all round it */
	.brick .art-inner {
		padding: clamp(56px, 20%, 180px);
	}
	/* Wide enough: each title with its line beside it, not under it. */
	@media (min-width: 1100px) {
		.brick .jf-row > div {
			display: grid;
			grid-template-columns: minmax(0, 0.85fr) minmax(0, 1.15fr);
			column-gap: clamp(20px, 2.4vw, 36px);
			align-items: baseline;
		}
		.brick .jf-row-title {
			font-size: clamp(22px, 1.9vw, 28px);
		}
		.brick .go {
			grid-column: 2;
		}
	}
	.art-inner {
		position: absolute;
		inset: 0;
		/* Vector now, so it is sized by padding rather than by cropping: the
		   mark simply fits whatever box is left and centres itself. */
		display: grid;
		place-items: center;
		padding: clamp(28px, 7%, 90px);
		transform: translate(calc(var(--px) * -14px), calc(var(--py) * -12px));
		transition: transform 0.6s ease-out;
	}
	@media (max-width: 760px) {
		/* No pointer parallax on a touch screen, and a tighter inset so the mark
		   fills the short strip properly. */
		.art-inner {
			padding: 20px;
			transform: none;
		}
		.brick .art-inner {
			padding: 32px;
		}
	}
</style>
