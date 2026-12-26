/**
 * Keyboard shortcuts, as data.
 *
 * Every shortcut is an action with a name and one or more key chords. Two
 * starting sets ship: Propsize's own, and one for hands that know Blender.
 * Anything can be re-assigned on top of either, and only the changes are
 * saved, so improving a preset later reaches people who customised one key.
 */
import { readLocal, writeLocal } from './storage';

export type ActionDef = { id: string; label: string; group: string; hold?: boolean };

export const ACTIONS = [
	{ id: 'tool.move', label: 'Move', group: 'Tools' },
	{ id: 'tool.rotate', label: 'Rotate', group: 'Tools' },
	{ id: 'tool.resize', label: 'Resize', group: 'Tools' },
	{ id: 'tool.corners', label: 'Attach', group: 'Tools' },
	{ id: 'hold.corners', label: 'Attach while held', group: 'Tools', hold: true },

	{ id: 'edit.copy', label: 'Copy', group: 'Copies' },
	{ id: 'edit.paste', label: 'Paste', group: 'Copies' },
	{ id: 'edit.duplicate', label: 'Duplicate, or repeat the last step', group: 'Copies' },
	{ id: 'edit.linked', label: 'Linked duplicate', group: 'Copies' },
	{ id: 'edit.unlink', label: 'Unlink', group: 'Copies' },
	{ id: 'style.copy', label: 'Copy surface', group: 'Copies' },
	{ id: 'style.paste', label: 'Paste surface', group: 'Copies' },

	{ id: 'edit.undo', label: 'Undo', group: 'Edit' },
	{ id: 'edit.redo', label: 'Redo', group: 'Edit' },
	{ id: 'edit.delete', label: 'Delete', group: 'Edit' },
	{ id: 'edit.group', label: 'Group', group: 'Edit' },
	{ id: 'edit.ungroup', label: 'Ungroup', group: 'Edit' },
	{ id: 'edit.hide', label: 'Hide', group: 'Edit' },
	{ id: 'edit.showAll', label: 'Show everything hidden', group: 'Edit' },
	{ id: 'edit.lock', label: 'Lock or unlock', group: 'Edit' },

	{ id: 'select.all', label: 'Select all', group: 'Select' },
	{ id: 'select.none', label: 'Select nothing, or step back', group: 'Select' },
	{ id: 'select.linked', label: 'Select linked copies', group: 'Select' },

	{ id: 'place.drop', label: 'Drop onto what is below', group: 'Place' },
	{ id: 'place.flat', label: 'Lay flat, then drop', group: 'Place' },
	{ id: 'place.repeat', label: 'Repeat', group: 'Place' },
	{ id: 'place.corners', label: 'Repeat to corners', group: 'Place' },
	{ id: 'place.smart', label: 'Smart snapping on or off', group: 'Place' },
	{ id: 'place.grid', label: 'Grid steps on or off', group: 'Place' },

	{ id: 'view.frame', label: 'Zoom to selection', group: 'View' },
	{ id: 'view.front', label: 'Front', group: 'View' },
	{ id: 'view.right', label: 'Right', group: 'View' },
	{ id: 'view.top', label: 'Top', group: 'View' },
	{ id: 'view.corner', label: 'Three-quarter', group: 'View' },
	{ id: 'view.outline', label: 'Outline around the selection', group: 'View' },
	{ id: 'view.zoomIn', label: 'Zoom in', group: 'View' },
	{ id: 'view.zoomOut', label: 'Zoom out', group: 'View' },
	{ id: 'cam.forward', label: 'Move view forward', group: 'View', hold: true },
	{ id: 'cam.back', label: 'Move view back', group: 'View', hold: true },
	{ id: 'cam.left', label: 'Move view left', group: 'View', hold: true },
	{ id: 'cam.right', label: 'Move view right', group: 'View', hold: true },

	{ id: 'app.gallery', label: 'Gallery', group: 'App' },
	{ id: 'app.save', label: 'Save', group: 'App' },
	{ id: 'app.export', label: 'Export', group: 'App' },
	{ id: 'app.shortcuts', label: 'This list', group: 'App' }
] as const satisfies readonly ActionDef[];

export type ActionId = (typeof ACTIONS)[number]['id'];
export type PresetId = 'propsize' | 'blender';
type Keys = Partial<Record<ActionId, string[]>>;

