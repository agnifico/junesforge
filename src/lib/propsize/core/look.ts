/**
 * What a scene looks like apart from its objects: background, light, exposure
 * and shadows. It belongs to the document, so it's saved with the prop and can
 * be undone. A document without one follows the person's own default.
 */
export type ShadowDetail = 'low' | 'medium' | 'high';

export type SceneLook = {
	background: string;
	/** Brightness of the finished picture, like the setting on a camera. */
	exposure: number;
	lightIntensity: number;
	lightColor: string;
	/** Degrees round the scene, 0 being +X. */
	lightAzimuth: number;
	/** Degrees above the horizon. */
	lightElevation: number;
	/** Light from everywhere, which keeps shadows from going black. */
	fill: number;
	shadows: boolean;
	shadowDetail: ShadowDetail;
	/** Blur along a shadow's edge. */
	shadowSoftness: number;
};

/** Main light picked so that from the usual three-quarter view the top, side
 *  and front of a box are three different shades, pale or dark. */
export const STANDARD_LOOK: SceneLook = {
	background: '#202325',
	exposure: 1,
	lightIntensity: 2.3,
	lightColor: '#fff2df',
	lightAzimuth: -12,
	lightElevation: 56,
	fill: 0.45,
	shadows: true,
	shadowDetail: 'medium',
	shadowSoftness: 1
};

/** Shadow map width in pixels. */
export const SHADOW_PIXELS: Record<ShadowDetail, number> = { low: 1024, medium: 2048, high: 4096 };

const HEX = /^#[0-9a-f]{6}$/i;

/** Fill out whatever was saved, keeping every number inside what the panel can
 *  show. */
export function normalizeLook(raw: unknown, base: SceneLook = STANDARD_LOOK): SceneLook {
	const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
	const n = (key: keyof SceneLook, min: number, max: number) => {
		const v = r[key];
		return typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : (base[key] as number);
	};
	const c = (key: 'background' | 'lightColor') => (typeof r[key] === 'string' && HEX.test(r[key] as string) ? (r[key] as string) : base[key]);
	const turn = typeof r.lightAzimuth === 'number' && Number.isFinite(r.lightAzimuth) ? r.lightAzimuth : base.lightAzimuth;
	return {
		background: c('background'),
		exposure: n('exposure', 0.1, 4),
		lightIntensity: n('lightIntensity', 0, 10),
		lightColor: c('lightColor'),
		lightAzimuth: turn > 180 || turn < -180 ? ((((turn + 180) % 360) + 360) % 360) - 180 : turn,
		lightElevation: n('lightElevation', 1, 89),
		fill: n('fill', 0, 10),
		shadows: typeof r.shadows === 'boolean' ? r.shadows : base.shadows,
		shadowDetail: (typeof r.shadowDetail === 'string' && r.shadowDetail in SHADOW_PIXELS ? r.shadowDetail : base.shadowDetail) as ShadowDetail,
		shadowSoftness: n('shadowSoftness', 0, 6)
	};
}

export const sameLook = (a: SceneLook, b: SceneLook) =>
	(Object.keys(STANDARD_LOOK) as (keyof SceneLook)[]).every((k) => a[k] === b[k]);
