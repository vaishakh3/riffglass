// Preview one checked change against the project the caller opened.
// Keep writes outside the SDK. A preview is evidence about this revision.
import { types } from 'node:util';
import { deserialize, serialize } from 'node:v8';
import { Diagnostic } from './diagnostic.mjs';
import { applyControlPatch } from './control-value.mjs';
import { inspectTarget } from './inspection.mjs';
import { checkEditPath, hash, inputsMatch, loadProject } from './project.mjs';
import { applyPartSetPatch, proposeControl, proposePartSet } from './project-controls.mjs';
import { applyPlacementPatch, proposePlacement, selectPlacement } from './part-placement.mjs';
import { previewOrbit } from './orbit-preview.mjs';
import { auditPlacement } from './placement-audit.mjs';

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

// An array subclass, getter or custom map can change the saved views
// between sheets. Only share ordinary data with the same ordered views.
function reusable(options) {
  if (types.isProxy(options) || Object.getPrototypeOf(options) !== Object.prototype) return false;
  for (const field of Reflect.ownKeys(options)) {
    if (!['compare', 'size', 'views'].includes(field)) return false;
    const descriptor = Object.getOwnPropertyDescriptor(options, field);
    if (!Object.hasOwn(descriptor, 'value')) return false;
    const list = descriptor.value;
    if (field !== 'views' || list === undefined) continue;
    if (types.isProxy(list) || !Array.isArray(list) || Object.getPrototypeOf(list) !== Array.prototype ||
        list.length > 8 || Reflect.ownKeys(list).length !== list.length + 1) return false;
    for (let i = 0; i < list.length; i++) {
      if (typeof Object.getOwnPropertyDescriptor(list, i)?.value !== 'string') return false;
    }
  }
  return true;
}

// The key uses validated layout data, never serialization of caller options.
function sheetKey({ target, tile, tiles }, fingerprint) {
  return JSON.stringify([target, fingerprint, tile.width, tile.height, ...tiles.map(t => t.view)]);
}

const sheetLimit = 2 * 1024 * 1024;

// Each review follows all reads from its saved plan and each temporary
// overlay. One review can compare several alternatives for the same edit.
function reviewInputs(project, sources, initial, name) {
  const { root } = project;
  const files = new Map(initial);
  const settings = {
    sourceBudget: 4 * 1024 * 1024, fileBudget: 512,
    observeRead(path, bytes) { track(files, path, bytes); },
  };
  // A fresh plan checks saved-only assets, even if a change hides them.
  // Keep comparisons on the original source and file-count budgets.
  const withinBudget = sources.size <= settings.fileBudget && project.sourceBytes <= settings.sourceBudget;
  function savedPlan() {
    if (!inputsMatch(root, initial)) throw stale();
    const original = withinBudget ? project : loadProject(root, new Map(), settings);
    const target = original.target(name);
    const plan = original.plan(target, withinBudget ? settings.observeRead : undefined);
    return { original, target, plan };
  }

  function draftFor(proposal, patch = applyControlPatch) {
    const { path, expectedSha256 } = proposal;
    if (initial.get(path)?.sha256 !== expectedSha256) throw stale();
    verify(path);
    const overlay = new Map([[path, patch(sources.get(path), proposal)]]);
    return loadProject(root, new Map(), { ...settings, overlay });
  }

  function verify(path) {
    if (!inputsMatch(root, files)) throw stale();
    if (path) checkEditPath(root, path, files);
  }

  return { withinBudget, savedPlan, draftFor, verify };
}

