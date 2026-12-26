# Point editing (shelved 2026-12-26)

Moving a shape's own points, edges and faces: Tab to go in, then pull out,
inset, loop cut, bevel, merge, delete and soft falloff. It worked, but it isn't
part of the editor for now. Nothing in the app imports this folder, so none of
it is sent to visitors.

The last commit with it built in is `a0eaa99`.

## What's here

- `bmesh.ts`: the mesh itself and every operation on it (extrude, inset, bevel…)
- `model-overlay.ts`: drawing the points and edges, and picking them
- `bake.ts`: saving an edited shape into the document
- `wiring.patch`: everything that was taken out of the editor to unhook it: the
  engine methods, the toolbar, the panel, the shortcuts, the icons

## Still in the editor on purpose

Props saved with an edited shape still open, show and export. That needs the
`mesh` kind of object (`core/types.ts`) and `core/mesh-geom.ts`, which reads it.

## Bringing it back

Read `wiring.patch` as the list of places to hook into. While the editor hasn't
moved on much, it can be put back in one go:

1. `git apply -R --3way src/lib/propsize/shelved/point-editing/wiring.patch`
2. `git checkout a0eaa99 -- src/lib/propsize/core/bmesh.ts src/lib/propsize/core/model-overlay.ts`
3. Delete this folder.

Later on, a separate `PointEditor` class that the engine hands over to would age
better than methods inside `scene-engine.svelte.ts`.
