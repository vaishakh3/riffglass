// Search only authored start angles. Each candidate goes through the same
// revision checks, orbit fitting and full-scene occlusion test as a manual edit.
import { types } from 'node:util';
import { Diagnostic } from './diagnostic.mjs';
import { framing } from './framing.mjs';
import { prepareTimeline } from './jobs.mjs';
import { orbitSource } from './orbit-source.mjs';
import { offsetDegrees } from './part-units.mjs';
import { core } from './project.mjs';
import { controlSheet, proposeControl } from './project-controls.mjs';

const fields = ['shot', 'part', 'control', 'sheetRevision', 'size', 'limit'];
const subject = 'product';

function valid(request) {
  if (!request || typeof request !== 'object' || types.isProxy(request) ||
      Object.getPrototypeOf(request) !== Object.prototype || Reflect.ownKeys(request).length !== fields.length ||
      !fields.every(key => Object.hasOwn(Object.getOwnPropertyDescriptor(request, key) ?? {}, 'value'))) return false;
  const { shot, part, control, sheetRevision, size, limit } = request;
  return typeof shot === 'string' && /^[a-z][a-z0-9-]{0,31}$/.test(shot) && core.validPartKey(part) &&
    typeof control === 'string' && control.length <= 512 &&
    typeof sheetRevision === 'string' && /^[a-f0-9]{64}$/.test(sheetRevision) &&
    typeof size === 'string' && /^\d{2,3}x\d{2,3}$/.test(size) &&
    size.split('x').map(Number).every(n => n >= 64 && n <= 320 && n % 2 === 0) &&
    Number.isInteger(limit) && limit >= 0 && limit <= 180;
}

function* turns({ start, min, max }, limit) {
  for (let step = 30; step <= limit; step += 30) {
    for (const offset of [-step, step]) {
      const next = offsetDegrees(start, offset);
      if (next === undefined || next < min || next > max) continue;
      yield { start: next, offset };
      if (step === 180) return; // only one physical bearing, even across the range boundary
    }
  }
}

function measure(prepared, { shot, part }, margin, trial) {
  const { first, last, fps, timeline } = prepared;
  if (last <= first || last - first > 48) {
    trial.reason = 'Choose a detail shot lasting 1 to 48 frames.';
    return;
  }
  // orbitSource admits one fixed mesh and a moving camera. Inspect the
  // whole mesh, including anything in front of the selected part.
  const objects = timeline.sceneAt(core.frameTime(first, fps))?.objects;
  const product = objects?.length === 1 && objects[0];
  // Reading mesh can trigger a lazy wave simulation.
  const mesh = product?.id === subject && !product.waved && product.drift === undefined && product.mesh;
  if (!mesh || mesh.length > 128 || core.triangleCount(mesh) > 65_536 ||
      mesh.some(piece => piece.opacity < 1 || piece.material?.glass?.amount > 0 || piece.mirror?.clear)) {
    trial.reason = 'Use one static opaque product with at most 128 pieces and 65,536 triangles.';
    return;
  }
  const { samples } = framing(prepared, { subject, part, margin, clearance: 0.05 });
  trial.samples = samples;
  const hits = [];
  let worst;
  for (const [index, sample] of samples.entries()) {
    const { flags, close, subject: s } = sample;
    if (sample.frame !== first + index || sample.shot !== shot || close !== 0 ||
        flags.some(f => f !== 'blocked' && f !== 'mostly-blocked') ||
        s?.extent?.rect?.length !== 4 || s.extent.outside.length || s.potential < 4 || !Number.isFinite(s.visibility)) {
      trial.reason = `Frame ${sample.frame} cannot be scored safely (${flags.join(', ') || 'incomplete sample'}).`;
      return;
    }
    hits.push(s.visible);
    if (!worst || compareFraction(s, worst) < 0) worst = s;
  }
  if (hits.length !== last - first) {
    trial.reason = 'Missing frames in the selected shot.';
    return;
  }
  hits.sort((a, b) => a - b);
  const mid = Math.floor(hits.length / 2);
  const median = (hits[mid] + hits[hits.length - 1 - mid]) / 2;
  return { minimum: hits[0], worst, median, distance: Math.abs(trial.offset) };
}

// Counts are bounded by 65 × 37. Never rank with rounded visibility.
function compareFraction(a, b) {
  return a.visible * b.potential - b.visible * a.potential;
}

function better(a, b) {
  return (a.minimum - b.minimum || compareFraction(a.worst, b.worst) ||
    a.median - b.median || b.distance - a.distance) > 0;
}