const PROPSIZE: Keys = {
	'tool.move': ['1'], 'tool.rotate': ['2'], 'tool.resize': ['3'], 'tool.corners': ['4'], 'hold.corners': ['v'],
	'edit.copy': ['mod+c'], 'edit.paste': ['mod+v'], 'edit.duplicate': ['mod+d'], 'edit.linked': ['alt+d'], 'edit.unlink': ['alt+u'],
	'style.copy': ['mod+alt+c'], 'style.paste': ['mod+alt+v'],
	'edit.undo': ['mod+z'], 'edit.redo': ['mod+shift+z', 'mod+y'], 'edit.delete': ['delete', 'backspace'],
	'edit.group': ['mod+g', 'g'], 'edit.ungroup': ['mod+shift+g'], 'edit.hide': ['h'], 'edit.showAll': ['shift+h'], 'edit.lock': ['l'],
	'select.all': ['mod+a'], 'select.none': ['escape'], 'select.linked': ['shift+l'],
	'place.drop': ['e'], 'place.flat': ['shift+e'], 'place.repeat': ['r'], 'place.corners': ['c'], 'place.smart': ['shift+x'], 'place.grid': ['x'],
	'view.frame': ['f'], 'view.front': ['7'], 'view.right': ['8'], 'view.top': ['9'], 'view.corner': ['0'],
	'view.outline': ['o'], 'view.zoomIn': ['=', '+'], 'view.zoomOut': ['-'],
	'cam.forward': ['w'], 'cam.back': ['s'], 'cam.left': ['a'], 'cam.right': ['d'],
	'app.gallery': ['mod+o'], 'app.save': ['mod+s'], 'app.export': ['mod+e'], 'app.shortcuts': ['?']
};

const BLENDER: Keys = {
	...PROPSIZE,
	'tool.move': ['g'], 'tool.rotate': ['r'], 'tool.resize': ['s'], 'tool.corners': ['shift+tab'], 'hold.corners': ['v'],
	'edit.duplicate': ['shift+d'], 'edit.linked': ['alt+d'], 'edit.unlink': ['u'], 'edit.delete': ['x', 'delete'],
	'edit.group': ['mod+g'], 'edit.ungroup': ['mod+alt+g'], 'edit.hide': ['h'], 'edit.showAll': ['alt+h'], 'edit.lock': [],
	'select.all': ['a'], 'select.none': ['escape', 'alt+a'], 'select.linked': ['shift+l'],
	'place.drop': ['end'], 'place.flat': ['shift+end'], 'place.repeat': ['shift+r'], 'place.corners': ['c'], 'place.smart': ['shift+x'], 'place.grid': [],
	'view.frame': ['num.', '.'], 'view.front': ['num1'], 'view.right': ['num3'], 'view.top': ['num7'], 'view.corner': ['num0', '0'],
	'view.outline': ['alt+shift+z'], 'view.zoomIn': ['num+', '='], 'view.zoomOut': ['num-', '-'],
	'cam.forward': [], 'cam.back': [], 'cam.left': [], 'cam.right': []
};

export const PRESETS: { id: PresetId; label: string; keys: Keys; note: string }[] = [
	{ id: 'propsize', label: 'Joratali', keys: PROPSIZE, note: 'Number keys for tools, WASD to move around.' },
	{
		id: 'blender',
		label: 'Blender',
		keys: BLENDER,
		note: 'G, R and S pick the tool here. You then drag a handle, where Blender would follow the mouse straight away.'
	}
];

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

const NAMED: Record<string, string> = { ' ': 'space', esc: 'escape', del: 'delete' };

/** Turn a key press into a chord such as "mod+shift+z". Null for a bare modifier. */
export function chordOf(e: KeyboardEvent): string | null {
	const raw = e.key.toLowerCase();
	if (['shift', 'control', 'alt', 'meta', 'dead', 'capslock'].includes(raw) && !(raw === 'dead' && e.altKey)) return null;
	let key = NAMED[raw] ?? raw;
	let shift = e.shiftKey;
	if (/^Numpad./.test(e.code)) {
		const n = e.code.slice(6).toLowerCase();
		const sym: Record<string, string> = { decimal: '.', add: '+', subtract: '-', multiply: '*', divide: '/', enter: 'enter' };
		key = n === 'enter' ? 'enter' : 'num' + (sym[n] ?? n);
	} else if (e.altKey && /^(Key|Digit)/.test(e.code)) {
		// On a Mac, Option turns D into "∂", so read the physical key instead.
		key = e.code.replace(/^(Key|Digit)/, '').toLowerCase();
	} else if (shift && /^Digit/.test(e.code)) {
		key = e.code.slice(5);
	} else if (key.length === 1 && !/[a-z0-9]/.test(key)) {
		// "?" already says Shift was held.
		shift = false;
	}
	return `${e.ctrlKey || e.metaKey ? 'mod+' : ''}${e.altKey ? 'alt+' : ''}${shift ? 'shift+' : ''}${key}`;
}

