// Preview a single checked literal against the project the caller opened.
// Keep writes outside the SDK. A preview is evidence about this revision.
import { Diagnostic } from './diagnostic.mjs';
import { applyControlPatch } from './control-value.mjs';
import { inspectTarget } from './inspection.mjs';
import { hash, inputsMatch, loadProject } from './project.mjs';
import { proposeControl } from './project-controls.mjs';

const stale = () => new Diagnostic('RG411', 'Project inputs changed. Reopen the project and preview the control again.');

function track(files, path, bytes) {
  const sha256 = hash(bytes);
  if (files.has(path) && files.get(path).sha256 !== sha256) throw stale();
  files.set(path, { sha256, size: bytes.length });
}

// Count changes in the pictures, excluding the sheet's labels and warnings.
function differences(a, b) {
  let count = 0;
  for (let i = 0; i < a.length; i += 4) {
    if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2] || a[i + 3] !== b[i + 3]) count++;
  }
  return count;
}

export function openForPreview(directory, sources) {
  const initial = new Map();
  let opening = true;
  const project = loadProject(directory, sources, {
    observeRead(path, bytes) { if (opening) track(initial, path, bytes); },
  });
  opening = false;

  function previewControl(name, request, options = {}) {
    if (!options || typeof options !== 'object' || Array.isArray(options)) {
      throw new Diagnostic('RG405', 'Give control preview options as an object.');
    }
    const { compare = false, ...inspectionOptions } = options;
    if (typeof compare !== 'boolean') throw new Diagnostic('RG405', 'Set compare to true or false.');
    const proposal = proposeControl(project, sources, name, request);
    if (proposal.status === 'declined') return proposal;

    const { root } = project;
    const files = new Map(initial);
    const settings = {
      sourceBudget: 4 * 1024 * 1024, fileBudget: 512,
      observeRead(path, bytes) { track(files, path, bytes); },
    };
    const source = sources.get(proposal.path);
    const overlay = new Map([[proposal.path, applyControlPatch(source, proposal)]]);
    if (!inputsMatch(root, initial)) throw stale();
    const draft = loadProject(root, new Map(), { ...settings, overlay });
    const tiles = [];
    const inspection = inspectTarget(draft, draft.target(name), inspectionOptions, undefined,
      compare ? pixels => tiles.push(pixels) : undefined);
    const result = { ...proposal, inspection };
    if (compare) {
      // Match the new cut in its actual order. An out-of-range frame on
      // the saved timeline must fail, even when selection was automatic.
      if (inspection.report.type === 'Video') {
        delete inspectionOptions.count;
        inspectionOptions.frames = inspection.report.tiles.map(tile => tile.frame);
      }
      // Reuse only the checked program. A fresh plan evaluates the saved
      // assets, even if the draft hid them. An edit can shorten an over-limit
      // module, so retain the loader's original budget diagnostics in that case.
      if (!inputsMatch(root, initial)) throw stale();
      const withinBudget = sources.size <= settings.fileBudget && project.sourceBytes <= settings.sourceBudget;
      const original = withinBudget ? project : loadProject(root, new Map(), settings);
      const target = original.target(name);
      const plan = original.plan(target, withinBudget ? settings.observeRead : undefined);
      const changedPixels = [];
      const saved = inspectTarget(original, target, inspectionOptions, plan,
        (pixels, i) => changedPixels.push(differences(tiles[i], pixels)));
      result.comparison = { saved, changedPixels };
    }
    if (!inputsMatch(root, files)) throw stale();
    return result;
  }

  return { project, previewControl };
}
