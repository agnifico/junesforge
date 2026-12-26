import { redirect } from '@sveltejs/kit';
import { building } from '$app/environment';
import { showcaseSlugs } from '$lib/propsize/showcase/slugs.server';
import type { EntryGenerator, PageServerLoad } from './$types';

/**
 * Joratali was called Propsize until December 2026, and links to it are out in
 * the world. Every old address goes to the same page under the new name. The
 * ?sample= part is carried over by Vercel on the live site, and here in dev.
 */
export const entries: EntryGenerator = () => ['', 'app', 'starter-crate', ...showcaseSlugs()].map((path) => ({ path }));

export const load: PageServerLoad = ({ params, url }) => {
	redirect(308, `/joratali${params.path ? `/${params.path}` : ''}${building ? '' : url.search}`);
};
