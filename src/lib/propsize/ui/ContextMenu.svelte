<script lang="ts">
	/** Right-click, on the view or on a row in the list. Same actions, same
	 *  names and same shortcuts as everywhere else. */
	import { tick } from 'svelte';
	import { docStore } from '$lib/propsize/core/document.svelte';
	import { editorStore } from '$lib/propsize/core/editor.svelte';
	import { runAction } from '$lib/propsize/core/commands';
	import { keymap, type ActionId } from '$lib/propsize/core/keymap.svelte';
	import { isGroup, isImported } from '$lib/propsize/core/types';
	import type { SceneEngine } from '$lib/propsize/core/scene-engine.svelte';

	let { engine }: { engine: SceneEngine } = $props();

	type Item = { label: string; id?: ActionId; run?: () => void; danger?: boolean };

	let sections = $derived.by((): Item[][] => {
		if (!editorStore.contextMenu) return [];
		const roots = docStore.selectionRoots();
		const one = roots.length === 1 ? roots[0] : null;
		const hiddenAny = docStore.doc.nodes.some((n) => !n.visible);
		if (!roots.length)
			return [
				[{ label: 'Paste', id: 'edit.paste' }, { label: 'Select all', id: 'select.all' }],
				[
					{ label: 'Zoom to fit', id: 'view.frame' },
					...(hiddenAny ? [{ label: 'Show everything hidden', id: 'edit.showAll' as ActionId }] : [])
				]
			];
		const locked = roots.every((n) => n.locked);
		return [
			[
				{ label: 'Copy', id: 'edit.copy' },
				{ label: 'Paste', id: 'edit.paste' },
				{ label: 'Duplicate', id: 'edit.duplicate' },
				{ label: 'Linked duplicate', id: 'edit.linked' }
			],
			[
				...(one?.dataLink
					? [
							{ label: 'Select linked copies', id: 'select.linked' as ActionId },
							{ label: 'Unlink', id: 'edit.unlink' as ActionId }
						]
					: []),
				...(roots.length > 1
					? [
							{ label: 'Link together', run: () => engine.linkSelection() },
							{ label: 'Repeat to corners', id: 'place.corners' as ActionId }
						]
					: []),
				{ label: 'Repeat', id: 'place.repeat' },
				{ label: 'Drop onto what is below', id: 'place.drop' },
				{ label: 'Lay flat', id: 'place.flat' }
			],
			[
				...(one ? [{ label: 'Copy size', run: () => engine.copyDimensionsFrom(one) }] : []),
				...(editorStore.dimensionClipboard
					? [{ label: `Match size of ${editorStore.dimensionClipboard.from}`, run: () => engine.pasteDimensionsToSelection({ x: true, y: true, z: true }) }]
					: []),
				{ label: `Round size to ${editorStore.snapStep}`, run: () => engine.roundDimensionsToStep() }
			],
			[
				...(roots.length > 1 ? [{ label: 'Group', id: 'edit.group' as ActionId }] : []),
				...(one && isGroup(one) ? [{ label: 'Ungroup', id: 'edit.ungroup' as ActionId }] : []),
				...(one && !isGroup(one)
					? [
							...(isImported(one) ? [] : [{ label: 'Edit points', id: 'mesh.toggle' as ActionId }]),
							{ label: 'Copy surface', id: 'style.copy' as ActionId }
						]
					: []),
				...(editorStore.materialClipboard ? [{ label: 'Paste surface', id: 'style.paste' as ActionId }] : [])
			],
			[
				{ label: 'Zoom to it', id: 'view.frame' },
				{ label: locked ? 'Unlock' : 'Lock', id: 'edit.lock' },
				{ label: 'Hide', id: 'edit.hide' },
				...(hiddenAny ? [{ label: 'Show everything hidden', id: 'edit.showAll' as ActionId }] : [])
			],
			[{ label: 'Delete', id: 'edit.delete', danger: true }]
		];
	});

	let el = $state<HTMLDivElement>();
	let back: HTMLElement | null = null;

	$effect(() => {
		const at = editorStore.contextMenu;
		if (!at || !el) return;
		back = document.activeElement as HTMLElement | null;
		el.showPopover();
		void tick().then(() => {
			if (!el) return;
			const { offsetWidth: w, offsetHeight: h } = el;
			el.style.left = `${Math.max(8, Math.min(at.x + 2, window.innerWidth - w - 8))}px`;
			el.style.top = `${Math.max(8, Math.min(at.y + 2, window.innerHeight - h - 8))}px`;
			el.focus();
		});
	});

	function close() {
		editorStore.contextMenu = null;
		if (el?.matches(':popover-open')) el.hidePopover();
		if (back?.isConnected) back.focus({ preventScroll: true });
	}
	function pick(item: Item) {
		close();
		if (item.id) runAction(item.id, engine);
		else item.run?.();
	}
	function onkeydown(e: KeyboardEvent) {
		e.stopPropagation();
		const items = [...(el?.querySelectorAll<HTMLElement>('[role=menuitem]') ?? [])];
		const i = items.indexOf(document.activeElement as HTMLElement);
		if (e.key === 'ArrowDown') items[(i + 1) % items.length]?.focus();
		else if (e.key === 'ArrowUp') items[(i <= 0 ? items.length : i) - 1]?.focus();
		else if (e.key === 'Home') items[0]?.focus();
		else if (e.key === 'End') items.at(-1)?.focus();
		else if (e.key === 'Escape' || e.key === 'Tab') close();
		else return;
		e.preventDefault();
	}
</script>

{#if editorStore.contextMenu}
	<div
		class="menu"
		popover="auto"
		role="menu"
		tabindex="-1"
		aria-label="Actions"
		bind:this={el}
		{onkeydown}
		oncontextmenu={(e) => e.preventDefault()}
		ontoggle={(e) => e.newState === 'closed' && (editorStore.contextMenu = null)}
	>
		{#each sections.filter((s) => s.length) as s, i (i)}
			<div role="group">
				{#each s as item (item.label)}
					<button type="button" role="menuitem" tabindex="-1" class:danger={item.danger} onclick={() => pick(item)} onpointerenter={(e) => e.currentTarget.focus()}>
						{item.label}
						{#if item.id && keymap.hint(item.id)}<kbd>{keymap.hint(item.id)}</kbd>{/if}
					</button>
				{/each}
			</div>
		{/each}
	</div>
{/if}

<style>
	.menu {
		position: fixed;
		inset: auto;
		margin: 0;
		min-width: 220px;
		padding: 0;
		background: var(--bg-1);
		border: 1px solid var(--line);
		border-radius: 8px;
		box-shadow: 0 12px 30px rgba(0, 0, 0, 0.5);
		color: var(--ink-0);
		overflow: auto;
		max-height: calc(100vh - 16px);
	}
	.menu:focus {
		outline: 0;
	}
	div[role='group'] {
		padding: 4px;
	}
	div[role='group'] + div[role='group'] {
		border-top: 1px solid var(--line);
	}
	button {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 24px;
		width: 100%;
		padding: 7px 9px;
		background: none;
		border: 0;
		border-radius: 5px;
		color: inherit;
		font: 400 12.5px/1.2 var(--font-body);
		text-align: left;
		cursor: pointer;
	}
	button:focus {
		outline: 0;
		background: var(--bg-3);
	}
	button:focus-visible {
		box-shadow: inset 0 0 0 1px var(--brass);
	}
	button.danger {
		color: #e79482;
	}
	kbd {
		font: 400 11.5px/1 var(--font-body);
		color: var(--ink-1);
	}
</style>
