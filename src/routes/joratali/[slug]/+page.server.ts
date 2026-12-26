import { showcaseSlugs } from '$lib/propsize/showcase/slugs.server';
import type { EntryGenerator, PageServerLoad } from './$types';

const PRESETS: Record<string, { title: string; description: string }> = {
	'starter-crate': {
		title: 'Starter crate',
		description: 'A simple wooden crate built from parametric primitives — a good first scene to remix.'
	}
};

// Tells the prerenderer which /joratali/[slug] pages exist, so each example
// model gets its own crawlable page. Generic copy until PRESETS has some.
export const entries: EntryGenerator = () => {
	return [...showcaseSlugs(), ...Object.keys(PRESETS)].map((slug) => ({ slug }));
};

export const load: PageServerLoad = ({ params }) => {
	// A showcase model opens loaded in the editor (the app reads ?sample=);
	// anything else opens the editor as it is.
	const editorHref = showcaseSlugs().includes(params.slug)
		? `/joratali/app?sample=${encodeURIComponent(params.slug)}`
		: '/joratali/app';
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
