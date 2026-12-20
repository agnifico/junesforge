<script>
	/* =========================================================
	   05 · WORK: one long wall, everything on show at once.
	   Websites first, in the biggest boxes. Each is the live page,
	   which scrolls through itself under the pointer (or keyboard
	   focus) and opens full-screen on a click, in a <dialog> with a
	   link to open it in a new tab.
	   Then every other project, in a mosaic 4 across (2 on a phone)
	   that runs down the page with no paging, and grows as work is
	   added. The arrow keys move between tiles. A tile opens its
	   project's card in a <dialog>, which closes with Esc, the ×, or
	   a click on the backdrop, and hands focus back to the tile.
	   The card: a feature carousel (the first three images) beside
	   the text, then the rest in a framed gallery below. The card
	   scrolls; the page under it is held still while it is open, so
	   the wheel only ever moves what the pointer is over.
	   Copy is in content.js (work). The old one-card carousel is in
	   Work.svelte.bak-2026-11-04.
	   ========================================================= */
	import { work as c } from '../content.js';
	import LivePreview from '../LivePreview.svelte';

	const external = (href) => /^https?:/.test(href);

	/* Websites in threes: one big beside two stacked, the big one on
	   the left, then on the right, and so on. A last group of two
	   shares a row; one on its own takes the whole width. */
	const sites = (c.sites || []).map((s, k) => {
		const group = Math.floor(k / 3);
		const left = c.sites.length - group * 3; // in this group and after it
		const size = left >= 3 ? (k % 3 === 0 ? 'big' : 'small') : left === 2 ? 'half' : 'full';
		return { ...s, size, flip: size === 'big' && group % 2 === 1 };
	});

	/* The mosaic, laid out six tiles at a time. s = 1×1, w = 2 wide,
	   b = 2×2, f = a whole block. Each layout fills a block of 4×2
	   cells (2×4 on a phone), so the wall never has a hole, the end
	   included. */
	const SHAPES = {
		1: ['f'],
		2: ['b', 'b'],
		3: ['b', 'w', 'w'],
		4: ['w', 'w', 'w', 'w'],
		5: ['b', 's', 's', 's', 's'],
		6: ['w', 's', 's', 's', 's', 'w']
	};
	const PER_BLOCK = 6;

	const items = c.items
		.filter((it) => !it.hidden)
		.map((it) => {
			const all = it.images || [];
			return {
				...it,
				cover: all[0] ?? null,
				feature: all.slice(0, 3), // the carousel beside the text
				rest: all.slice(3), // the framed gallery below it
				// logos are shown whole in the card, not cropped
				logo: it.kind === 'Client'
			};
		});

	const tiles = [];
	for (let k = 0; k < items.length; k += PER_BLOCK) {
		const group = items.slice(k, k + PER_BLOCK);
		const shapes = SHAPES[group.length];
		group.forEach((it, j) => tiles.push({ it, shape: shapes[j] }));
	}

	let wall;
	let sheet; // the project card's <dialog>
	let viewer; // the full-screen website's <dialog>
	let open = $state(null); // the project in the card
	let viewing = $state(null); // the website full-screen
	let hot = $state(null); // the website gliding, under the pointer or the keyboard
	let strip = $state(); // the card's carousel
	let slide = $state(0);
	// each gallery picture's width ÷ height, read when it loads
	let ratio = $state({});

	const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

	// Arrow keys step through the tiles in order.
	function onKey(e) {
		const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
		if (!d) return;
		const all = [...wall.querySelectorAll('.tile')];
		const next = all[all.indexOf(e.currentTarget) + d];
		if (next) {
			e.preventDefault();
			next.focus();
		}
	}

	function show(it) {
		open = it;
		slide = 0;
		sheet.showModal();
		sheet.scrollTop = 0;
	}

	// a mouse or a pen glides the page; a finger's tap goes straight to the full view
	const enter = (e, s) => e.pointerType !== 'touch' && (hot = s.site);
	// the keyboard glides it too; a click's focus doesn't (:focus-visible tells them apart)
	const focus = (e, s) => e.currentTarget.matches(':focus-visible') && (hot = s.site);
	const leave = (s) => hot === s.site && (hot = null);

	function view(s) {
		hot = null;
		viewing = s;
		viewer.showModal();
	}
	/* With the focus inside the website, Esc goes to the website's own
	   page and never reaches this dialog, so the dialog listens there too. */
	function onViewLoad(e) {
		try {
			e.currentTarget.contentWindow.addEventListener('keydown', (k) => {
				if (k.key === 'Escape') viewer.close();
			});
		} catch {
			// another site's page: Esc works once the focus is back out here
		}
	}

	function step(k) {
		if (!strip || k < 0 || k >= open.feature.length) return;
		strip.scrollTo({ left: k * strip.clientWidth, behavior: still() ? 'auto' : 'smooth' });
	}
	const onStrip = () => (slide = Math.round(strip.scrollLeft / strip.clientWidth));
	// a click on the backdrop lands on the dialog itself, not its card
	const onBackdrop = (e) => e.target === sheet && sheet.close();
