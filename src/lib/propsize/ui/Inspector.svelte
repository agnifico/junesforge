<script lang="ts">
	/**
	 * The right-hand panel. One layout for one object or fifty: every field
	 * reads the shared value when the selection agrees and says "mixed" when it
	 * doesn't, so nothing moves around as you select more.
	 *
	 * What you reach for constantly (size, position, turn, colour) is always
	 * showing. The rest is folded, and remembers if you left it open.
	 */
	import { docStore } from '$lib/propsize/core/document.svelte';
	import { editorStore, type Axis, type SizeLink } from '$lib/propsize/core/editor.svelte';
	import { GEO_DEFS, SIZE_ONLY } from '$lib/propsize/core/geometry';
	import { ICONS, TOOLBAR_ICONS } from '$lib/propsize/core/icons';
	import { keymap } from '$lib/propsize/core/keymap.svelte';
	import { defaultMaterial, shadeColor } from '$lib/propsize/core/materials';
	import { isAuthoredMesh, isGroup, isImported, isMeshNode, isPrimitive, isProfile } from '$lib/propsize/core/types';
	import type { ImportedNode, LinkParts, MaterialSpec, MeshNode, PrimitiveNode, SceneNode } from '$lib/propsize/core/types';
	import { MIXED, avgValue, commonValue, round3 } from '$lib/propsize/core/utils';
	import type { SceneEngine } from '$lib/propsize/core/scene-engine.svelte';
	import ProfileEditor from './ProfileEditor.svelte';
	import Fold from './fields/Fold.svelte';
	import NumberField from './fields/NumberField.svelte';
	import FieldColor from './fields/FieldColor.svelte';
	import FieldSegmented from './fields/FieldSegmented.svelte';
	import FieldSlider from './fields/FieldSlider.svelte';
	import FieldToggle from './fields/FieldToggle.svelte';
	import Swatches from './fields/Swatches.svelte';

	let { engine }: { engine: SceneEngine } = $props();

	const AXES: Axis[] = ['x', 'y', 'z'];
	const TINT = { x: '#f58d94', y: '#a6d683', z: '#8cc0f2' };
	const SIZE = { x: ['W', 'Width'], y: ['H', 'Height'], z: ['D', 'Depth'] } as const;
	const PAIRS = [
		{ link: 'xy', name: 'width and height' },
		{ link: 'yz', name: 'height and depth' },
		{ link: 'xz', name: 'width and depth' }
	] as const;
	const SIDES = { x: ['left', 'middle', 'right'], y: ['bottom', 'middle', 'top'], z: ['back', 'middle', 'front'] } as const;

	let roots = $derived(docStore.selectionRoots());
	let single = $derived(roots.length === 1 ? roots[0] : null);
	let locked = $derived(roots.length > 0 && roots.every((n) => docStore.isLocked(n.id)));

	/** Everything with a surface, groups opened up. */
	let meshes = $derived(docStore.selectionMeshes(true));
	let painted = $derived(meshes.filter((n): n is PrimitiveNode | MeshNode => isPrimitive(n) || isAuthoredMesh(n)));
	let imports = $derived(meshes.filter(isImported));
	let shapes = $derived(meshes.filter(isPrimitive));
	let shapeType = $derived(shapes.length && shapes.length === meshes.length ? commonValue(shapes, (n) => n.type) : MIXED);

	/** The distinct surfaces in the selection. Linked copies share one, so an
	 *  edit lands on each surface once. */
	let mats = $derived.by(() => {
		const out = new Map<string, MaterialSpec>();
		for (const n of painted) out.set(n.materialId, docStore.doc.materials[n.materialId] ?? defaultMaterial());
		for (const n of imports) {
			const m = n.materialOverride ? docStore.doc.materials[n.materialOverride] : null;
			if (n.materialOverride && m) out.set(n.materialOverride, m);
		}
		return [...out.values()];
	});

	/** Unlinked objects painted from the same surface, which happens with
	 *  scenes that came in from a file. Linked copies say so already. */
	let sharers = $derived.by(() => {
		if (!single || !(isPrimitive(single) || isAuthoredMesh(single)) || single.dataLink) return 0;
		return engine.materialUserCount(single.materialId) - 1;
	});

	function kindOf(n: SceneNode) {
		if (isGroup(n)) {
			const c = docStore.children(n.id).length;
			return c ? `Group of ${c}` : 'Empty group';
		}
		if (isPrimitive(n)) return GEO_DEFS[n.type].label;
		return isAuthoredMesh(n) ? 'Edited shape' : 'Imported model';
	}
	function iconOf(n: SceneNode) {
		if (isGroup(n)) return ICONS.group;
		if (isPrimitive(n)) return GEO_DEFS[n.type].icon;
		return isAuthoredMesh(n) ? ICONS.mesh : ICONS.imported;
	}

	function same<T>(list: T[], get: (t: T) => number): { v: number; mixed: boolean } {
		const v = commonValue(list, (t) => round3(get(t)));
		return v === MIXED ? { v: avgValue(list, get), mixed: true } : { v: v as number, mixed: false };
	}

	// ---- links ----------------------------------------------------------------
	const LINK_PARTS: { key: keyof LinkParts; label: string; hint: string }[] = [
		{ key: 'shape', label: 'Shape', hint: 'Sliders, outline and edited points' },
		{ key: 'size', label: 'Size', hint: 'Typed or dragged' },
		{ key: 'rotation', label: 'Turn', hint: 'Rotate one and they all rotate' },
		{ key: 'position', label: 'Position', hint: 'Move one and they all move. Mirrored copies move in mirror' },
		{ key: 'material', label: 'Surface', hint: 'Colour, finish and pattern' }
	];

	// ---- surface --------------------------------------------------------------
	function paint(key: string, edit: (m: MaterialSpec) => void) {
		docStore.mark('mat:' + key);
		for (const m of mats) edit(m);
		if (single) engine.noticeLinkedEdit(docStore.linkPartsOf(single).material ? docStore.linkedSiblingCount(single) : 0);
		engine.requestSync();
	}
	const FINISHES: { label: string; set: Partial<MaterialSpec> }[] = [
		{ label: 'Matte', set: { roughness: 0.9, metalness: 0, transparent: false, opacity: 1, emissiveIntensity: 0 } },
		{ label: 'Satin', set: { roughness: 0.45, metalness: 0, transparent: false, opacity: 1, emissiveIntensity: 0 } },
		{ label: 'Glossy', set: { roughness: 0.12, metalness: 0, transparent: false, opacity: 1, emissiveIntensity: 0 } },
		{ label: 'Metal', set: { roughness: 0.28, metalness: 1, transparent: false, opacity: 1, emissiveIntensity: 0 } },
		{ label: 'Glass', set: { roughness: 0.05, metalness: 0, transparent: true, opacity: 0.32, emissiveIntensity: 0 } },
		{ label: 'Glowing', set: { roughness: 0.6, metalness: 0, transparent: false, opacity: 1, emissiveIntensity: 1.4 } }
	];
	const hasFinish = (m: MaterialSpec, f: Partial<MaterialSpec>) =>
		(Object.keys(f) as (keyof MaterialSpec)[]).every((k) => m[k] === f[k]);
	function finish(set: Partial<MaterialSpec>) {
		docStore.mark(null);
		for (const m of mats) {
			Object.assign(m, set);
			if (set.emissiveIntensity) m.emissive = m.color;
		}
		engine.requestSync();
	}
	function setPattern(type: MaterialSpec['texture']['type']) {
		if (type === 'image') return pickImage();
		docStore.mark(null);
		for (const m of mats) {
			m.texture.type = type;
			m.texture.assetId = null;
			if (type !== 'none') {
				m.texture.colorA ??= m.color;
				m.texture.colorB ??= shadeColor(m.color, -0.2);
			}
		}
		engine.requestSync();
	}
	function pickImage() {
		const targets = [...mats];
		const input = document.createElement('input');
		input.type = 'file';
		input.accept = 'image/png,image/jpeg,image/webp';
		input.addEventListener('change', () => {
			const file = input.files?.[0];
			if (!file) return;
			const reader = new FileReader();
			reader.onload = () => {
				const ext = (file.name.split('.').pop() ?? 'png').toLowerCase();
				docStore.mark(null);
				const id = docStore.newId('tex');
				docStore.doc.assets[id] = {
					id,
					name: file.name,
					kind: 'texture',
					format: ext === 'jpg' || ext === 'jpeg' ? 'jpg' : ext === 'webp' ? 'webp' : 'png',
					source: { type: 'embedded', dataUrl: String(reader.result) }
				};
				for (const m of targets) {
					m.texture.type = 'image';
					m.texture.assetId = id;
				}
				engine.requestSync();
			};
			reader.readAsDataURL(file);
		}, { once: true });
		input.click();
	}
	function setShadow(key: 'castShadow' | 'receiveShadow', v: boolean) {
		docStore.mark(key);
		for (const n of meshes) n[key] = v;
		engine.requestSync();
	}
	function overrideImports(list: ImportedNode[], on: boolean) {
		docStore.mark(null);
		for (const n of list) on ? engine.enableMaterialOverride(n) : engine.clearMaterialOverride(n);
		engine.requestSync();
	}

	// ---- shape -----------------------------------------------------------------
	function setShape(key: string, v: number | boolean) {
		docStore.mark('geo:' + key);
		for (const n of shapes) {
			n.geometry[key] = v;
			engine.syncLinked(n);
		}
		engine.requestSync();
	}

	let spacing = $derived.by(() => {
		void engine.selectionSizes; // refreshed on every sync, so this follows drags
		return { x: engine.spacingOf('x'), y: engine.spacingOf('y'), z: engine.spacingOf('z') };
	});

