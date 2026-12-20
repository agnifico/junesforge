<script>
	/* =========================================================
	   A live page shrunk into its box. The iframe renders the page
	   at a desktop width (a phone's on a phone), as tall as the box
	   holds at that scale, so the page's own full-screen sections
	   keep their shape. While `playing`, it glides down through the
	   whole page; after, it glides back to the top. With reduced
	   motion it stays at the top.
	   Decoration only: no pointer events, no tab stop, hidden from
	   assistive tech. The page must be on this site, so the glide
	   can scroll it.
	   ========================================================= */
	import { untrack } from 'svelte';

	let { src, playing = false, desktop = 1440, phone = 400 } = $props();

	let box = $state(null);
	let w = $state(0); // the page's width, in its own pixels
	let h = $state(0);
	let scale = $state(0);
	let frame = $state(); // the <iframe>
	let raf = 0;

	$effect(() => {
		if (!box) return;
		const narrow = matchMedia('(max-width: 760px)');
		const fit = () => {
			w = narrow.matches ? phone : desktop;
			scale = box.clientWidth / w;
			h = Math.ceil(box.clientHeight / scale);
		};
		const ro = new ResizeObserver(fit);
		ro.observe(box);
		narrow.addEventListener('change', fit);
		return () => {
			ro.disconnect();
			narrow.removeEventListener('change', fit);
		};
	});

	// down to the end of the page, or back to the top; slower the further it goes
	function glide(down) {
		let win;
		try {
			win = frame?.contentWindow;
			if (!win?.document) return;
		} catch {
			return; // not the same site: leave it be
		}
		cancelAnimationFrame(raf);
		const from = win.scrollY;
		const end = Math.max(0, win.document.documentElement.scrollHeight - win.innerHeight);
		const to = down ? end : 0;
		const dur = Math.min(9000, Math.max(800, Math.abs(to - from) * 2.2));
		const t0 = performance.now();
		const step = (now) => {
			const k = Math.min(1, (now - t0) / dur);
			const e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
			// 'instant': a page with smooth scrolling would otherwise ease every frame
			win.scrollTo({ top: from + (to - from) * e, behavior: 'instant' });
			if (k < 1) raf = requestAnimationFrame(step);
		};
		raf = requestAnimationFrame(step);
	}

	$effect(() => {
		const down = playing;
		if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
		untrack(() => glide(down)); // only `playing` starts a glide
	});

	$effect(() => () => cancelAnimationFrame(raf));

	// The page's own scrollbar showed as a strip down the box's right
	// edge. Hidden inside the preview only; the page still scrolls, and
	// opened full size it keeps its scrollbar.
	function hideBar() {
		try {
			const doc = frame?.contentDocument;
			if (!doc?.head) return;
			const st = doc.createElement('style');
			st.textContent =
				'html,body{scrollbar-width:none}html::-webkit-scrollbar,body::-webkit-scrollbar{display:none}';
			doc.head.append(st);
		} catch {
			// not the same site: nothing to do
		}
	}
</script>

<div class="pv" bind:this={box}>
	{#if scale}
		<iframe
			bind:this={frame}
			{src}
			title=""
			loading="lazy"
			tabindex="-1"
			aria-hidden="true"
			onload={hideBar}
			style="width:{w}px; height:{h}px; transform:scale({scale})"
		></iframe>
	{/if}
</div>

<style>
	.pv {
		position: absolute;
		inset: 0;
		overflow: hidden;
		background: #1c1614;
	}
	iframe {
		position: absolute;
		top: 0;
		left: 0;
		border: 0;
		transform-origin: 0 0;
		pointer-events: none;
	}
</style>
