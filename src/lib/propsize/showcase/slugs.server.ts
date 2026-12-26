import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** The bundled example models. Reads the same index the marquee pulls from, so
 *  adding a model to static/showcase/models/ is enough to get it a page. */
export function showcaseSlugs(): string[] {
	const indexPath = join(process.cwd(), 'static/showcase/models/index.json');
	const models: { slug: string }[] = JSON.parse(readFileSync(indexPath, 'utf-8'));
	return models.map((m) => m.slug);
}