</script>

{#snippet triple(key: 'position' | 'rotation' | 'scale', step: number, unit = '')}
	<div class="trio">
		{#each AXES as a (a)}
			{@const s = same(roots, (n) => n.transform[key][a])}
			<NumberField
				label={a.toUpperCase()}
				name="{key === 'rotation' ? 'Turn' : key === 'scale' ? 'Scale' : 'Position'} {a.toUpperCase()}"
				tint={TINT[a]}
				value={s.v}
				mixed={s.mixed}
				{step}
				{unit}
				ticks={key === 'rotation' ? { px: 4, mid: 5, tall: 15 } : undefined}
				disabled={locked}
				onchange={(v) => engine.setTransform(roots.filter((n) => !docStore.isLocked(n.id)), key, a, v)}
			/>
		{/each}
	</div>
{/snippet}

<!-- A line joining two sizes. Lit, those two change by the same ratio. -->
{#snippet pair(link: SizeLink, name: string)}
	{@const on = editorStore.sizeLink === link || editorStore.sizeLink === 'all'}
	<button type="button" class="pair {link}" aria-pressed={on} aria-label="Keep {name} in proportion" title="Keep {name} in proportion" onclick={() => editorStore.setSizeLink(link)}>
		<i></i>
	</button>
{/snippet}

{#snippet place()}
	{@const sized = roots.filter((n) => engine.selectionSizes[n.id])}
	{#if sized.length}
		<div class="row-head">
			<h3>Size</h3>
			<button
				type="button"
				class="ghost"
				aria-pressed={editorStore.sizeLink === 'all'}
				title="Change all three sides together"
				onclick={() => editorStore.setSizeLink('all')}>{@html editorStore.sizeLink === 'all' ? TOOLBAR_ICONS.lock : TOOLBAR_ICONS.unlock} Keep proportions</button
			>
		</div>
		<div class="trio sizes">
			{#each PAIRS as p (p.link)}{@render pair(p.link, p.name)}{/each}
			{#each AXES as a (a)}
				{@const s = same(sized, (n) => engine.selectionSizes[n.id][a])}
					<NumberField
						label={SIZE[a][0]}
						name={SIZE[a][1]}
						tint={TINT[a]}
						value={s.v}
						mixed={s.mixed}
						min={0.001}
						step={0.05}
						disabled={locked || (!s.mixed && s.v < 1e-4)}
						onchange={(v) => engine.setDimension(sized, a, v)}
					/>
			{/each}
		</div>
	{/if}
	<div class="row-head"><h3>Position</h3></div>
	{@render triple('position', 0.05)}
	<div class="row-head">
		<h3>Turn</h3>
		{#if roots.some((n) => n.transform.rotation.x || n.transform.rotation.y || n.transform.rotation.z)}
			<button type="button" class="ghost" onclick={() => engine.resetTransform('rotation')}>Straighten</button>
		{/if}
	</div>
	{@render triple('rotation', 1, '°')}
{/snippet}

{#snippet arrange()}
	<Fold title="Line up" open>
		<div class="lines">
			{#each AXES as a (a)}
				<span class="axis" style:color={TINT[a]}>{a.toUpperCase()}</span>
				<div class="btns">
					{#each ['min', 'center', 'max'] as const as m, i (m)}
						<button type="button" class="btn sm" title="Line up the {SIDES[a][i]}s" onclick={() => engine.alignSelection(a, m)}
							>{SIDES[a][i]}</button
						>
					{/each}
				</div>
			{/each}
		</div>
	</Fold>
	<Fold title="Space between" open>
		<div class="trio">
			{#each AXES as a (a)}
				<NumberField
					label={a.toUpperCase()}
					name="Gap along {a.toUpperCase()}"
					tint={TINT[a]}
					value={spacing[a] ?? 0}
					mixed={spacing[a] === null}
					step={0.05}
					onchange={(v) => engine.distributeSelection(a, v)}
				/>
			{/each}
		</div>
		<div class="btns even">
			{#each AXES as a (a)}
				<button type="button" class="btn sm" disabled={roots.length < 3} onclick={() => engine.distributeSelection(a)}>Even out {a.toUpperCase()}</button>
			{/each}
		</div>
	</Fold>
{/snippet}

{#snippet linkCard(node: SceneNode)}
	{@const parts = docStore.linkPartsOf(node)}
	{@const others = docStore.linkedSiblingCount(node)}
	<div class="link">
		<div class="link-top">
			<span class="link-icon" aria-hidden="true">{@html TOOLBAR_ICONS.linkBtn}</span>
			<b>Linked with {others} {others === 1 ? 'other' : 'others'}</b>
		</div>
		<fieldset>
			<legend>These follow each other</legend>
			{#each LINK_PARTS as p (p.key)}
				<label title={p.hint}>
					<input type="checkbox" checked={parts[p.key]} onchange={(e) => engine.setLinkParts(node, { [p.key]: e.currentTarget.checked })} />
					{p.label}
				</label>
			{/each}
		</fieldset>
		<div class="btns">
			<button type="button" class="btn sm" onclick={() => engine.selectLinked(node)}>Select all {others + 1}</button>
			<button type="button" class="btn sm" onclick={() => engine.unlinkNode(node)}>Unlink this one</button>
		</div>
	</div>
{/snippet}

{#snippet shapeFold()}
	{#if single && isPrimitive(single) && GEO_DEFS[single.type].profile && isProfile(single.geometry.profile)}
		{@const node = single}
		<Fold title="Outline" open>
			<ProfileEditor
				profile={node.geometry.profile as never}
				kind={GEO_DEFS[node.type].profileKind ?? 'lathe'}
				onchange={(next, key) => {
					docStore.mark(key);
					node.geometry.profile = next;
					engine.syncLinked(node);
					engine.requestSync();
				}}
			/>
		</Fold>
	{/if}
	{#if shapeType !== MIXED}
		{@const def = GEO_DEFS[shapeType]}
		{@const fields = def.fields.filter((f) => !SIZE_ONLY[shapeType]?.includes(f.key))}
		{#if fields.length}
			<Fold title="{def.label} options" open={shapeType !== 'box' && shapeType !== 'plane'}>
				{#each fields as fld (fld.key)}
					{@const cv = commonValue(shapes, (n) => n.geometry[fld.key])}
					{#if fld.bool}
						<FieldToggle label={fld.label} value={cv === true} mixed={cv === MIXED} onchange={(v) => setShape(fld.key, v)} />
					{:else}
						<FieldSlider
							label={fld.label}
							value={cv === MIXED ? avgValue(shapes, (n) => n.geometry[fld.key] as number) : (cv as number)}
							min={fld.min ?? 0}
							max={fld.max ?? 1}
							step={fld.step ?? 0.01}
							int={fld.int}
							unit={fld.unit}
							mixed={cv === MIXED}
							oninput={(v) => setShape(fld.key, v)}
						/>
					{/if}
				{/each}
			</Fold>
		{/if}
	{/if}
{/snippet}

{#snippet more()}
	<Fold title="Flip">
		<div class="btns">
			<button type="button" class="btn sm" onclick={() => engine.flipAcross('yz')}>Sideways</button>
			<button type="button" class="btn sm" onclick={() => engine.flipAcross('zx')}>Upside down</button>
			<button type="button" class="btn sm" onclick={() => engine.flipAcross('xy')}>Front to back</button>
		</div>
	</Fold>
	<Fold title="Size details">
		{#if engine.overallSize}
			{@const o = engine.overallSize}
			<dl class="overall">
				<dt>{roots.length > 1 ? 'Overall, all together' : 'Overall'}</dt>
				<dd>{#each AXES as a (a)}<span><b style:color={TINT[a]}>{SIZE[a][0]}</b> {round3(o[a])}</span>{/each}</dd>
			</dl>
			<p class="note">The room it takes up as it stands, turned and scaled.</p>
		{/if}
		<h4>Grows from</h4>
		<p class="note">The side that stays put when you change a size above.</p>
		<div class="lines">
			{#each AXES as a (a)}
				<span class="axis" style:color={TINT[a]}>{SIZE[a][0]}</span>
				<div class="btns" role="radiogroup" aria-label="{SIZE[a][1]}: side that stays put">
					{#each [-1, 0, 1] as side, i (side)}
						<button
							type="button"
							class="btn sm"
							role="radio"
							aria-checked={editorStore.growFrom[a] === side}
							onpointerenter={() => (engine.hintSide = { axis: a, side })}
							onpointerleave={() => (engine.hintSide = null)}
							onfocus={() => (engine.hintSide = { axis: a, side })}
							onblur={() => (engine.hintSide = null)}
							onclick={() => {
								editorStore.growFrom = { ...editorStore.growFrom, [a]: side };
								editorStore.persistSettings();
							}}>{SIDES[a][i]}</button
						>
					{/each}
				</div>
			{/each}
		</div>
		<h4>Scale</h4>
		<p class="note">How far it's stretched from its original shape. Setting it to 1 keeps the size and makes this the new original.</p>
		{@render triple('scale', 0.05)}
		<div class="btns after">
			<button type="button" class="btn sm" onclick={() => engine.applyScaleToSelection()}>Set scale to 1</button>
		</div>
	</Fold>
{/snippet}

{#snippet matSlider(label: string, get: (m: MaterialSpec) => number, set: (m: MaterialSpec, v: number) => void, min: number, max: number, step: number, int = false)}
	{@const s = same(mats, get)}
	<FieldSlider {label} value={s.v} mixed={s.mixed} {min} {max} {step} {int} oninput={(v) => paint(label, (m) => set(m, v))} />
{/snippet}

{#snippet matToggle(label: string, get: (m: MaterialSpec) => boolean, set: (m: MaterialSpec, v: boolean) => void)}
	{@const cv = commonValue(mats, get)}
	<FieldToggle {label} value={cv === true} mixed={cv === MIXED} onchange={(v) => paint(label, (m) => set(m, v))} />
{/snippet}

{#snippet surface()}
	{#if imports.length}
		{@const own = imports.filter((n) => !n.materialOverride)}
		<div class="pad">
			<FieldToggle
				label={imports.length === 1 ? 'Paint over the model' : `Paint over ${imports.length} models`}
				value={!own.length}
				mixed={own.length > 0 && own.length < imports.length}
				onchange={(v) => overrideImports(imports, v)}
			/>
			{#if own.length}
				<p class="note">Showing the colours that came with the file. Paint over to replace them with one surface.</p>
			{/if}
		</div>
	{/if}
	{#if mats.length}
		{@const color = commonValue(mats, (m) => m.color)}
		{@const pattern = commonValue(mats, (m) => m.texture.type)}
		{#if sharers > 0 && single && (isPrimitive(single) || isAuthoredMesh(single))}
			{@const node = single}
			<p class="note">
				{sharers} other {sharers === 1 ? 'object uses' : 'objects use'} this surface and will change too.
				<button type="button" class="ghost" onclick={() => engine.unlinkMaterial(node)}>Give this its own</button>
			</p>
		{/if}
		<div class="row-head"><h3>Colour</h3></div>
		<FieldColor
			label={color === MIXED ? 'Several colours' : 'Colour'}
			value={color === MIXED ? '#96897c' : color}
			mixed={color === MIXED}
			onchange={(v) => paint('color', (m) => (m.color = v))}
		/>
		<Swatches onPick={(c) => paint('swatch', (m) => (m.color = c))} />

		<div class="row-head"><h3>Finish</h3></div>
		<div class="finishes">
			{#each FINISHES as fin (fin.label)}
				<button type="button" class="btn sm" aria-pressed={mats.every((m) => hasFinish(m, fin.set))} onclick={() => finish(fin.set)}>{fin.label}</button>
			{/each}
		</div>
		{@render matSlider('Roughness', (m) => m.roughness, (m, v) => (m.roughness = v), 0, 1, 0.01)}
		{@render matSlider('Metal', (m) => m.metalness, (m, v) => (m.metalness = v), 0, 1, 0.01)}
		{@render matSlider('Opacity', (m) => (m.transparent ? m.opacity : 1), (m, v) => { m.opacity = v; m.transparent = v < 1; }, 0, 1, 0.01)}

		<Fold title="Pattern" open>
			<FieldSegmented
				value={pattern}
				options={[
					{ value: 'none', label: 'Plain' },
					{ value: 'checker', label: 'Checks' },
					{ value: 'stripes', label: 'Stripes' },
					{ value: 'speckle', label: 'Speckle' },
					{ value: 'image', label: 'Image' }
				]}
				onchange={(v) => setPattern(v as MaterialSpec['texture']['type'])}
			/>
			{#if pattern === 'image'}
				<p class="note">
					{docStore.doc.assets[mats[0].texture.assetId ?? '']?.name ?? 'Image'}
					<button type="button" class="ghost" onclick={pickImage}>Replace</button>
				</p>
			{/if}
			{#if pattern !== MIXED && pattern !== 'none'}
				{#if pattern !== 'image'}
					{@const a = commonValue(mats, (m) => m.texture.colorA || m.color)}
					{@const b = commonValue(mats, (m) => m.texture.colorB || shadeColor(m.color, -0.22))}
					<FieldColor label="First colour" showRecents={false} value={a === MIXED ? '#96897c' : a} mixed={a === MIXED} onchange={(v) => paint('ta', (m) => (m.texture.colorA = v))} />
					<FieldColor label="Second colour" showRecents={false} value={b === MIXED ? '#6b6560' : b} mixed={b === MIXED} onchange={(v) => paint('tb', (m) => (m.texture.colorB = v))} />
					{@render matSlider(pattern === 'speckle' ? 'Density' : 'Count', (m) => m.texture.tiles, (m, v) => (m.texture.tiles = v), 2, 24, 1, true)}
				{/if}
				{@render matSlider('Repeat across', (m) => m.texture.repeatX, (m, v) => (m.texture.repeatX = v), 0.25, 8, 0.25)}
				{@render matSlider('Repeat up', (m) => m.texture.repeatY, (m, v) => (m.texture.repeatY = v), 0.25, 8, 0.25)}
			{/if}
		</Fold>
		<Fold title="Glow">
			{@const glow = commonValue(mats, (m) => m.emissive)}
			<FieldColor label="Glow colour" showRecents={false} value={glow === MIXED ? '#000000' : glow} mixed={glow === MIXED} onchange={(v) => paint('glow', (m) => (m.emissive = v))} />
			{@render matSlider('Strength', (m) => m.emissiveIntensity, (m, v) => { if (v > 0 && m.emissive === '#000000') m.emissive = m.color; m.emissiveIntensity = v; }, 0, 3, 0.05)}
		</Fold>
	{/if}
	{#if meshes.length}
		<Fold title="Look and shadows">
			{#if mats.length}
				{@const side = commonValue(mats, (m) => m.side)}
				{@render matToggle('Crisp facets', (m) => m.flatShading, (m, v) => (m.flatShading = v))}
				{@render matToggle('Wireframe', (m) => m.wireframe, (m, v) => (m.wireframe = v))}
				<FieldToggle label="Show the inside too" value={side === 'double'} mixed={side === MIXED} onchange={(v) => paint('side', (m) => (m.side = v ? 'double' : 'front'))} />
			{/if}
			{@const cast = commonValue(meshes, (n) => n.castShadow)}
			{@const recv = commonValue(meshes, (n) => n.receiveShadow)}
			<FieldToggle label="Casts a shadow" value={cast === true} mixed={cast === MIXED} onchange={(v) => setShadow('castShadow', v)} />
			<FieldToggle label="Shadows fall on it" value={recv === true} mixed={recv === MIXED} onchange={(v) => setShadow('receiveShadow', v)} />
		</Fold>
	{/if}
{/snippet}

{#snippet pointTools(node: SceneNode)}
	{#if isAuthoredMesh(node)}
		<p class="note">
			{engine.modelSelCount} picked of {engine.modelVertCount || node.stats.vertices} points. Click to pick, Shift-click for more, drag to move.
		</p>
		<FieldSlider label="Inset amount" value={editorStore.insetAmount} min={0.02} max={0.45} step={0.01} oninput={(v) => (editorStore.insetAmount = v)} />
		<FieldSlider label="Bevel amount" value={editorStore.bevelAmount} min={0.02} max={0.45} step={0.01} oninput={(v) => (editorStore.bevelAmount = v)} />
		<FieldToggle label="Soft falloff" value={editorStore.modelProportional} onchange={(v) => (editorStore.modelProportional = v)} />
		{#if editorStore.modelProportional}
			<FieldSlider label="Reach" value={editorStore.modelPropRadius} min={0.1} max={8} step={0.1} oninput={(v) => (editorStore.modelPropRadius = v)} />
		{/if}
	{:else}
		<p class="note">Imported models can be moved and painted over, but their points can't be edited yet.</p>
	{/if}
{/snippet}

<aside id="inspect" aria-label="Properties">
	{#if !roots.length}
		<div class="nothing">
			<svg viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">
				<path d="M10 42 L32 52 L54 42 L32 32 Z" /><path d="M32 6v20M26 20l6 6 6-6" stroke-linecap="round" stroke-linejoin="round" />
			</svg>
			<p>Pick a shape from the top bar to put it down, then click it to change its size and colour.</p>
			<p>{keymap.hint('app.shortcuts')} shows every shortcut.</p>
		</div>
	{:else}
		<!-- Keyed on what's selected, not click order: a colour picker left open
		     must close when the selection changes, and only then. -->
		{#key [...docStore.selectedIds].sort().join()}
			<header>
				{#if single}
					{@const node = single}
					<span class="kind-icon" aria-hidden="true">{@html iconOf(node)}</span>
					<div class="who">
						<input
							class="name"
							aria-label="Name"
							spellcheck="false"
							value={node.name}
							onchange={(e) => {
								docStore.mark('name:' + node.id);
								node.name = e.currentTarget.value.trim() || node.name;
								engine.requestSync();
							}}
							onkeydown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
						/>
						<span class="kind">{kindOf(node)} · {engine.selectionTris.toLocaleString()} triangles</span>
					</div>
				{:else}
					<div class="who">
						<strong class="name">{roots.length} selected</strong>
						<span class="kind">{engine.selectionTris.toLocaleString()} triangles</span>
					</div>
				{/if}
				<button type="button" class="ghost lock" aria-pressed={locked} aria-label="Lock" title={keymap.title(locked ? 'Unlock' : 'Lock', 'edit.lock')} onclick={() => engine.toggleLock()}
					>{@html locked ? TOOLBAR_ICONS.lock : TOOLBAR_ICONS.unlock}</button
				>
			</header>

			{#if !editorStore.isolatedId}
				<div class="tabs" role="tablist" aria-label="Properties">
					{#each [['shape', 'Shape'], ['surface', 'Surface']] as const as [id, label] (id)}
						<button type="button" role="tab" id="insp-{id}" aria-selected={editorStore.inspectorTab === id} aria-controls="insp-panel" onclick={() => (editorStore.inspectorTab = id)}>{label}</button>
					{/each}
				</div>
			{/if}

			<div class="body" id="insp-panel" role={editorStore.isolatedId ? undefined : 'tabpanel'} aria-labelledby={editorStore.isolatedId ? undefined : `insp-${editorStore.inspectorTab}`}>
				{#if editorStore.isolatedId && single}
					{@render pointTools(single)}
				{:else if editorStore.inspectorTab === 'shape'}
					{@render place()}
					{#if single?.dataLink}{@render linkCard(single)}{/if}
					{#if roots.length > 1}{@render arrange()}{/if}
					{@render shapeFold()}
					{@render more()}
				{:else}
					{@render surface()}
				{/if}
			</div>
		{/key}
	{/if}
</aside>

<style>
	aside {
		grid-area: inspect;
		display: flex;
		flex-direction: column;
		min-height: 0;
		background: var(--bg-1);
		border-left: 1px solid var(--line);
	}
	header {
		flex: none;
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 14px 10px 12px 14px;
	}
	.kind-icon {
		flex: none;
		width: 24px;
		height: 24px;
		color: var(--brass-hi);
	}
	.who {
		flex: 1;
		min-width: 0;
	}
	.name {
		display: block;
		width: 100%;
		margin: 0 0 1px -5px;
		padding: 1px 4px;
		background: none;
		border: 1px solid transparent;
		border-radius: 4px;
		color: var(--ink-0);
		font: 600 15px/1.3 var(--font-disp);
		text-overflow: ellipsis;
	}
	strong.name {
		margin-left: 0;
		padding: 0;
	}
	input.name:hover {
		background: var(--bg-2);
	}
	input.name:focus {
		outline: 0;
		background: var(--bg-0);
		border-color: var(--brass);
	}
	.kind {
		font-size: 11.5px;
		color: var(--ink-1);
	}
	.tabs {
		flex: none;
		display: flex;
		gap: 16px;
		padding: 0 14px;
		border-bottom: 1px solid var(--line);
	}
	.tabs button {
		padding: 6px 0 9px;
		margin-bottom: -1px;
		background: none;
		border: 0;
		border-bottom: 2px solid transparent;
		color: var(--ink-1);
		font: 500 13px/1.2 var(--font-body);
		cursor: pointer;
	}
	.tabs button:hover {
		color: var(--ink-0);
	}
	.tabs button[aria-selected='true'] {
		color: var(--ink-0);
		border-bottom-color: var(--brass);
	}
	.body {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
		padding: 2px 14px 24px;
		scrollbar-width: thin;
		scrollbar-color: var(--bg-3) transparent;
	}
	h3 {
		margin: 0;
		font: 600 12.5px/1.2 var(--font-disp);
		color: var(--ink-0);
	}
	.row-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		min-height: 22px;
		margin: 12px 0 6px;
	}
	.trio {
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: 6px;
	}
	.trio.sizes {
		row-gap: 0;
	}
	.body > .trio:last-of-type {
		margin-bottom: 16px;
	}
	.ghost {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		padding: 4px 6px;
		margin-right: -6px;
		background: none;
		border: 0;
		border-radius: 4px;
		color: var(--ink-1);
		font: 400 11.5px/1.2 var(--font-body);
		cursor: pointer;
	}
	.ghost :global(svg) {
		width: 13px;
		height: 13px;
	}
	.ghost:hover {
		color: var(--ink-0);
		background: var(--bg-2);
	}
	.ghost[aria-pressed='true'] {
		color: var(--brass-hi);
	}
	.lock {
		margin: 0;
		padding: 7px;
	}
	.lock :global(svg) {
		width: 15px;
		height: 15px;
	}
	.btns {
		display: flex;
		gap: 5px;
		margin-bottom: 8px;
	}
	.btns .btn {
		flex: 1 1 0;
		justify-content: center;
		font-size: 11.5px;
		padding: 7px 4px;
	}
	.btns.even {
		margin-top: 6px;
	}
	.lines {
		display: grid;
		grid-template-columns: 14px 1fr;
		align-items: center;
		column-gap: 6px;
	}
	.lines .btn {
		text-transform: capitalize;
	}
	.btn[aria-checked='true'] {
		border-color: var(--brass);
		color: var(--brass-hi);
	}
	.btns.after {
		margin-top: 8px;
	}
	h4 {
		margin: 16px 0 0;
		font: 600 12px/1.3 var(--font-body);
		color: var(--ink-0);
	}
	h4 + .note {
		margin-top: 3px;
	}
	.overall {
		margin: 0;
	}
	.overall dt {
		font: 600 12px/1.3 var(--font-body);
		color: var(--ink-0);
	}
	.overall dd {
		display: grid;
		grid-template-columns: repeat(3, 1fr);
		margin: 6px 0 0;
		font-size: 13px;
		font-variant-numeric: tabular-nums;
		color: var(--ink-0);
	}
	.overall b {
		margin-right: 3px;
		font-size: 11.5px;
	}
	/* Two short lines over the fields, one long one under them. */
	.pair {
		position: relative;
		height: 24px;
		padding: 0;
		background: none;
		border: 0;
		color: var(--ink-2);
		cursor: pointer;
	}
	.pair.xy {
		grid-area: 1 / 1 / 2 / 3;
		margin: 0 25% 0 25%;
	}
	.pair.yz {
		grid-area: 1 / 2 / 2 / 4;
		margin: 0 25% 0 25%;
	}
	.pair.xz {
		grid-area: 3 / 1 / 4 / 4;
		margin: 0 16.6%;
	}
	.pair i {
		position: absolute;
		inset: 11px 3px 0;
		border: 1.5px solid currentColor;
		border-bottom: 0;
		border-radius: 4px 4px 0 0;
		opacity: 0.55;
	}
	.pair.xz i {
		inset: 0 0 11px;
		border: 1.5px solid currentColor;
		border-top: 0;
		border-radius: 0 0 4px 4px;
	}
	.pair:hover,
	.pair[aria-pressed='true'] {
		color: var(--brass-hi);
	}
	.pair[aria-pressed='true'] i {
		opacity: 1;
		border-width: 2.5px;
	}
	/* A bead on the line says it's holding, for anyone who can't tell the colours apart. */
	.pair[aria-pressed='true'] i::after {
		content: '';
		position: absolute;
		left: calc(50% - 4px);
		top: -5px;
		width: 8px;
		height: 8px;
		border-radius: 50%;
		background: currentColor;
	}
	.pair.xz[aria-pressed='true'] i::after {
		top: auto;
		bottom: -5px;
	}
	.axis {
		font-size: 11.5px;
		font-weight: 600;
		margin-bottom: 8px;
	}
	.finishes {
		display: grid;
		grid-template-columns: repeat(3, 1fr);
		gap: 5px;
		margin-bottom: 14px;
	}
	.finishes .btn {
		justify-content: center;
		font-size: 11.5px;
		padding: 7px 4px;
	}
	.finishes .btn[aria-pressed='true'] {
		border-color: var(--brass);
		color: var(--brass-hi);
	}
	.note {
		margin: 6px 0 12px;
		font-size: 11.5px;
		line-height: 1.5;
		color: var(--ink-1);
	}
	.pad {
		padding-top: 14px;
	}
	/* Links wear the same cool blue as the outlines around the copies. */
	.link {
		margin: 16px 0;
		padding: 11px 12px 4px;
		background: rgba(111, 147, 179, 0.12);
		border: 1px solid var(--steel-dim);
		border-radius: 6px;
	}
	.link-top {
		display: flex;
		align-items: center;
		gap: 7px;
		font-size: 12.5px;
		color: var(--ink-0);
	}
	.link-top b {
		font-weight: 600;
	}
	.link-icon {
		width: 15px;
		height: 15px;
		color: var(--steel-hi);
	}
	fieldset {
		display: grid;
		grid-template-columns: repeat(3, auto);
		justify-content: start;
		gap: 2px 14px;
		margin: 8px 0 10px;
		padding: 0;
		border: 0;
	}
	legend {
		padding: 0 0 4px;
		font-size: 11.5px;
		color: var(--ink-1);
	}
	label {
		display: flex;
		align-items: center;
		gap: 6px;
		min-height: 24px;
		font-size: 12px;
		color: var(--ink-0);
		cursor: pointer;
	}
	label input {
		width: 14px;
		height: 14px;
		margin: 0;
		accent-color: var(--steel-hi);
	}
	.nothing {
		margin: auto 0;
		padding: 0 34px 60px;
		text-align: center;
		color: var(--ink-1);
		font-size: 12.5px;
		line-height: 1.6;
	}
	.nothing svg {
		width: 58px;
		color: var(--brass-dim);
	}
	.nothing p {
		margin: 12px 0 0;
	}
	button:focus-visible,
	label input:focus-visible {
		outline: 2px solid var(--brass-hi);
		outline-offset: 1px;
	}
</style>
