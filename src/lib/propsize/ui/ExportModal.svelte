<script lang="ts">
	/**
	 * Export, in four tabs: a 3D file, code, a picture, or the project itself.
	 *
	 * The component is always mounted, but its contents only exist while it's
	 * open. Measuring the scene and generating code both walk the whole
	 * document, and doing that behind a closed dialog would run on every edit.
	 */
	import { tick, untrack } from 'svelte';
	import { docStore } from '$lib/propsize/core/document.svelte';
	import { galleryStore } from '$lib/propsize/core/gallery-store.svelte';
	import { editorStore } from '$lib/propsize/core/editor.svelte';
	import { emitThree, planScene } from '$lib/propsize/core/emit-three';
	import type { EmitImage } from '$lib/propsize/core/emit-three';
	import { emitR3F, emitThrelte } from '$lib/propsize/core/emit-jsx';
	import {
		EXPORT_FORMATS,
		STL_UNITS,
		exportFile,
		exportImage,
		exportPartsFile,
		exportTree,
		fileBase,
		pictureSize,
		previewImage,
		PICTURE_MAX,
		type PictureShape,
		isMissingImport,
		measureExport,
		saveBlob
	} from '$lib/propsize/core/export-files';
	import type { ExportFormat, ExportScope } from '$lib/propsize/core/export-files';
	import { serializeProject } from '$lib/propsize/core/serialize';
	import { TOOLBAR_ICONS } from '$lib/propsize/core/icons';
	import type { SceneEngine } from '$lib/propsize/core/scene-engine.svelte';
	import FieldSegmented from './fields/FieldSegmented.svelte';
	import NumberField from './fields/NumberField.svelte';
	import FieldToggle from './fields/FieldToggle.svelte';

	let { engine }: { engine: SceneEngine } = $props();

	type Tab = typeof editorStore.exportTab;
	type Flavour = 'three' | 'r3f' | 'threlte';

	const TABS: { id: Tab; label: string }[] = [
		{ id: 'file', label: '3D file' },
		{ id: 'code', label: 'Code' },
		{ id: 'image', label: 'Image' },
		{ id: 'project', label: 'Project' }
	];
	const FLAVOURS: { value: Flavour; label: string }[] = [
		{ value: 'three', label: 'three.js' },
		{ value: 'r3f', label: 'React Three Fiber' },
		{ value: 'threlte', label: 'Threlte' }
	];

	let format = $state<ExportFormat>('glb');
	let wantScope = $state<ExportScope>('all');
	let ground = $state(true);
	let stlUnit = $state('cm');
	let flavour = $state<Flavour>('three');
	const RATIOS: { value: PictureShape; label: string; note: string }[] = [
		{ value: 'screen', label: 'As on screen', note: 'This one matches the view you have open.' },
		{ value: 'square', label: '1:1', note: '1:1 is a square.' },
		{ value: 'wide', label: '16:9', note: '16:9 is wide, like a video or a TV.' },
		{ value: 'tall', label: '9:16', note: '9:16 is tall, like a phone held upright.' },
		{ value: 'custom', label: 'Custom', note: 'Type the size you want, in pixels.' }
	];
	let shape = $state<PictureShape>('screen');
	let longest = $state('2160');
	let custom = $state({ width: 1920, height: 1080 });
	let transparent = $state(false);
	let shadow = $state(true);
	let busy = $state(false);
	let error = $state('');

	let dialogEl = $state<HTMLDivElement>();
	let open = $derived(editorStore.exportOpen);
	let tab = $derived(editorStore.exportTab);
	let hasSelection = $derived(docStore.selectedIds.length > 0);
	let scope = $derived<ExportScope>(hasSelection ? wantScope : 'all');
	let chosen = $derived(EXPORT_FORMATS.find((f) => f.id === format)!);
	let stlMm = $derived(STL_UNITS.find((u) => u.value === stlUnit)?.mm ?? 10);

	let stats = $derived(open && tab === 'file' ? measureExport(engine, scope) : null);
	let plan = $derived(
		open && tab === 'code'
			? planScene(exportTree(scope), {
					name: editorStore.exportName,
					isMissing: (node) => isMissingImport(engine, node)
				})
			: null
	);
	let code = $derived(
		!plan ? '' : flavour === 'three' ? emitThree(plan) : flavour === 'r3f' ? emitR3F(plan) : emitThrelte(plan)
	);
	let codeImages = $derived(plan?.images.filter((i) => !i.inline) ?? []);
	let shot = $derived(
		open && tab === 'image' ? (shape === 'custom' ? { ...custom } : pictureSize(engine, shape, Number(longest))) : null
	);
	let preview = $state('');
	$effect(() => {
		if (!shot) return;
		const opts = { ...shot, transparent, shadow };
		// A moment's wait, so scrubbing a number doesn't draw every step of it.
		const wait = setTimeout(() => (preview = previewImage(engine, opts, 480)), 60);
		return () => clearTimeout(wait);
	});

	const n = (v: number) => (Math.round(v * 100) / 100).toLocaleString();
	const count = (v: number, one: string, many = one + 's') => `${v.toLocaleString()} ${v === 1 ? one : many}`;
	const list = (names: string[]) =>
		names.length > 4 ? `${names.slice(0, 4).join(', ')} and ${names.length - 4} more` : names.join(', ');

	/** Printed size, in whichever unit gives a number a person can picture. */
	let printed = $derived.by(() => {
		if (!stats?.size || format !== 'stl') return '';
		const { x, y, z } = stats.size;
		const big = Math.max(x, y, z) * stlMm;
		const [div, unit] = big >= 1000 ? [1000, 'm'] : big >= 10 ? [10, 'cm'] : [1, 'mm'];
		return `${[x, z, y].map((v) => n((v * stlMm) / div)).join(' × ')} ${unit}`;
	});

	// ---- open and close ----------------------------------------------------------
	const FOCUSABLE = 'button:not(:disabled), input:not(:disabled), [tabindex="0"]';

	$effect(() => {
		if (!open) return;
		const before = document.activeElement as HTMLElement | null;
		error = '';
		untrack(() => {
			editorStore.exportName = galleryStore.title;
		});
		void tick().then(() => dialogEl?.focus());
		return () => {
			if (before?.isConnected) before.focus();
		};
	});

	function close() {
		editorStore.exportOpen = false;
	}
	function onKeydown(e: KeyboardEvent) {
		// The dialog owns the keyboard while it's up. Letting these through would
		// have the viewport act on them as well.
		e.stopPropagation();
		if (e.key === 'Escape') {
			e.preventDefault();
			close();
			return;
		}
		if (e.key !== 'Tab' || !dialogEl) return;
		const items = [...dialogEl.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent);
		if (!items.length) return;
		const first = items[0];
		const last = items[items.length - 1];
		const at = document.activeElement;
		if (e.shiftKey && (at === first || at === dialogEl)) {
			e.preventDefault();
			last.focus();
		} else if (!e.shiftKey && at === last) {
			e.preventDefault();
			first.focus();
		}
	}
	function onTabKey(e: KeyboardEvent) {
		if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
		e.preventDefault();
		const i = TABS.findIndex((t) => t.id === tab);
		const next = TABS[(i + (e.key === 'ArrowRight' ? 1 : TABS.length - 1)) % TABS.length];
		setTab(next.id);
		dialogEl?.querySelector<HTMLElement>(`#export-tab-${next.id}`)?.focus();
	}
	function setTab(id: Tab) {
		editorStore.exportTab = id;
		error = '';
	}

	// ---- saving -------------------------------------------------------------------
	async function run(job: () => Promise<string>) {
		if (busy) return;
		busy = true;
		error = '';
		try {
			editorStore.toast(await job());
		} catch (e) {
			console.error('Joratali: export failed', e);
			error = e instanceof Error ? e.message : 'The export failed.';
		} finally {
			busy = false;
		}
	}
	const saved = (name: string, notes: string[]) => [`Saved ${name}`, ...notes].join('. ');

	const downloadFile = () =>
		run(async () => {
			const out = await exportFile(engine, { format, scope, name: editorStore.exportName, ground, stlMm });
			saveBlob(out.blob, out.filename);
			return saved(out.filename, [
				...(out.missing.length ? [`Left out ${list(out.missing)}`] : []),
				...out.warnings
			]);
		});

	const downloadParts = () =>
		run(async () => {
			if (!plan) return '';
			const out = await exportPartsFile(engine, plan.parts, plan.partsFile);
			saveBlob(out.blob, out.filename);
			return saved(out.filename, out.warnings);
		});

	const downloadImage = (img: EmitImage) =>
		run(async () => {
			saveBlob(await (await fetch(img.url)).blob(), img.filename);
			return `Saved ${img.filename}`;
		});

	const downloadPicture = () =>
		run(async () => {
			const name = `${fileBase(editorStore.exportName)}.png`;
			saveBlob(await exportImage(engine, { ...shot!, transparent, shadow }), name);
			return `Saved ${name}`;
		});

	function downloadCode() {
		if (!plan) return;
		const ext = { three: 'js', r3f: 'jsx', threlte: 'svelte' }[flavour];
		const name = flavour === 'three' ? `create${plan.name}.${ext}` : `${plan.name}.${ext}`;
		saveBlob(new Blob([code], { type: 'text/plain' }), name);
		editorStore.toast(`Saved ${name}`);
	}
	async function copyCode() {
		try {
			await navigator.clipboard.writeText(code);
			editorStore.toast('Copied');
		} catch {
			error = 'The browser blocked copying. Select the code and copy it by hand.';
		}
	}
	function downloadProject() {
		const name = `${fileBase(editorStore.exportName)}.joratali.json`;
		saveBlob(new Blob([serializeProject()], { type: 'application/json' }), name);
		editorStore.toast(`Saved ${name}`);
	}
