<script lang="ts">
	/** Every shortcut, searchable, and any of them can be changed: click the
	 *  key, press the new one. */
	import { editorStore } from '$lib/propsize/core/editor.svelte';
	import { ACTIONS, PRESETS, chordOf, keymap, showChord, type ActionId } from '$lib/propsize/core/keymap.svelte';
	import { TOOLBAR_ICONS } from '$lib/propsize/core/icons';

	const cmd = showChord('mod'), alt = showChord('alt'), shift = showChord('shift');
	const MOUSE: [string, string][] = [
		['Drag empty space', 'Look around'],
		['Right-drag', 'Slide the view'],
		['Scroll', 'Zoom'],
		['Click', 'Select. On a group, picks the whole group'],
		['Double-click', 'Step inside a group'],
		[`${cmd} click`, 'Pick one piece straight away'],
		[`${shift} click`, 'Add to the selection, or take away'],
		[`${shift} drag empty space`, 'Select with a box'],
		['Right-click', 'Menu'],
		['Drag an object', 'Slide it along the ground'],
		[`${shift} while dragging`, 'Straight line, or keep proportions'],
		[`${alt} while dragging`, 'Leave a copy behind, or resize from the middle'],
		[`${cmd} while dragging`, 'Ignore snapping'],
		['Arrow keys', `Nudge. With ${shift}, up and down`]
	];

	let dialog = $state<HTMLDialogElement>();
	let search = $state('');
	let listening = $state<ActionId | null>(null);
	let note = $state('');

	let q = $derived(search.trim().toLowerCase());
	let groups = $derived.by(() => {
		const out = new Map<string, { id: ActionId; label: string }[]>();
		for (const a of ACTIONS) {
			const hit = !q || a.label.toLowerCase().includes(q) || a.group.toLowerCase().includes(q) || keymap.keys(a.id).some((k) => showChord(k).toLowerCase() === q);
			if (hit) out.set(a.group, [...(out.get(a.group) ?? []), a]);
		}
		return [...out];
	});
	let mouse = $derived(MOUSE.filter(([k, v]) => !q || (k + ' ' + v).toLowerCase().includes(q)));
	let preset = $derived(PRESETS.find((p) => p.id === keymap.preset)!);
	const labelOf = (id: ActionId) => ACTIONS.find((a) => a.id === id)!.label;

	$effect(() => {
		if (!dialog) return;
		if (editorStore.shortcutsOpen && !dialog.open) {
			search = '';
			note = '';
			dialog.showModal();
		} else if (!editorStore.shortcutsOpen && dialog.open) dialog.close();
	});

	function onkeydown(e: KeyboardEvent) {
		if (!listening) {
			if (e.key !== 'Escape') return;
			// Safari's search box keeps Escape to itself.
			e.preventDefault();
			e.stopPropagation();
			return dialog?.close();
		}
		e.preventDefault();
		e.stopPropagation();
		if (e.key === 'Escape' && listening !== 'select.none') {
			listening = null;
			return;
		}
		const chord = chordOf(e);
		if (!chord) return;
		const lost = keymap.assign(listening, chord);
		note = lost.length ? `${showChord(chord)} was "${lost.map(labelOf).join('", "')}", which now has no key.` : `${labelOf(listening)} is now ${showChord(chord)}.`;
		listening = null;
	}
</script>

<dialog
	bind:this={dialog}
	aria-labelledby="keys-title"
	onclose={() => {
		editorStore.shortcutsOpen = false;
		listening = null;
	}}
	oncancel={(e) => listening && e.preventDefault()}
	onkeydowncapture={onkeydown}
	onclick={(e) => e.target === e.currentTarget && dialog?.close()}
