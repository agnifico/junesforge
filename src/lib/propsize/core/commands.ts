/**
 * What each action does. The keyboard, the right-click menu and the toolbars
 * all come through here, so a thing works the same wherever you find it.
 */
import { docStore } from './document.svelte';
import { editorStore } from './editor.svelte';
import { galleryStore } from './gallery-store.svelte';
import type { ActionId } from './keymap.svelte';
import type { SceneEngine } from './scene-engine.svelte';
import { isGroup } from './types';

export function runAction(id: ActionId, engine: SceneEngine): boolean {
	const sel = docStore.selectedIds;
	const first = sel.length ? docStore.node(sel[0]) : undefined;
	const inMesh = !!editorStore.isolatedId;

	switch (id) {
		case 'tool.move': engine.setGizmoMode('translate'); return true;
		case 'tool.rotate': engine.setGizmoMode('rotate'); return true;
		case 'tool.resize': engine.setGizmoMode('scale'); return true;
		case 'tool.corners': engine.setGizmoMode('points'); return true;

		case 'edit.copy': engine.copyToClipboard(); return true;
		case 'edit.paste': engine.paste(); return true;
		case 'edit.duplicate': engine.duplicateSelection(); return true;
		case 'edit.linked': engine.duplicateSelection(true); return true;
		case 'edit.unlink': if (first) engine.unlinkNode(first); return true;
		case 'style.copy': if (first) engine.copyMaterialFrom(first); return true;
		case 'style.paste': engine.pasteMaterialToSelection(); return true;

		case 'edit.undo': engine.undo(); return true;
		case 'edit.redo': engine.redo(); return true;
		case 'edit.delete': if (inMesh) engine.modelDelete(); else engine.deleteSelection(); return true;
		case 'edit.group': if (sel.length) engine.groupSelection(); return true;
		case 'edit.ungroup': if (sel.some((s) => { const n = docStore.node(s); return n && isGroup(n); })) engine.ungroupSelection(); return true;
		case 'edit.hide': engine.setVisible([...sel], false); engine.setSelection([]); return true;
		case 'edit.showAll': engine.showAll(); return true;
		case 'edit.lock': engine.toggleLock(); return true;

		case 'select.all': if (inMesh) engine.selectAllModel(); else engine.selectAllTopLevel(); return true;
		case 'select.none':
			if (engine.cancelDrag()) return true;
			if (editorStore.contextMenu) { editorStore.contextMenu = null; return true; }
			if (editorStore.repeat.open) { editorStore.repeat.open = false; return true; }
			if (inMesh) {
				if (editorStore.isolationTool === 'model' && engine.hasModelSelection()) engine.clearModelSelection();
				else engine.exitIsolation();
			} else if (first?.parentId) engine.setSelection([first.parentId]);
			else engine.setSelection([]);
			return true;
		case 'select.linked': if (first) engine.selectLinked(first); return true;

		case 'place.drop': engine.dropDown(); return true;
		case 'place.flat': engine.layFlat(); return true;
		case 'place.repeat':
			if (sel.length || editorStore.repeat.open) editorStore.repeat.open = !editorStore.repeat.open;
			else editorStore.toast('Select something to repeat');
			return true;
		case 'place.corners': engine.copyAcross(['x', 'z']); return true;
		case 'place.smart':
			editorStore.smartSnap = !editorStore.smartSnap;
			editorStore.persistSettings();
			editorStore.toast(editorStore.smartSnap ? 'Smart snapping on' : 'Smart snapping off');
			return true;
		case 'place.grid': editorStore.toggleSnap(); return true;

		case 'view.frame': engine.focusOnSelection(); return true;
		case 'view.front': engine.setView('front'); return true;
		case 'view.right': engine.setView('right'); return true;
		case 'view.top': engine.setView('top'); return true;
		case 'view.corner': engine.setView('corner'); return true;
		case 'view.zoomIn': engine.zoomBy(0.8); return true;
		case 'view.zoomOut': engine.zoomBy(1.25); return true;

		case 'mesh.toggle': void engine.isolateSelection(); return true;
		case 'mesh.vertex': engine.setEditSelectMode('vertex'); return true;
		case 'mesh.edge': engine.setEditSelectMode('edge'); return true;
		case 'mesh.face': engine.setEditSelectMode('face'); return true;
		case 'mesh.move': engine.startModelGrab(); return true;
		case 'mesh.extrude': engine.modelExtrude(); return true;
		case 'mesh.inset': engine.modelInset(editorStore.insetAmount); return true;
		case 'mesh.cut': engine.modelLoopCut(); return true;
		case 'mesh.bevel': engine.modelBevel(editorStore.bevelAmount); return true;
		case 'mesh.merge': engine.modelMerge(); return true;
		case 'mesh.falloff':
			editorStore.modelProportional = !editorStore.modelProportional;
			editorStore.toast(editorStore.modelProportional ? 'Soft falloff on' : 'Soft falloff off');
			return true;

		case 'app.gallery': editorStore.galleryOpen = true; return true;
		case 'app.save': void galleryStore.save(engine); return true;
		case 'app.export': editorStore.exportOpen = true; return true;
		case 'app.shortcuts': editorStore.shortcutsOpen = !editorStore.shortcutsOpen; return true;
	}
	return false;
}