function reject(score, saved) {
  if (score.minimum < 8) return 'Fewer than eight visible hits in a frame.';
  if (2 * score.worst.visible < score.worst.potential) return 'Less than half visible in a frame.';
  if (score.minimum <= saved.minimum || score.median <= saved.median) {
    return 'The minimum and median visible counts must both improve.';
  }
}

export function previewOrbit(project, sources, target, request, review, preview) {
  const trials = [];
  const decline = reason => ({ status: 'declined', target, reason, ...(trials.length && { search: { trials } }) });
  if (!valid(request)) return decline('Supply the shot, exact part, start control ID, sheetRevision, tile size and a 0–180 degree limit.');
  if (!review.withinBudget) return decline('Orbit previews support at most 512 files and 4 MiB of source.');
  const { shot, control, sheetRevision, part, size, limit } = request;
  try {
    const orbit = orbitSource(project, sources, target, request);
    if (orbit.reason) return decline(orbit.reason);
    const [width, height] = size.split('x').map(Number);
    if (Math.abs(width / height - orbit.aspect) > 0.0000005) return decline('Match the tile size to the authored orbit aspect.');
    if (controlSheet(project, sources, target).sheetRevision !== sheetRevision) return decline('Refresh the film control sheet.');
    const path = project.program.declarations.get(control).loc.file;
    review.verify(path);
    const saved = review.savedPlan();
    const original = prepareTimeline(saved.original, saved.target, { shot, size }, saved.plan);
    const baseline = { start: orbit.start, offset: 0, eligible: false, samples: [] };
    trials.push(baseline);
    const score = measure(original, request, orbit.padding, baseline);
    review.verify(path);
    if (!score) return decline(baseline.reason);
    if (!baseline.samples.some(s => s.flags.length)) {
      baseline.reason = 'No frame is blocked or mostly blocked.';
      return decline(baseline.reason);
    }
    baseline.reason = 'Saved angle.';
    const { first, last } = original;
    let best;
    for (const turn of turns(orbit, limit)) {
      const trial = { ...turn, eligible: false, samples: [] };
      trials.push(trial);
      const selection = { sheetRevision, selection: [control, turn.start] };
      const edit = proposeControl(project, sources, target, selection);
      if (edit.status !== 'proposed' || edit.id !== control || edit.path !== path ||
          edit.affectedTargets.length !== 1 || edit.affectedTargets[0] !== target) {
        trial.reason = edit.reason ?? 'The angle affects another export.';
        return decline(trial.reason);
      }
      const draft = review.draftFor(edit);
      const item = draft.target(target);
      let plan, rank;
      try {
        plan = draft.plan(item);
        const prepared = prepareTimeline(draft, item, { shot, size }, plan);
        if (prepared.first !== first || prepared.last !== last) return decline('The angle changed the shot range.');
        rank = measure(prepared, request, orbit.padding, trial);
      } catch (error) {
        // A fitted camera can exceed the world boundary on only one side.
        // Never continue after a stale input or budget failure.
        if (error.code !== 'RG308') throw error;
        trial.reason = error.message;
      }
      review.verify(path);
      if (!rank) continue;
      const reason = reject(rank, score);
      if (reason) {
        trial.reason = reason;
        continue;
      }
      trial.eligible = true;
      if (!best || better(rank, best.rank)) {
        best = { rank, selection, revision: edit.revision, fingerprint: plan.fingerprint, index: trials.length - 1 };
      }
    }
    if (!best) return decline('No angle within the limit improved the shot enough.');
    // Search all frames. Show at most eight, including the first and last.
    const count = Math.min(last - first, 8);
    const frames = Array.from({ length: count }, (_, i) =>
      first + Math.round(i * (last - first - 1) / Math.max(1, count - 1)));
    const result = preview(target, best.selection, { frames, size, compare: true, subject, part, margin: orbit.padding });
    review.verify(path);
    if (result.status !== 'proposed' || result.revision !== best.revision ||
        result.comparison.saved.report.fingerprint !== saved.plan.fingerprint ||
        result.inspection.report.fingerprint !== best.fingerprint) return decline('The reviewed shot changed during preview.');
    return { ...result, search: { trials, winner: best.index } };
  } catch (error) {
    // The shared evaluator also raises coded faults in the web runtime.
    if (!(error instanceof Diagnostic) && !(error instanceof Error && /^RG\d{3}$/.test(error.code))) throw error;
    return decline(error.message);
  }
}
