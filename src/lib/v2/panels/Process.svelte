<script>
	/* How a project runs: four steps. Since 2026-12-20 the packages live
	   here too, as name and time under the step they belong to (`packs`
	   in content.js), instead of a screen of their own. "Who is behind
	   it" moved under the Email me button on the Questions screen. */
	import { process as c, packages } from '../content.js';

	const byName = Object.fromEntries(packages.items.map((p) => [p.name, p]));
</script>

<div class="jf-s">
	<div class="jf-s-wrap">
		<div class="jf-in">
			<h2 class="jf-s-h2">{c.heading}</h2>
		</div>

		<ol class="steps">
			{#each c.steps as s, k}
				<li>
					<span class="n">{k + 1}</span>
					<h3>{s.title}</h3>
					<p>{s.blurb}</p>
					{#if s.packs}
						<ul class="packs">
							{#each s.packs as name (name)}
								<li><span class="nm">{name}</span> <span class="tm">{byName[name].time}</span></li>
							{/each}
						</ul>
					{/if}
				</li>
			{/each}
		</ol>
	</div>
</div>

<style>
	.steps {
		list-style: none;
		margin: clamp(28px, 3.5vw, 44px) 0 0;
		padding: 0;
		display: grid;
		grid-template-columns: repeat(4, minmax(0, 1fr));
		gap: 0;
		border-top: 2px solid var(--s-white);
	}
	.steps > li {
		padding: 18px 22px 4px 0;
	}
	.n {
		display: grid;
		place-items: center;
		width: 34px;
		height: 34px;
		border-radius: 50%;
		background: var(--s-white);
		color: var(--s-black);
		font-size: 15px;
		font-weight: 700;
	}
	h3 {
		margin: 14px 0 0;
		font-size: 20px;
		font-weight: 800;
		letter-spacing: -0.02em;
	}
	.steps p {
		margin: 8px 0 0;
		font-size: 15.5px;
		line-height: 1.45;
		color: #b4b4ae;
		text-wrap: pretty;
	}
	/* the packages: one ruled line each, name then how long */
	.packs {
		list-style: none;
		margin: 16px 0 0;
		padding: 0;
		border-top: 1px solid var(--s-line);
	}
	.packs li {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		gap: 2px 12px;
		padding: 9px 0;
		border-bottom: 1px solid var(--s-line);
		font-size: 15px;
	}
	.nm {
		font-weight: 700;
	}
	.tm {
		color: #b4b4ae;
	}

	@media (max-width: 900px) {
		.steps {
			grid-template-columns: repeat(2, minmax(0, 1fr));
			row-gap: 20px;
		}
	}
	@media (max-width: 520px) {
		.steps {
			grid-template-columns: minmax(0, 1fr);
		}
		.steps > li {
			padding-right: 0;
		}
	}
</style>
