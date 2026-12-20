<script>
	/* =========================================================
	   08 · QUESTIONS. The FAQ, with who is behind it as a short
	   signature under the Email me button. Since 2026-12-20 the
	   packages sit inside "How a project runs" and the mini
	   branding kit on the Design screen. The file keeps its old
	   name. Copy: content.js (faq).
	   ========================================================= */
	import { faq, enquiry, identity } from '../content.js';

	const who = faq.who;
</script>

<div class="jf-s tight">
	<div class="jf-s-wrap">
		<div class="faq">
			<div class="intro jf-in">
				<h2 class="sub">{faq.heading}</h2>
				<p>{faq.lede}</p>
				<a class="jf-s-btn ghost" href={enquiry.href}>Email me</a>

				<section class="who" aria-label={who.label}>
					<div class="photo">
						{#if who.photo}
							<img src={who.photo} alt="Agni" />
						{:else}
							<img class="mark" src={identity.brand.logo} alt="" />
						{/if}
					</div>
					<div>
						{#each who.body as para}
							<p>{para}</p>
						{/each}
						{#if who.link.href}
							<a href={who.link.href} target="_blank" rel="noopener noreferrer">
								{who.link.label} ↗
							</a>
						{/if}
					</div>
				</section>
			</div>

			<div class="list">
				{#each faq.items as it (it.q)}
					<details>
						<summary>
							<span>{it.q}</span>
							<span class="pm" aria-hidden="true"></span>
						</summary>
						<p>{it.a}</p>
					</details>
				{/each}
			</div>
		</div>
	</div>
</div>

<style>
	/* Straight after "How a project runs", on the same dark ground: a
	   full section gap above would read as a hole, not a break. */
	.jf-s.tight {
		padding-top: clamp(16px, 3vw, 48px);
	}

	/* ---- the questions -------------------------------------- */
	.faq {
		display: grid;
		grid-template-columns: minmax(0, 0.8fr) minmax(0, 1.2fr);
		gap: clamp(32px, 6vw, 96px);
		align-items: start;
	}
	.sub {
		margin: 0;
		font-size: clamp(28px, 3vw, 40px);
		font-weight: 800;
		letter-spacing: -0.03em;
		line-height: 1;
	}
	.intro p {
		margin: 14px 0 0;
		font-size: 16.5px;
		color: #b4b4ae;
	}
	.intro .jf-s-btn {
		margin-top: 24px;
	}
	/* who is behind it: a signature under the button, not a block */
	.who {
		display: grid;
		grid-template-columns: 72px minmax(0, 1fr);
		gap: 18px;
		align-items: start;
		margin-top: clamp(32px, 4vw, 48px);
		padding-top: 24px;
		border-top: 1px solid var(--s-line);
	}
	.photo {
		width: 72px;
		aspect-ratio: 1;
		border-radius: 50%;
		overflow: hidden;
		background: var(--s-white);
		display: grid;
		place-items: center;
	}
	.photo img {
		width: 100%;
		height: 100%;
		object-fit: cover;
	}
	.photo img.mark {
		width: 50%;
		height: auto;
	}
	.intro .who p {
		margin: 0 0 10px;
		font-size: 15px;
		line-height: 1.5;
		text-wrap: pretty;
	}
	.who a {
		font-weight: 700;
		font-size: 15px;
		color: var(--em);
		border-bottom: 1.5px solid currentColor;
		padding-bottom: 2px;
	}
	.list {
		border-top: 1px solid var(--s-line);
	}
	details {
		border-bottom: 1px solid var(--s-line);
	}
	summary {
		list-style: none;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 20px;
		padding: 20px 0;
		cursor: pointer;
		font-size: clamp(17px, 1.6vw, 20px);
		font-weight: 600;
		letter-spacing: -0.01em;
	}
	summary::-webkit-details-marker {
		display: none;
	}
	summary:hover {
		color: var(--em);
	}
	summary:focus-visible {
		outline: 2px solid var(--em);
		outline-offset: 4px;
	}
	.pm {
		position: relative;
		flex: 0 0 auto;
		width: 14px;
		height: 14px;
	}
	.pm::before,
	.pm::after {
		content: '';
		position: absolute;
		left: 0;
		top: 6px;
		width: 14px;
		height: 2px;
		background: currentColor;
		transition: transform 0.25s ease;
	}
	.pm::after {
		transform: rotate(90deg);
	}
	details[open] .pm::after {
		transform: rotate(0deg);
	}
	details p {
		margin: -6px 0 0;
		padding: 0 40px 22px 0;
		font-size: 16px;
		line-height: 1.55;
		color: #b4b4ae;
		max-width: 62ch;
	}

	@media (max-width: 860px) {
		.faq {
			grid-template-columns: minmax(0, 1fr);
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.pm::before,
		.pm::after {
			transition: none;
		}
	}
</style>