</script>

<div class="jf-s">
	<div class="jf-s-wrap wide">
		<div class="jf-s-head jf-in">
			<h2 class="jf-s-h2" id="work-heading">{c.heading}</h2>
		</div>

		{#if sites.length}
			<div class="sites">
				{#each sites as s (s.site)}
					<div class="site {s.size}" class:flip={s.flip}>
						<LivePreview src={s.site} playing={hot === s.site} />
						<!-- over the preview rather than round it, so the iframe
						     isn't inside a button -->
						<button
							type="button"
							class="hit"
							aria-haspopup="dialog"
							onclick={() => view(s)}
							onpointerenter={(e) => enter(e, s)}
							onpointerleave={() => leave(s)}
							onfocus={(e) => focus(e, s)}
							onblur={() => leave(s)}
						>
							<span class="cap">
								<span class="kind" data-kind={s.kind}>{s.kind}</span>
								<span class="title">{s.title}</span>
								<span class="type">{s.type}</span>
							</span>
						</button>
					</div>
				{/each}
			</div>
		{/if}

		<div class="wall" bind:this={wall}>
			{#each tiles as { it, shape } (it.title)}
				<button
					type="button"
					class="tile t-{shape}"
					aria-haspopup="dialog"
					onclick={() => show(it)}
					onkeydown={onKey}
				>
					{#if it.cover}
						<!-- the tile names the project; the card carries the full descriptions -->
						<img src={it.cover.src} alt="" loading="lazy" />
					{/if}
					<span class="cap">
						<span class="kind" data-kind={it.kind}>{it.kind}</span>
						<span class="title">{it.title}</span>
						<span class="type">{it.type}</span>
					</span>
				</button>
			{/each}
		</div>
	</div>
</div>

<!-- A website, full-screen and live. Esc, the × or a click on the
     edge closes it. -->
<dialog
	class="viewer"
	bind:this={viewer}
	onclick={(e) => e.target === viewer && viewer.close()}
	onclose={() => (viewing = null)}
	aria-label={viewing?.title}
>
	{#if viewing}
		<div class="vbar">
			<!-- first, so it takes the focus when the view opens -->
			<button type="button" class="x" aria-label={c.view.close} onclick={() => viewer.close()}></button>
			<p class="vname">
				<span class="kind" data-kind={viewing.kind}>{viewing.kind}</span>
				{viewing.title}
			</p>
			<a class="vnew" href={viewing.site} target="_blank" rel="noopener">
				{c.view.newTab} <span aria-hidden="true">↗</span>
			</a>
		</div>
		<iframe src={viewing.site} title={viewing.title} onload={onViewLoad}></iframe>
	{/if}
</dialog>

<!-- a click on the backdrop closes it; Esc works on its own -->
<dialog class="sheet" bind:this={sheet} onclick={onBackdrop} onclose={() => (open = null)} aria-labelledby="work-card-title">
	{#if open}
		<article class="card">
			<!-- first in the card, so it takes the focus when the card opens;
			     sticky, so it stays in reach while the card scrolls -->
			<div class="bar">
				<button type="button" class="x" aria-label="Close" onclick={() => sheet.close()}></button>
			</div>

			<div class="top">
				<div class="visual" class:logo={open.logo}>
					{#if open.feature.length}
						<!-- a sideways scroll with snap points: swipe or trackpad;
						     the keyboard has the buttons and the dots -->
						<div
							class="strip"
							bind:this={strip}
							onscroll={onStrip}
							role="group"
							aria-label="{open.title}: images"
						>
							{#each open.feature as im (im.src)}
								<img src={im.src} alt={im.alt} />
							{/each}
						</div>
						{#if open.feature.length > 1}
							<button
								type="button"
								class="step prev"
								aria-label="Previous image"
								aria-disabled={slide === 0}
								onclick={() => step(slide - 1)}
							>
								<span aria-hidden="true">←</span>
							</button>
							<button
								type="button"
								class="step next"
								aria-label="Next image"
								aria-disabled={slide === open.feature.length - 1}
								onclick={() => step(slide + 1)}
							>
								<span aria-hidden="true">→</span>
							</button>
							<div class="dots">
								{#each open.feature as im, k (im.src)}
									<button
										type="button"
										aria-label="Image {k + 1} of {open.feature.length}"
										aria-current={k === slide ? 'true' : undefined}
										onclick={() => step(k)}
									></button>
								{/each}
							</div>
						{/if}
					{/if}
				</div>

				<div class="body">
					<div class="tags">
						<span class="kind" data-kind={open.kind}>{open.kind}</span>
						<span>{open.type}</span>
					</div>
					<h3 id="work-card-title">{open.title}</h3>
					<dl>
						<div>
							<dt>Brief</dt>
							<dd>{open.brief}</dd>
						</div>
						<div>
							<dt>What I did</dt>
							<dd>{open.did}</dd>
						</div>
					</dl>
					<div class="links">
						{#each open.links as l, k (l.href)}
							<a
								class:go={k === 0}
								href={l.href}
								target={external(l.href) ? '_blank' : undefined}
								rel={external(l.href) ? 'noopener noreferrer' : undefined}
							>
								{l.label} <span aria-hidden="true">↗</span>
							</a>
						{/each}
					</div>
				</div>
			</div>

			{#if open.rest.length}
				<section class="more" aria-labelledby="work-more">
					<h4 id="work-more">More from {open.title}</h4>
					<!-- Justified rows in one frame: each picture keeps its own
					     shape, every row comes out the same height, and the frame,
					     the gaps and the edge are all one width. -->
					<div class="gallery">
						{#each open.rest as im (im.src)}
							<figure style="--r:{ratio[im.src] ?? 1.6}">
								<img
									src={im.src}
									alt={im.alt}
									loading="lazy"
									onload={(e) =>
										(ratio[im.src] = e.currentTarget.naturalWidth / e.currentTarget.naturalHeight)}
								/>
							</figure>
						{/each}
					</div>
				</section>
			{/if}
		</article>
	{/if}
</dialog>

<style>
	/* Wider than the other sections: Work is the one that gets the room.
	   The mosaic's rows are sized from this box's width (cqi). */
	.wide {
		--gap: clamp(14px, 2.2vw, 32px);
		max-width: 1560px;
		container-type: inline-size;
	}

	/* ---- the websites: 12 columns, a big one 7 wide and 2 tall ----
	   (it was 4 of 6: a little smaller now, the stacked pair a little
	   larger) */
	.sites {
		display: grid;
		grid-template-columns: repeat(12, minmax(0, 1fr));
		grid-auto-flow: dense; /* the stacked pair fills in beside a big one on the right */
		gap: var(--gap);
		margin-bottom: var(--gap);
	}
	.site {
		position: relative;
		min-width: 0;
		border-radius: 12px;
		overflow: hidden;
		background: #1c1614;
	}
	.small {
		grid-column: span 5;
		aspect-ratio: 16 / 10;
	}
	/* no ratio of its own: as tall as the two stacked beside it */
	.big {
		grid-column: span 7;
		grid-row: span 2;
	}
	.big.flip {
		grid-column: 6 / span 7;
	}
	.half {
		grid-column: span 6;
		aspect-ratio: 16 / 10;
	}
	.full {
		grid-column: span 12;
		aspect-ratio: 21 / 9;
	}
	/* the button lies over the whole box; the ring goes on the box, which clips */
	.hit {
		position: absolute;
		inset: 0;
		z-index: 1;
		display: block;
		width: 100%;
		padding: 0;
		border: 0;
		background: none;
		color: var(--s-white);
		font: inherit;
		text-align: left;
		cursor: pointer;
	}
	.hit:focus-visible {
		outline: none;
	}
	.site:has(.hit:focus-visible) {
		outline: 2px solid var(--s-white);
		outline-offset: 3px;
	}
	.big .title {
		font-size: clamp(24px, 2.6vw, 40px);
	}
	/* the caption steps aside while the page scrolls under the pointer */
	.site .cap {
		transition: opacity 0.35s ease;
	}
	@media (hover: hover) {
		.site:hover .cap {
			opacity: 0;
		}
	}

	/* ---- the mosaic: 4 across, each row two-thirds as tall as a column is wide ---- */
	.wall {
		--cols: 4;
		display: grid;
		grid-template-columns: repeat(var(--cols), minmax(0, 1fr));
		grid-auto-rows: calc((100cqi - (var(--cols) - 1) * var(--gap)) / var(--cols) * 0.68);
		gap: var(--gap);
	}
	.t-w {
		grid-column: span 2;
	}
	.t-b {
		grid-column: span 2;
		grid-row: span 2;
	}
	.t-f {
		grid-column: span 4;
		grid-row: span 2;
	}

	/* ---- a tile ---- */
	.tile {
		position: relative;
		min-width: 0;
		min-height: 0;
		padding: 0;
		border: 0;
		border-radius: 12px;
		overflow: hidden;
		background: #2c1915;
		color: var(--s-white);
		font: inherit;
		text-align: left;
		cursor: pointer;
	}
	.tile img {
		position: absolute;
		inset: 0;
		display: block;
		width: 100%;
		height: 100%;
		/* fill the tile, keep the proportions, crop what spills over, centred */
		object-fit: cover;
		object-position: center;
		transition: transform 0.9s cubic-bezier(0.2, 0.7, 0.2, 1);
	}
	.tile:hover img,
	.tile:focus-visible img {
		transform: scale(1.04);
	}
	.tile:focus-visible {
		outline: 2px solid var(--s-white);
		outline-offset: 3px;
	}

	/* the caption is always there: there is no hover on a phone */
	.cap {
		position: absolute;
		left: 0;
		right: 0;
		bottom: 0;
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 6px;
		padding: 56px clamp(12px, 1.4vw, 18px) clamp(12px, 1.4vw, 18px);
		background: linear-gradient(0deg, rgba(14, 14, 14, 0.88), rgba(14, 14, 14, 0));
	}
	.title {
		font-size: clamp(16px, 1.4vw, 21px);
		font-weight: 800;
		letter-spacing: -0.02em;
		line-height: 1.1;
		text-wrap: balance;
	}
	.t-b .title,
	.t-f .title {
		font-size: clamp(22px, 2.2vw, 32px);
	}
	.type {
		font-size: 13px;
		color: rgba(244, 244, 241, 0.8);
	}
	.t-s .type {
		display: none;
	}

	/* ---- the chip: on the tiles' dark scrim and on the white card ---- */
	.kind {
		padding: 5px 10px;
		border-radius: 999px;
		font-size: 12.5px;
		font-weight: 700;
		background: var(--s-white);
		color: var(--s-black);
	}
	.kind[data-kind='Client'] {
		background: var(--em);
		color: var(--s-black);
	}
	.card .kind {
		background: var(--s-black);
		color: var(--s-white);
	}
	.card .kind[data-kind='Client'] {
		background: var(--em);
		color: var(--s-black);
	}

	/* ---- the card, in its dialog ---- */
	.sheet {
		width: min(1120px, calc(100vw - 32px));
		max-height: calc(100dvh - 32px);
		padding: 0;
		border: 0;
		border-radius: 16px;
		background: #fff;
		color: var(--s-black);
		font-family: var(--grotesk);
		box-shadow: 0 30px 80px rgba(0, 0, 0, 0.5);
		/* the card scrolls itself, and never hands the scroll on to the page */
		overflow-y: auto;
		overscroll-behavior: contain;
	}
	/* While the card or a website is open the page underneath holds
	   still, so a wheel over the backdrop doesn't move the site behind it. */
	:global(html:has(dialog.sheet[open], dialog.viewer[open])) {
		overflow: hidden;
		scrollbar-gutter: stable;
	}
	.sheet::backdrop,
	.viewer::backdrop {
		background: rgba(14, 14, 14, 0.72);
	}
	.sheet[open],
	.viewer[open] {
		animation: pop 0.28s cubic-bezier(0.2, 0.7, 0.2, 1);
	}

	/* ---- a website, full-screen: a bar, then the live page ---- */
	.viewer {
		width: calc(100vw - 32px);
		height: calc(100dvh - 32px);
		max-width: none;
		max-height: none;
		padding: 0;
		border: 0;
		border-radius: 14px;
		overflow: hidden;
		background: var(--s-black);
		color: var(--s-white);
		font-family: var(--grotesk);
		box-shadow: 0 30px 80px rgba(0, 0, 0, 0.5);
	}
	.viewer[open] {
		display: flex;
		flex-direction: column;
	}
	.vbar {
		display: flex;
		align-items: center;
		gap: 12px 20px;
		padding: 10px 12px 10px 20px;
		border-bottom: 1px solid var(--s-line);
	}
	.vname {
		order: 1;
		flex: 1;
		min-width: 0;
		display: flex;
		align-items: center;
		gap: 12px;
		margin: 0;
		font-size: 17px;
		font-weight: 800;
		letter-spacing: -0.01em;
	}
	.vnew {
		order: 2;
		padding-bottom: 2px;
		border-bottom: 1.5px solid currentColor;
		font-size: 15px;
		font-weight: 700;
		color: var(--s-white);
		white-space: nowrap;
	}
	.vnew:hover {
		color: var(--em);
	}
	.vnew:focus-visible {
		outline: 2px solid var(--em);
		outline-offset: 3px;
	}
	/* the card's ×, set in the bar's row instead of over a corner */
	.vbar .x {
		order: 3;
		position: relative;
		top: auto;
		right: auto;
		flex: none;
	}
	.vbar .x:focus-visible {
		outline-color: var(--em);
	}
	.viewer iframe {
		flex: 1;
		width: 100%;
		border: 0;
		background: #fff;
	}
	@keyframes pop {
		from {
			opacity: 0;
			transform: translateY(14px);
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.sheet[open],
		.viewer[open] {
			animation: none;
		}
		.tile img,
		.site .cap {
			transition: none;
		}
		.tile:hover img,
		.tile:focus-visible img {
			transform: none;
		}
	}

	.top {
		display: grid;
		grid-template-columns: minmax(0, 1.55fr) minmax(0, 1fr);
	}
	.bar {
		position: sticky;
		z-index: 3;
		top: 0;
		height: 0;
	}
	.x {
		position: absolute;
		top: 14px;
		right: 14px;
		width: 40px;
		height: 40px;
		border: 1.5px solid var(--s-line-dk);
		border-radius: 50%;
		background: #fff;
		cursor: pointer;
	}
	.x::before,
	.x::after {
		content: '';
		position: absolute;
		left: 12px;
		top: 18px;
		width: 13px;
		height: 1.5px;
		background: var(--s-black);
		transform: rotate(45deg);
	}
	.x::after {
		transform: rotate(-45deg);
	}
	.x:hover {
		border-color: var(--em-ink);
	}
	.x:focus-visible {
		outline: 2px solid var(--em-ink);
		outline-offset: 2px;
	}

	/* at least 16:10, and as tall as the text beside it */
	.visual {
		position: relative;
		align-self: stretch;
		aspect-ratio: 16 / 10;
		border-right: 1px solid var(--s-line-dk);
		background: #e6e6e2;
	}
	.visual.logo {
		background: #fff;
	}
	.strip {
		position: absolute; /* the box sets the size, not the pictures */
		inset: 0;
		display: flex;
		overflow-x: auto;
		overscroll-behavior-x: contain;
		scroll-snap-type: x mandatory;
		scrollbar-width: none;
	}
	.strip::-webkit-scrollbar {
		display: none;
	}
	.strip img {
		flex: 0 0 100%;
		display: block;
		width: 100%;
		height: 100%;
		object-fit: cover;
		scroll-snap-align: start;
	}
	.logo .strip img {
		object-fit: contain;
	}
	.step {
		position: absolute;
		top: 50%;
		display: grid;
		place-items: center;
		width: 40px;
		height: 40px;
		margin-top: -20px;
		padding: 0;
		border: 1.5px solid var(--s-line-dk);
		border-radius: 50%;
		background: #fff;
		color: var(--s-black);
		font: inherit;
		font-size: 16px;
		cursor: pointer;
		transition:
			background-color 0.2s ease,
			color 0.2s ease;
	}
	.step.prev {
		left: 12px;
	}
	.step.next {
		right: 12px;
	}
	.step:hover {
		background: var(--s-black);
		color: var(--s-white);
	}
	.step[aria-disabled='true'] {
		opacity: 0.35;
		cursor: default;
		background: #fff;
		color: var(--s-black);
	}
	.step:focus-visible,
	.dots button:focus-visible {
		outline: 2px solid var(--em-ink);
		outline-offset: 2px;
	}
	.dots {
		position: absolute;
		left: 50%;
		bottom: 12px;
		display: flex;
		padding: 0 4px;
		border-radius: 999px;
		background: rgba(14, 14, 14, 0.62);
		transform: translateX(-50%);
	}
	/* a 24px target round an 8px dot */
	.dots button {
		display: grid;
		place-items: center;
		width: 24px;
		height: 24px;
		padding: 0;
		border: 0;
		background: none;
		cursor: pointer;
	}
	.dots button::before {
		content: '';
		width: 7px;
		height: 7px;
		border-radius: 50%;
		background: rgba(244, 244, 241, 0.5);
		transition:
			width 0.2s ease,
			background-color 0.2s ease;
	}
	.dots button[aria-current='true']::before {
		width: 16px;
		border-radius: 4px;
		background: #fff;
	}

	/* ---- the gallery under the card's top ---- */
	.more {
		padding: clamp(20px, 2.4vw, 32px);
		border-top: 1px solid var(--s-line-dk);
	}
	h4 {
		margin: 0 0 14px;
		font-size: 13px;
		font-weight: 700;
		color: var(--s-grey-dk);
	}
	/* Each figure grows in step with its own width ÷ height (--r), from
	   a basis and up to a cap that are both --r times a height, so every
	   picture in a row ends up the same height and the row fills the
	   frame. A lone picture stops at the cap and sits centred on the
	   frame instead of blowing up to its full width. */
	.gallery {
		--h: 230px; /* the shortest a row gets */
		--cap: 520px; /* the tallest */
		--g: 10px; /* the frame, the gaps and the edge: one width */
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		gap: var(--g);
		padding: var(--g);
		border-radius: calc(var(--g) + 4px);
		background: var(--s-black);
	}
	.gallery figure {
		flex: var(--r) 1 calc(var(--r) * var(--h));
		max-width: calc(var(--r) * var(--cap));
		margin: 0;
	}
	.gallery img {
		display: block;
		width: 100%;
		height: auto;
		aspect-ratio: var(--r);
		object-fit: cover;
		border-radius: 4px;
		background: #222220;
	}

	.body {
		display: flex;
		flex-direction: column;
		padding: clamp(20px, 2.4vw, 32px);
		padding-right: clamp(64px, 5vw, 72px); /* clear of the × */
	}
	.tags {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px 12px;
		font-size: 14px;
		color: var(--s-grey-dk);
	}
	h3 {
		margin: 14px 0 0;
		font-size: clamp(26px, 2.6vw, 36px);
		font-weight: 800;
		letter-spacing: -0.03em;
		line-height: 1.05;
	}
	dl {
		margin: 18px 0 0;
		display: grid;
		gap: 14px;
	}
	dt {
		font-size: 13px;
		font-weight: 700;
		color: var(--s-grey-dk);
	}
	dd {
		margin: 4px 0 0;
		font-size: 16px;
		line-height: 1.45;
		text-wrap: pretty;
	}
	.links {
		margin-top: auto;
		padding-top: 22px;
		display: flex;
		flex-wrap: wrap;
		gap: 10px 20px;
	}
	.links a.go {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		padding: 13px 20px;
		border: 0;
		border-radius: 999px;
		background: var(--s-black);
		color: #fff;
	}
	.links a.go:hover {
		background: var(--em-ink);
		color: #fff;
	}
	.links a {
		font-weight: 700;
		font-size: 16px;
		color: var(--em-ink);
		border-bottom: 1.5px solid currentColor;
		padding-bottom: 2px;
	}
	.links a:hover {
		color: var(--s-black);
	}
	/* the card is white, so the ring takes the dark green */
	.links a:focus-visible {
		outline-color: var(--em-ink);
	}

	/* phone: the websites one under another, upright, in their own phone
	   layout (LivePreview switches at the same width); each block of the
	   mosaic turns on its side, 2 across and 4 down, and the same layouts
	   still fill it; a website opens edge to edge */
	@media (max-width: 760px) {
		.sites {
			grid-template-columns: minmax(0, 1fr);
		}
		.sites .site {
			grid-column: auto;
			grid-row: auto;
			aspect-ratio: 4 / 5;
		}
		.wall {
			--cols: 2;
			grid-auto-rows: calc((100cqi - var(--gap)) / 2 * 0.9);
		}
		.t-f {
			grid-column: span 2;
			grid-row: span 4;
		}
		.viewer {
			width: 100vw;
			height: 100dvh;
			border-radius: 0;
		}
	}
	@media (max-width: 860px) {
		.top {
			grid-template-columns: minmax(0, 1fr);
		}
		.gallery {
			--h: 130px;
			--cap: 360px;
			--g: 6px;
		}
		.visual {
			border-right: 0;
			border-bottom: 1px solid var(--s-line-dk);
		}
		.body {
			padding-right: clamp(20px, 2.4vw, 32px);
		}
	}
</style>