const PRETTY: Record<string, string> = {
	mod: isMac ? '⌘' : 'Ctrl', alt: isMac ? '⌥' : 'Alt', shift: isMac ? '⇧' : 'Shift', escape: 'Esc', delete: isMac ? '⌦' : 'Del',
	backspace: isMac ? '⌫' : 'Backspace', tab: 'Tab', space: 'Space', arrowup: '↑', arrowdown: '↓', arrowleft: '←', arrowright: '→', end: 'End'
};

/** How a chord is written on screen. */
export function showChord(chord: string): string {
	const parts = chord.endsWith('+') ? [...chord.slice(0, -1).split('+').filter(Boolean), '+'] : chord.split('+');
	return parts
		.map((p) => PRETTY[p] ?? (/^num./.test(p) ? 'Num ' + p.slice(3) : p.length === 1 ? p.toUpperCase() : p[0].toUpperCase() + p.slice(1)))
		.join(isMac ? '' : '+');
}

const KEY = 'propsize:keys';

class Keymap {
	preset = $state<PresetId>('propsize');
	changes = $state<Keys>({});
	/** Changes made to the sets that aren't in use, kept for when you go back. */
	#kept: Partial<Record<PresetId, Keys>> = {};

	#table = $derived.by(() => {
		const base = PRESETS.find((p) => p.id === this.preset)!.keys;
		const out = {} as Record<ActionId, string[]>;
		for (const a of ACTIONS) out[a.id] = this.changes[a.id] ?? base[a.id] ?? [];
		return out;
	});

	keys(id: ActionId): string[] {
		return this.#table[id];
	}
	/** The first chord, ready to print in a tooltip or menu. Empty if none. */
	hint(id: ActionId): string {
		const k = this.#table[id][0];
		return k ? showChord(k) : '';
	}
	/** "Move (1)", for titles. */
	title(label: string, id: ActionId): string {
		const h = this.hint(id);
		return h ? `${label} (${h})` : label;
	}

	find(chord: string): ActionId | null {
		for (const a of ACTIONS) {
			if (this.#table[a.id].includes(chord)) return a.id;
		}
		return null;
	}

	/** Other actions that already use `chord`. */
	clashes(id: ActionId, chord: string): ActionId[] {
		return ACTIONS.filter((a) => a.id !== id && this.#table[a.id].includes(chord)).map((a) => a.id);
	}

	/** Give `chord` to `id`, taking it off anything it would clash with. */
	assign(id: ActionId, chord: string): ActionId[] {
		const lost = this.clashes(id, chord);
		const next = { ...this.changes, [id]: [chord] };
		for (const l of lost) next[l] = this.#table[l].filter((k) => k !== chord);
		this.changes = next;
		this.#save();
		return lost;
	}
	clear(id: ActionId) {
		this.changes = { ...this.changes, [id]: [] };
		this.#save();
	}
	restore(id: ActionId) {
		const next = { ...this.changes };
		delete next[id];
		this.changes = next;
		this.#save();
	}
	restoreAll() {
		this.changes = {};
		this.#save();
	}
	usePreset(id: PresetId) {
		if (id === this.preset) return;
		this.#kept[this.preset] = this.changes;
		this.preset = id;
		this.changes = this.#kept[id] ?? {};
		this.#save();
	}

	load() {
		try {
			const s = JSON.parse(readLocal(KEY) ?? 'null');
			if (!s) return;
			if (PRESETS.some((p) => p.id === s.preset)) this.preset = s.preset;
			const clean = (from: Record<string, unknown> | undefined) => {
				const ok: Keys = {};
				for (const a of ACTIONS) {
					const v = from?.[a.id];
					if (Array.isArray(v) && v.every((k) => typeof k === 'string')) ok[a.id] = v;
				}
				return ok;
			};
			this.changes = clean(s.changes);
			for (const p of PRESETS) if (p.id !== this.preset && s.kept?.[p.id]) this.#kept[p.id] = clean(s.kept[p.id]);
		} catch {
			/* a bad save just means the preset's own keys */
		}
	}
	#save() {
		writeLocal(KEY, JSON.stringify({ preset: this.preset, changes: this.changes, kept: this.#kept }));
	}
}

export const keymap = new Keymap();