export function openForPreview(directory, sources, { sourceBudget, fileBudget } = {}) {
  const initial = new Map();
  let opening = true;
  const project = loadProject(directory, sources, {
    sourceBudget, fileBudget,
    observeRead(path, bytes) { if (opening) track(initial, path, bytes); },
  });
  opening = false;
  let last;

  function previewChange(name, request, options = {}, kind = 'control') {
    const placement = kind === 'placement';
    if (!options || typeof options !== 'object' || Array.isArray(options)) {
      throw new Diagnostic('RG405', placement ? 'Give placement preview options as an object.' : 'Give control preview options as an object.');
    }
    const plain = !placement && reusable(options);
    const { compare = false, ...inspectionOptions } = options;
    if (typeof compare !== 'boolean') throw new Diagnostic('RG405', 'Set compare to true or false.');
    if (placement) {
      const choice = selectPlacement(project, sources, name, request);
      if (choice.status === 'declined') return choice;
      request = choice.request;
    }
    const { withinBudget, savedPlan, draftFor, verify } = reviewInputs(project, sources, initial, name);
    let baseline, proposal, patch;
    if (placement) {
      proposal = proposePlacement(project, sources, name, request, () => (baseline ??= savedPlan()).plan);
      patch = applyPlacementPatch;
    } else if (kind === 'set') {
      proposal = proposePartSet(project, sources, name, request);
      patch = applyPartSetPatch;
    } else {
      proposal = proposeControl(project, sources, name, request);
    }
    if (proposal.status === 'declined') return proposal;

    const draft = draftFor(proposal, patch);
    const item = draft.target(name);
    let evaluated, movement;
    if (placement) {
      // Fitting can rescale the entire model even if the new faces touch.
      // Reject the change before returning any edits or drawing a sheet.
      baseline ??= savedPlan();
      evaluated = draft.plan(item);
      const audit = auditPlacement(baseline.plan.value, evaluated.value, proposal);
      verify();
      if (!audit.eligible) return { status: 'declined', target: name, reason: audit.reasons[0], audit };
      movement = { audit, fingerprint: baseline.plan.fingerprint, previewFingerprint: evaluated.fingerprint };
      if (inspectionOptions.part === undefined) inspectionOptions.part = proposal.child;
    }
    const tiles = [];
    const inspection = inspectTarget(draft, item, inspectionOptions, evaluated,
      compare ? pixels => tiles.push(pixels) : undefined);
    const result = { ...proposal, ...movement, inspection };
    let next;
    if (compare) {
      // Match the new cut in its actual order. An out-of-range frame on
      // the saved timeline must fail, even when selection was automatic.
      if (inspection.report.type === 'Video') {
        delete inspectionOptions.count;
        inspectionOptions.frames = inspection.report.tiles.map(tile => tile.frame);
      }
      const { original, target, plan } = baseline ?? savedPlan();
      const eligible = plain && withinBudget && target.type === 'Mesh' &&
        tiles.length * tiles[0].byteLength <= sheetLimit;
      const key = eligible && sheetKey(inspection.report, plan.fingerprint);
      if (eligible && last?.key === key) {
        const saved = { png: Buffer.from(last.png), report: deserialize(last.report) };
        const changedPixels = tiles.map((pixels, i) => differences(pixels, last.pixels[i]));
        result.comparison = { saved, changedPixels };
      } else {
        const changedPixels = [], pixels = [];
        const saved = inspectTarget(original, target, inspectionOptions, plan, (tile, i) => {
          changedPixels.push(differences(tiles[i], tile));
          if (eligible) pixels.push(tile);
        });
        result.comparison = { saved, changedPixels };
        if (eligible) {
          // Unlabelled tiles never escape. Keep separate copies of the
          // public PNG and report, including undefined fields and signed zero.
          const report = serialize(saved.report);
          const size = 2 * key.length + report.byteLength + saved.png.byteLength + pixels.length * pixels[0].byteLength;
          if (size <= sheetLimit) {
            next = { key, report, png: new Uint8Array(saved.png), pixels };
          }
        }
      }
    }
    verify(proposal.path);
    if (next) last = next;
    return result;
  }

  return {
    project,
    previewOrbit: (name, request) => previewOrbit(project, sources, name, request,
      reviewInputs(project, sources, initial, name), previewChange),
    previewControl: (name, request, options) => previewChange(name, request, options),
    previewPartSet: (name, request, options) => previewChange(name, request, options, 'set'),
    previewPlacement: (name, request, options) => previewChange(name, request, options, 'placement'),
  };
}
