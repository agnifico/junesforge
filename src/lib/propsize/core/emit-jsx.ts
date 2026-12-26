/**
 * Code emitters, part two: the same plan as emit-three.ts, printed as a React
 * Three Fiber component and as a Threlte 8 (Svelte 5) component.
 *
 * Shapes and materials are built once and handed to every mesh that uses them,
 * rather than written as nested <boxGeometry> tags, so linked copies share one
 * of each here too. They're created inside the component, never at module
 * level: the pattern textures draw on a canvas, which doesn't exist while a
 * page is being rendered on a server.
 */
import { fileConstants, fileNote, indent, shadows, transformArgs, extraImports } from './emit-three';
import type { EmitNode, EmitPlan } from './emit-three';

/** `name="Table top"`, or braces when the name has something in it that a
 *  template would read as code. */
const nameAttr = (name: string) =>
	/^[\w \-().,:]*$/.test(name) ? `name="${name}"` : `name={${JSON.stringify(name)}}`;

function transformAttrs(e: EmitNode): string[] {
	const t = transformArgs(e.node);
	const out: string[] = [];
	if (t.position) out.push(`position={[${t.position}]}`);
	if (t.rotation) out.push(`rotation={[${t.rotation}]}`);
	if (t.scale) out.push(`scale={[${t.scale}]}`);
	return out;
}

function element(tag: string, attrs: string[], children: string[]): string {
	const open = `<${tag} ${attrs.join(' ')}`;
	return children.length ? `${open}>\n${indent(children.join('\n'), '  ')}\n</${tag}>` : `${open} />`;
}

const constants = (plan: EmitPlan) => [
	...(plan.shapes.length ? ['// Shapes', ...plan.shapes, ''] : []),
	...(plan.materials.length ? ['// Materials', ...plan.materials, ''] : [])
];

export function emitR3F(plan: EmitPlan): string {
	const loads = plan.parts.length > 0;
	const own = plan.constants.length > 0;
	const out: string[] = [`// Made with Joratali. Put <${plan.name} /> inside your <Canvas>.`];
	const note = fileNote(plan);
	if (note) out.push(note);
	if (own) out.push(`import * as THREE from 'three';`, ...extraImports(plan), `import { useMemo } from 'react';`);
	if (loads) out.push(`import { Clone, useGLTF } from '@react-three/drei';`);
	const consts = fileConstants(plan);
	if (consts.length) out.push('', ...consts);
	for (const h of plan.helpers) out.push('', h);
	if (own) {
		const names = plan.constants.join(', ');
		out.push('', `function makeShared() {`, indent([...constants(plan), `return { ${names} };`].join('\n'), '  '), '}');
	}

	const tag = (e: EmitNode): string => {
		const { cast, receive } = shadows(e.node);
		const attrs = [nameAttr(e.node.name)];
		const shadow = [...(cast ? ['castShadow'] : []), ...(receive ? ['receiveShadow'] : [])];
		const kids = e.children.map(tag);
		if (e.part) {
			attrs.push(`object={nodes.${e.part}}`, ...transformAttrs(e), ...shadow);
			return element('Clone', attrs, kids);
		}
		if (e.geo) {
			attrs.push(`geometry={${e.geo}}`, `material={${e.mat}}`, ...transformAttrs(e), ...shadow);
			return element('mesh', attrs, kids);
		}
		attrs.push(...transformAttrs(e));
		return element('group', attrs, kids);
	};

	const body: string[] = [];
	if (own) body.push(`const { ${plan.constants.join(', ')} } = useMemo(makeShared, []);`);
	if (loads) body.push(`const { nodes } = useGLTF(PARTS_FILE);`);
	if (body.length) body.push('');
	body.push('return (', indent(element('group', [`name="${plan.name}"`, '{...props}'], plan.tree.map(tag)), '  '), ');');
	out.push('', `export function ${plan.name}(props) {`, indent(body.join('\n'), '  '), '}');
	if (loads) out.push('', `useGLTF.preload(PARTS_FILE);`);
	return out.join('\n') + '\n';
}

export function emitThrelte(plan: EmitPlan): string {
	const loads = plan.parts.length > 0;
	const own = plan.constants.length > 0;
	const script: string[] = [`// Made with Joratali. Put <${plan.name} /> inside your <Canvas>.`];
	const note = fileNote(plan);
	if (note) script.push(note);
	if (own) script.push(`import * as THREE from 'three';`, ...extraImports(plan));
	script.push(`import { T } from '@threlte/core';`);
	if (loads) script.push(`import { useGltf } from '@threlte/extras';`);
	script.push('', `let props = $props();`);
	const consts = fileConstants(plan);
	if (consts.length) script.push('', ...consts);
	for (const h of plan.helpers) script.push('', h);
	if (own) script.push('', ...constants(plan).slice(0, -1));
	if (loads) {
		script.push(
			'',
			`const gltf = useGltf(PARTS_FILE);`,
			`function placePart(object, cast, receive) {`,
			`  const copy = object.clone();`,
			`  copy.traverse((o) => {`,
			`    if (o.isMesh) { o.castShadow = cast; o.receiveShadow = receive; }`,
			`  });`,
			`  return copy;`,
			`}`
		);
	}

	const tag = (e: EmitNode): string => {
		const { cast, receive } = shadows(e.node);
		const attrs = [nameAttr(e.node.name)];
		const kids = e.children.map(tag);
		if (e.part) {
			attrs.unshift(`is={placePart(nodes.${e.part}, ${cast}, ${receive})}`);
			attrs.push(...transformAttrs(e));
			return element('T', attrs, kids);
		}
		if (e.geo) {
			attrs.push(`geometry={${e.geo}}`, `material={${e.mat}}`, ...transformAttrs(e));
			if (cast) attrs.push('castShadow');
			if (receive) attrs.push('receiveShadow');
			return element('T.Mesh', attrs, kids);
		}
		attrs.push(...transformAttrs(e));
		return element('T.Group', attrs, kids);
	};

	let markup = element('T.Group', [`name="${plan.name}"`, '{...props}'], plan.tree.map(tag));
	if (loads) markup = `{#await gltf then { nodes }}\n${indent(markup, '  ')}\n{/await}`;
	// Split so this file's own tooling doesn't see a closing script tag.
	return `<script>\n${indent(script.join('\n'), '  ')}\n</` + `script>\n\n${markup}\n`;
}
