/* /branding-kit/ — the Mist & Mill sample kit, a plain HTML page.
   The page lives next to this file; its kit, site and posts are in
   static/branding-kit/ and load by relative paths, so the URL must end
   in a slash. Prerendered to branding-kit/index.html. */
import html from './page.html?raw';

export const prerender = true;
export const trailingSlash = 'always';

export function GET() {
	// exactly 'text/html': the prerenderer only saves it as branding-kit/index.html
	// on an exact match (the page's own <meta charset> covers the encoding)
	return new Response(html, { headers: { 'content-type': 'text/html' } });
}
