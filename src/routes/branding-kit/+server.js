/* /branding-kit/ — the Mist & Mill sample kit, a plain HTML page.
   The page lives next to this file; its kit, site and posts are in
   static/branding-kit/ and load by relative paths, so the URL must end
   in a slash. Prerendered to branding-kit/index.html. */
import html from './page.html?raw';

export const prerender = true;
export const trailingSlash = 'always';

export function GET() {
	return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8' } });
}
