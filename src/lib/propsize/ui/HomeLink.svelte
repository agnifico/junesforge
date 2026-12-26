<script lang="ts">
	/**
	 * The app's mark, top left. It goes to the home page, and hovering or
	 * tabbing to it says so and explains the name.
	 */
	import Logo from './Logo.svelte';

	let link: HTMLAnchorElement;
	let card: HTMLDivElement;
	let open = $state(false);
	let timer: ReturnType<typeof setTimeout> | undefined;

	function show(delay: number) {
		clearTimeout(timer);
		if (open) return;
		timer = setTimeout(() => {
			const r = link.getBoundingClientRect();
			card.style.left = `${r.right + 6}px`;
			card.style.top = `${r.bottom + 6}px`;
			card.showPopover();
			open = true;
		}, delay);
	}
	/** The short wait lets the pointer cross onto the card to read or copy it. */
	function hide(delay = 160) {
		clearTimeout(timer);
		if (!open) return;
		timer = setTimeout(() => {
			card.hidePopover();
			open = false;
		}, delay);
	}
	$effect(() => () => clearTimeout(timer));
</script>

<svelte:window
	onkeydowncapture={(e) => {
		if (e.key !== 'Escape' || !open) return;
		hide(0);
		e.stopPropagation();
	}}
/>

<a
	href="/joratali"
	aria-label="Joratali home"
	aria-describedby="about-name"
	bind:this={link}
	onpointerenter={(e) => e.pointerType === 'mouse' && show(220)}
	onpointerleave={() => hide()}
	onfocus={() => link.matches(':focus-visible') && show(0)}
	onblur={() => hide(0)}
>
	<span class="mark"><Logo /></span>
</a>
<div class="card" id="about-name" role="tooltip" popover="manual" bind:this={card} onpointerenter={() => clearTimeout(timer)} onpointerleave={() => hide()}>
	<p class="go">Click here to go to the home page</p>
	<p class="name"><b>Joratali</b> <b lang="bn">জোড়াতালি</b></p>
	<p class="say">joh-rah-tah-lee <span lang="bn-fonipa">/dʒoɽat̪ali/</span></p>
	<p>Putting things together, or patchwork, in Bengali.</p>
</div>

<style>
	a {
		display: flex;
		padding: 6px;
		margin: -6px;
		border-radius: 6px;
	}
	a:hover {
		background: var(--control);
	}
	a:focus-visible {
		outline: 2px solid var(--accent-hi);
		outline-offset: 1px;
	}
	.card {
		position: fixed;
		inset: auto;
		width: 264px;
		margin: 0;
		padding: 0 14px 13px;
		/* Purple, so it stands off the panels it opens over. */
		background: #474364;
		border: 1px solid #6f68a0;
		border-radius: 10px;
		border-top-left-radius: 3px;
		box-shadow: 0 12px 30px rgba(0, 0, 0, 0.5);
		color: #d3cfe8;
		font: 400 12.5px/1.5 var(--font-body);
		letter-spacing: 0;
		white-space: normal;
	}
	p {
		margin: 0;
	}
	.go {
		margin: 0 -14px 11px;
		padding: 9px 14px;
		border-bottom: 1px solid #6f68a0;
		color: var(--ink-0);
	}
	.name {
		display: flex;
		align-items: baseline;
		gap: 9px;
		color: var(--ink-0);
	}
	.name b {
		font: 600 18px/1.35 var(--font-disp);
	}
	.name b[lang] {
		color: #cfc6fa;
		font-family: 'Noto Sans Bengali', 'Kohinoor Bangla', 'Bangla Sangam MN', 'Nirmala UI', sans-serif;
	}
	.say {
		margin-bottom: 7px;
	}
	.say span {
		margin-left: 6px;
	}
</style>
