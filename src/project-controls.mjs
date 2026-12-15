// Project-facing control metadata. This part of authoring never plans a
// target, evaluates a mesh, reads a texture or writes a changed file.
import { reachable } from './compiler.mjs';
import { applyControlPatch, controlPatch } from './control-value.mjs';
import { resolveDirection } from './control-direction.mjs';
import { Diagnostic } from './diagnostic.mjs';
import { hash } from './project.mjs';

// A rendering fingerprint deliberately excludes labels. An edit must
// instead notice renamed aliases, added consumers and changes in imports.
// Bind a reviewed choice to the proposed literal as well as the project.
export function controlRevision(project, sources, target, id, value) {
  const revisions = Array.from(sources, ([file, text]) => [file, hash(text)]);
  return hash(JSON.stringify([project.manifest, revisions, target, id, value]));
}

export function targetControls(project, sources, target) {
  const item = project.target(target);
  const graph = reachable(project.program, item.id, item.settings);
  const revisions = new Map();
  const controls = [];
  for (const [id, { type, name, control }] of graph) {
    if (!control) continue;
    const path = control.location.file;
    if (!revisions.has(path)) revisions.set(path, hash(sources.get(path)));
    controls.push({ id, name, type, ...structuredClone(control), path,
      sha256: revisions.get(path), readOnly: path.startsWith('@') });
  }
  return controls;
}

// Traverse backwards once for the selected literal. Dormant branches and
// export settings count too. An affected output need not change every pixel.
export function affectedTargets(program, id) {
  const users = new Map();
  for (const [name, decl] of program.declarations) {
    for (const refs of [decl.refs, decl.typeRefs]) {
      if (!refs) continue;
      for (const ref of refs) {
        let list = users.get(ref);
        if (!list) users.set(ref, list = []);
        list.push(name);
      }
    }
  }
  const reached = new Set([id]);
  for (const ref of reached) for (const name of users.get(ref) ?? []) reached.add(name);
  const targets = [];
  for (const item of program.exports.values()) {
    if (reached.has(item.id) || reached.has(item.settings)) targets.push(item.name);
  }
  return targets;
}

export function proposeControl(project, sources, target, request) {
  const controls = targetControls(project, sources, target);
  let affected;
  const decision = resolveDirection(controls, request, id => affected = affectedTargets(project.program, id),
    target, project.program.exports.keys());
  if (!decision.control) return { target, status: 'declined', ...decision };
  const { control, value } = decision;
  const { id, name, path, type, sha256: expectedSha256 } = control;
  const decline = reason => ({ target, status: 'declined', reason, candidates: [id] });
  if (control.readOnly) return decline('This control belongs to a locked package.');
  const source = sources.get(path);
  let patch;
  try {
    patch = controlPatch(source, project.program.declarations.get(id), value);
  } catch (error) {
    if (!(error instanceof Diagnostic)) throw error;
    return decline(error.message);
  }
  const { offset, before, after } = patch;
  if (before === after) return decline('The value is already set.');
  if (Buffer.byteLength(applyControlPatch(source, patch)) > 256_000) return decline('The edited module would exceed 256,000 bytes.');
  return { status: 'proposed', target, id, name, path, type, value, expectedSha256,
    revision: controlRevision(project, sources, target, id, value), offset, before, after,
    affectedTargets: affected ?? affectedTargets(project.program, id) };
}