>
	<div class="card">
		<header>
			<h2 id="keys-title">Shortcuts</h2>
			<input type="search" placeholder="Search" aria-label="Search shortcuts" bind:value={search} />
			<div class="presets" role="radiogroup" aria-label="Key set">
				{#each PRESETS as p (p.id)}
					<button type="button" role="radio" aria-checked={keymap.preset === p.id} onclick={() => { keymap.usePreset(p.id); note = ''; }}>{p.label}</button>
				{/each}
			</div>
			<button type="button" class="x" aria-label="Close" onclick={() => dialog?.close()}>{@html TOOLBAR_ICONS.close}</button>
		</header>
		<p class="note" role="status">{note || `${preset.note} Click any key to change it.`}</p>
		<div class="list">
			{#each groups as [name, items] (name)}
				<section>
					<h3>{name}</h3>
					{#each items as a (a.id)}
						{@const keys = keymap.keys(a.id)}
						<div class="row">
							<span>{a.label}</span>
							{#if keymap.changes[a.id]}
								<button type="button" class="undo" onclick={() => keymap.restore(a.id)} aria-label="Put back the usual key for {a.label}">Reset</button>
							{/if}
							<button
								type="button"
								class="key"
								class:listening={listening === a.id}
								class:none={!keys.length}
								aria-label="{a.label}: {keys.length ? keys.map(showChord).join(' or ') : 'no key'}. Change"
								onclick={() => (listening = listening === a.id ? null : a.id)}
								>{listening === a.id ? 'Press a key' : keys.length ? keys.map(showChord).join('  ') : 'None'}</button
							>
						</div>
					{/each}
				</section>
			{/each}
			{#if mouse.length}
				<section>
					<h3>Mouse</h3>
					{#each mouse as [k, v] (k)}
						<div class="row"><span>{v}</span><span class="gesture">{k}</span></div>
					{/each}
				</section>
			{/if}
			{#if !groups.length && !mouse.length}<p>Nothing matches "{search}".</p>{/if}
		</div>
		{#if Object.keys(keymap.changes).length}
			<footer><button type="button" class="btn" onclick={() => { keymap.restoreAll(); note = ''; }}>Put every key back</button></footer>
		{/if}
	</div>
</dialog>

<style>
	dialog {
		width: min(940px, calc(100vw - 32px));
		max-height: min(84vh, 760px);
		padding: 0;
		background: var(--card);
		border: 1px solid var(--line);
		border-radius: 12px;
		color: var(--ink-0);
		overflow: hidden;
	}
	dialog[open] {
		display: flex;
	}
	dialog::backdrop {
		background: rgba(9, 10, 11, 0.7);
	}
	.card {
		flex: 1;
		min-height: 0;
		display: flex;
		flex-direction: column;
	}
	header {
		display: flex;
		align-items: center;
		gap: 12px;
		padding: 16px 14px 0 22px;
	}
	h2 {
		margin: 0;
		font: 600 19px/1.2 var(--font-disp);
	}
	input {
		flex: 1;
		min-width: 80px;
		padding: 8px 11px;
		background: var(--well);
		border: 1px solid var(--line);
		border-radius: 6px;
		color: var(--ink-0);
		font: 400 13px/1.2 var(--font-body);
	}
	.presets {
		display: flex;
		padding: 2px;
		background: var(--well);
		border-radius: 7px;
	}
	.presets button {
		padding: 7px 12px;
		background: none;
		border: 0;
		border-radius: 5px;
		color: var(--ink-1);
		font: 500 12.5px/1 var(--font-body);
		cursor: pointer;
	}
	.presets button[aria-checked='true'] {
		background: var(--control-hi);
		color: var(--ink-0);
	}
	.x {
		padding: 8px;
		background: none;
		border: 0;
		color: var(--ink-1);
		cursor: pointer;
	}
	.x :global(svg) {
		display: block;
		width: 17px;
		height: 17px;
	}
	.x:hover {
		color: var(--ink-0);
	}
	.note {
		margin: 10px 22px 12px;
		font-size: 12.5px;
		line-height: 1.5;
		color: var(--ink-1);
	}
	.list {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
		padding: 0 22px 20px;
		columns: 2 300px;
		column-gap: 36px;
		border-top: 1px solid var(--line);
	}
	section {
		break-inside: avoid-column;
		padding-top: 16px;
	}
	h3 {
		margin: 0 0 4px;
		font: 600 13.5px/1.3 var(--font-disp);
		color: var(--accent-hi);
	}
	.row {
		display: flex;
		align-items: center;
		gap: 8px;
		min-height: 31px;
		font-size: 12.5px;
		break-inside: avoid;
	}
	.row > span:first-child {
		flex: 1;
	}
	.key {
		min-width: 34px;
		padding: 5px 9px;
		background: var(--control-hi);
		border: 1px solid transparent;
		border-bottom-color: #000;
		border-radius: 5px;
		color: var(--ink-0);
		font: 500 12px/1.2 var(--font-body);
		white-space: pre;
		cursor: pointer;
	}
	.key:hover {
		border-color: var(--accent-dim);
	}
	.key.none {
		background: none;
		border-color: var(--line);
		color: var(--ink-1);
	}
	.key.listening {
		background: var(--accent);
		color: #15121f;
	}
	.undo {
		padding: 4px;
		background: none;
		border: 0;
		color: var(--ink-1);
		font: 400 11.5px/1 var(--font-body);
		text-decoration: underline;
		cursor: pointer;
	}
	.gesture {
		color: var(--ink-1);
		text-align: right;
	}
	footer {
		padding: 12px 22px;
		border-top: 1px solid var(--line);
	}
	:focus-visible {
		outline: 2px solid var(--accent-hi);
		outline-offset: 1px;
	}
</style>