</script>

{#snippet nameField()}
	<label class="field-row">
		<span>Name</span>
		<input type="text" class="name" bind:value={editorStore.exportName} spellcheck="false" placeholder="MyProp" />
	</label>
{/snippet}

{#snippet scopeField()}
	<FieldSegmented
		label="What to export"
		value={scope}
		options={[
			{ value: 'all', label: 'Everything' },
			...(hasSelection ? [{ value: 'selection', label: `Selected (${docStore.selectionRoots().length})` }] : [])
		]}
		onchange={(v) => (wantScope = v as ExportScope)}
	/>
{/snippet}

{#if open}
	<div
		class="ps-modal-backdrop show"
		role="presentation"
		onclick={(e) => {
			if (e.target === e.currentTarget) close();
		}}
	>
		<div
			class="ps-modal"
			role="dialog"
			aria-modal="true"
			aria-labelledby="export-title"
			tabindex="-1"
			bind:this={dialogEl}
			onkeydown={onKeydown}
		>
			<div class="ps-modal-head">
				<h2 id="export-title">Export</h2>
				<div class="ps-modal-tabs" role="tablist" aria-label="Export type">
					{#each TABS as t (t.id)}
						<button
							type="button"
							class="ps-mtab"
							class:active={tab === t.id}
							id="export-tab-{t.id}"
							role="tab"
							aria-selected={tab === t.id}
							aria-controls="export-panel"
							tabindex={tab === t.id ? 0 : -1}
							onclick={() => setTab(t.id)}
							onkeydown={onTabKey}>{t.label}</button
						>
					{/each}
				</div>
				<button type="button" class="ps-modal-close" onclick={close} aria-label="Close">
					{@html TOOLBAR_ICONS.close}
				</button>
			</div>

			<div class="ps-modal-body" id="export-panel" role="tabpanel" aria-labelledby="export-tab-{tab}">
				{#if tab === 'file'}
					<div class="formats" role="radiogroup" aria-label="File type">
						{#each EXPORT_FORMATS as f (f.id)}
							<label class="format" class:on={format === f.id}>
								<input type="radio" name="export-format" value={f.id} bind:group={format} />
								<b>{f.label}</b>
								<span>{f.use}</span>
							</label>
						{/each}
					</div>
					<div class="options">
						{@render nameField()}
						{@render scopeField()}
						<FieldToggle
							label="Centre it and sit it on the ground"
							value={ground}
							onchange={(v) => (ground = v)}
						/>
						{#if format === 'stl'}
							<FieldSegmented
								label="One unit prints as"
								value={stlUnit}
								options={STL_UNITS}
								onchange={(v) => (stlUnit = v)}
							/>
						{/if}
					</div>
					{#if stats}
						<dl class="readout">
							<div>
								<dt>Size</dt>
								<dd>
									{#if stats.size}{n(stats.size.x)} × {n(stats.size.y)} × {n(stats.size.z)}{:else}Empty{/if}
								</dd>
								<dd class="sub">width × height × depth</dd>
							</div>
							<div>
								<dt>Detail</dt>
								<dd>{count(stats.triangles, 'triangle')}</dd>
								<dd class="sub">{count(stats.objects, 'object')}</dd>
							</div>
							{#if printed}
								<div>
									<dt>Prints at</dt>
									<dd>{printed}</dd>
									<dd class="sub">width × depth × height</dd>
								</div>
							{/if}
						</dl>
						{#if stats.missing.length}
							<p class="note">
								{list(stats.missing)}
								{stats.missing.length === 1 ? "isn't" : "aren't"} loaded, so
								{stats.missing.length === 1 ? 'it' : 'they'} won't be in the file. Reconnect the folder in Library to
								include {stats.missing.length === 1 ? 'it' : 'them'}.
							</p>
						{/if}
						{#if stats.wireframe}
							<p class="note">Wireframe is only a way of drawing here. The file will have solid surfaces.</p>
						{/if}
					{/if}
				{:else if tab === 'code' && plan}
					<div class="options">
						{@render nameField()}
						<FieldSegmented
							label="Written for"
							value={flavour}
							options={FLAVOURS}
							onchange={(v) => (flavour = v as Flavour)}
						/>
						{@render scopeField()}
					</div>
					{#if plan.parts.length || codeImages.length}
						<div class="files">
							<p>
								This code loads {plan.parts.length + codeImages.length === 1 ? 'a file' : 'some files'}. Put
								{plan.parts.length + codeImages.length === 1 ? 'it' : 'them'} in your site's public folder.
							</p>
							{#if plan.parts.length}
								<button type="button" class="btn" disabled={busy} onclick={downloadParts}>{plan.partsFile}</button>
							{/if}
							{#each codeImages as img (img.constant)}
								<button type="button" class="btn" disabled={busy} onclick={() => downloadImage(img)}>
									{img.filename}
								</button>
							{/each}
						</div>
					{/if}
					{#if plan.missing.length}
						<p class="note">
							{list(plan.missing)}
							{plan.missing.length === 1 ? "isn't" : "aren't"} loaded, so the code has an empty group in
							{plan.missing.length === 1 ? 'its' : 'their'} place.
						</p>
					{/if}
					<!-- A scrolling region has to be reachable from the keyboard. -->
					<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
					<pre class="ps-code-out" tabindex="0" aria-label="Generated code">{code}</pre>
				{:else if tab === 'image'}
					<p class="lead">A picture of the view behind this window. Close it to change the angle.</p>
					{#if shot}
						<div class="shot" class:see-through={transparent}>
							{#if preview}<img src={preview} alt="How it will look" />{/if}
						</div>
					{/if}
					<div class="options">
						{@render nameField()}
						<FieldSegmented
							label="Aspect ratio"
							value={shape}
							options={RATIOS.map(({ value, label }) => ({ value, label }))}
							onchange={(v) => (shape = v as PictureShape)}
						/>
						<p class="field-note">Width against height. {RATIOS.find((r) => r.value === shape)!.note}</p>
						{#if shape === 'custom'}
							<div class="pixels">
								<NumberField plate label="W" name="Width in pixels" min={16} max={PICTURE_MAX} step={10} value={custom.width} onchange={(v) => (custom.width = Math.round(v))} />
								<NumberField plate label="H" name="Height in pixels" min={16} max={PICTURE_MAX} step={10} value={custom.height} onchange={(v) => (custom.height = Math.round(v))} />
							</div>
						{:else}
							<FieldSegmented
								label="Longest side, in pixels"
								value={longest}
								options={[
									{ value: '1080', label: '1,080', title: 'For a message or a web page' },
									{ value: '2160', label: '2,160', title: 'For a sharp screen' },
									{ value: '4320', label: '4,320', title: 'For print on a page' },
									{ value: '8640', label: '8,640', title: 'For a poster' }
								]}
								onchange={(v) => (longest = v)}
							/>
						{/if}
						<FieldToggle label="Transparent background" value={transparent} onchange={(v) => (transparent = v)} />
						<FieldToggle label="Shadow on the ground" value={shadow} onchange={(v) => (shadow = v)} />
					</div>
					{#if shot}
						<dl class="readout">
							<div>
								<dt>Picture</dt>
								<dd>{shot.width.toLocaleString()} × {shot.height.toLocaleString()}</dd>
								<dd class="sub">pixels, PNG</dd>
							</div>
						</dl>
						{#if shot.width * shot.height > 30_000_000}
							<p class="note">Large enough for a poster. It can take a few seconds.</p>
						{/if}
					{/if}
				{:else if tab === 'project'}
					<p class="lead">
						Saves the whole scene as a file you can open in Joratali again, on any computer, with every shape still
						editable. Other 3D apps can't read it.
					</p>
					<div class="options">{@render nameField()}</div>
				{/if}
				{#if error}<p class="error" role="alert">{error}</p>{/if}
			</div>

			<div class="ps-modal-foot">
				{#if tab === 'file'}
					<button type="button" class="btn primary" disabled={busy || !stats?.triangles} onclick={downloadFile}>
						{busy ? 'Preparing…' : `Download ${chosen.label}`}
					</button>
				{:else if tab === 'code'}
					<button type="button" class="btn" onclick={downloadCode}>Download</button>
					<button type="button" class="btn primary" onclick={copyCode}>Copy code</button>
				{:else if tab === 'image'}
					<button type="button" class="btn primary" disabled={busy} onclick={downloadPicture}>
						{busy ? 'Drawing…' : 'Download PNG'}
					</button>
				{:else}
					<button type="button" class="btn primary" onclick={downloadProject}>Download project</button>
				{/if}
			</div>
		</div>
	</div>
{/if}

<style>
	.ps-modal:focus {
		outline: none;
	}
	.formats {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(210px, 1fr));
		gap: 6px;
		margin-bottom: 16px;
	}
	.format {
		position: relative;
		display: block;
		padding: 10px 12px;
		background: var(--control);
		border: 1px solid var(--edge);
		border-radius: 6px;
		cursor: pointer;
		line-height: 1.45;
	}
	.format input {
		position: absolute;
		opacity: 0;
	}
	.format b {
		display: block;
		font-family: var(--font-disp);
		font-size: 14px;
		color: var(--ink-0);
	}
	.format span {
		font-size: 11.5px;
		color: var(--ink-1);
	}
	.format:hover {
		border-color: var(--accent-dim);
	}
	.format.on {
		border-color: var(--accent);
		background: var(--control-hi);
	}
	.format.on b {
		color: var(--accent-hi);
	}
	.format:focus-within {
		outline: 2px solid var(--accent-hi);
		outline-offset: 2px;
	}
	.options {
		display: flex;
		flex-direction: column;
		gap: 10px;
		max-width: 420px;
		margin-bottom: 14px;
	}
	.field-row {
		display: flex;
		align-items: center;
		gap: 12px;
		font-size: 12px;
		color: var(--ink-1);
	}
	.options .field-row input.name {
		flex: 1;
		margin: 0;
	}
	.lead,
	.note,
	.error,
	.files p {
		margin: 0 0 12px;
		font-size: 12.5px;
		line-height: 1.55;
		color: var(--ink-1);
		max-width: 60ch;
	}
	.note {
		padding-left: 10px;
		border-left: 2px solid var(--accent-dim);
	}
	.error {
		color: var(--danger-hi);
	}
	.files {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		margin-bottom: 12px;
	}
	.files p {
		flex-basis: 100%;
		margin-bottom: 2px;
	}
	.files .btn {
		font-family: var(--font-body);
	font-variant-numeric: tabular-nums;
		font-size: 11.5px;
	}
	.shot {
		display: grid;
		grid-template: 100% / 100%;
		place-items: center;
		height: 200px;
		overflow: hidden;
		margin: 0 0 14px;
		border: 1px solid var(--line);
		border-radius: 6px;
		background: var(--well);
	}
	.shot img {
		display: block;
		max-width: 100%;
		max-height: 100%;
	}
	/* The usual checkerboard for "nothing here". */
	.see-through img {
		background: repeating-conic-gradient(var(--control-hi) 0 25%, var(--control) 0 50%) 0 0 / 16px 16px;
	}
	.pixels {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 6px;
		max-width: 260px;
		margin-bottom: 10px;
	}
	.readout {
		display: flex;
		flex-wrap: wrap;
		gap: 10px 28px;
		margin: 0 0 14px;
	}
	.readout dt {
		font-size: 11.5px;
		color: var(--ink-1);
	}
	.readout dd {
		margin: 2px 0 0;
		font-family: var(--font-body);
	font-variant-numeric: tabular-nums;
		font-size: 13px;
		color: var(--ink-0);
	}
	.readout dd.sub {
		font-size: 10.5px;
		color: var(--ink-1);
	}
	.ps-code-out:focus-visible {
		outline: 2px solid var(--accent-hi);
		outline-offset: 2px;
	}
</style>
