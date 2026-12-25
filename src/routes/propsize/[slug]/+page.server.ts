import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { EntryGenerator, PageServerLoad } from './$types';

const PRESETS: Record<string, { title: string; description: string }> = {
	'starter-crate': {
		title: 'Starter crate',
		description: 'A simple wooden crate built from parametric primitives — a good first scene to remix.'
	}
};

// Tells the prerenderer which /propsize/[slug] pages actually exist, so each
// showcase model gets its own real, crawlable static page instead of the
// route being skipped entirely. Reads the same index the marquee stage
// pulls from, so adding a model to static/showcase/models/ is enough to
// get it a page here (falling back to generic copy until PRESETS — or a
// real tutorial — is written for it). Lives in +page.server.ts (not
// +page.ts) specifically so node:fs never has a chance to end up in the
// client bundle.
function showcaseSlugs(): string[] {
	const indexPath = join(process.cwd(), 'static/showcase/models/index.json');
	const models: { slug: string }[] = JSON.parse(readFileSync(indexPath, 'utf-8'));
	return models.map((m) => m.slug);
}

export const entries: EntryGenerator = () => {
	return [...showcaseSlugs(), ...Object.keys(PRESETS)].map((slug) => ({ slug }));
};

export const load: PageServerLoad = ({ params }) => {
	// A showcase model opens loaded in the editor (the app reads ?sample=);
	// anything else opens the editor as it is.
	const editorHref = showcaseSlugs().includes(params.slug)
		? `/propsize/app?sample=${encodeURIComponent(params.slug)}`
		: '/propsize/app';
	const preset = PRESETS[params.slug];
	if (!preset) {
		return {
			title: params.slug.replace(/-/g, ' '),
			description: 'Preset scene — wire up URL decoding to load the document here.',
			editorHref
		};
	}
	return { ...preset, editorHref };
};
