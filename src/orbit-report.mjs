// Keep the transport reply compact. Decisions and shot selection come
// exclusively from previewOrbit, including the reason for each rejection.
import { lstatSync, readFileSync, realpathSync, unlinkSync } from 'node:fs';
import { Diagnostic } from './diagnostic.mjs';
import { atomic, fileInside, hash } from './project.mjs';
import { openForPreview } from './control-preview.mjs';

function summarize({ samples, ...trial }) {
  const row = { ...trial, checked: samples.length };
  const subjects = samples.map(s => s.subject);
  if (!subjects.length || subjects.some(s => !Number.isFinite(s?.visibility) || !s.potential)) {
    return { ...row, minimum: null, median: null, minimumFraction: null };
  }
  const hits = subjects.map(s => s.visible).sort((a, b) => a - b);
  const middle = Math.floor(hits.length / 2);
  const median = (hits[middle] + hits[hits.length - 1 - middle]) / 2;
  // Retain the actual integer pair at the first worst fraction, even on ties.
  const worst = subjects.reduce((a, b) => b.visible * a.potential < a.visible * b.potential ? b : a);
  return { ...row, minimum: hits[0], median, minimumFraction: [worst.visible, worst.potential] };
}

export function inspectOrbit(directory, { target, ...request }, sources = new Map()) {
  const { previewOrbit } = openForPreview(directory, sources, { sourceBudget: 4 * 1024 * 1024, fileBudget: 512 });
  const result = previewOrbit(target, request);
  const report = { status: result.status, target, ...request };
  if (result.search) {
    const { trials, winner } = result.search;
    report.search = { at: 'frame-start', frames: trials[0].samples.map(s => s.frame),
      checked: trials.reduce((n, t) => n + t.samples.length, 0), trials: trials.map(summarize),
      ...(winner !== undefined && { winner }) };
  }
  if (result.status === 'declined') return { report: { ...report, reason: result.reason }, images: [] };

  const { id, value, path, offset, before, after, expectedSha256, revision, affectedTargets, inspection, comparison } = result;
  const { saved, changedPixels } = comparison;
  const fingerprint = saved.report.fingerprint, previewFingerprint = inspection.report.fingerprint;
  const sheets = [saved, inspection];
  return {
    report: { ...report, path, affectedTargets, patch: { offset, before, after }, selection: [id, value],
      apply: { target, id, value, expectedSha256, revision, fingerprint, previewFingerprint },
      grid: inspection.report.grid, fps: inspection.report.fps,
      shownFrames: inspection.report.tiles.map(tile => tile.frame), changedPixels,
      images: sheets.map(({ report: { width, height, sha256 } }, i) => ({ role: i ? 'draft' : 'saved', width, height, sha256 })),
    },
    images: sheets.map(sheet => sheet.png),
  };
}

// Only the CLI publishes files. Check both destinations before publishing
// either sheet. A repeated review may reuse an identical ordinary file.
function publish(root, report, images) {
  const digest = hash(report.apply.revision + report.images.map(i => i.sha256).join('')).slice(0, 24);
  const prefix = 'build/_inspection/' + report.target + '.orbit.' + digest;
  const pending = [];
  for (const [i, image] of report.images.entries()) {
    image.output = prefix + (i === 0 ? '.saved.png' : '.png');
    const file = fileInside(root, image.output, { write: true });
    const info = lstatSync(file, { throwIfNoEntry: false });
    if (!info) pending.push({ file, bytes: images[i] });
    else if (!info.isFile() || info.nlink !== 1 || info.size !== images[i].length || !readFileSync(file).equals(images[i])) {
      throw new Diagnostic('RG401', 'Refusing to replace ' + image.output + '.');
    }
  }
  const created = [];
  try {
    for (const { file, bytes } of pending) {
      atomic(file, bytes, undefined, { exclusive: true });
      created.push({ file, bytes });
    }
  } catch (error) {
    for (const { file, bytes } of created) {
      try {
        if (realpathSync(file) === file && lstatSync(file).isFile() && readFileSync(file).equals(bytes)) unlinkSync(file);
      } catch { /* Another process may have moved the output. */ }
    }
    if (error.code === 'EEXIST') throw new Diagnostic('RG401', 'A review file appeared during publication.');
    throw error;
  }
}

export function orbitCommand(directory, args, sources) {
  const root = realpathSync(directory);
  const { report: data, images } = inspectOrbit(root, args, sources);
  const { status, target, shot, part, sheetRevision, search } = data;
  if (images.length) publish(root, data, images);
  const lines = [target + ' · ' + shot + ' · ' + part, 'Sheet revision ' + sheetRevision];
  if (search) {
    lines.push('Frame starts ' + search.frames.join(', ') + ' · ' + search.checked + ' checks');
    for (const [i, trial] of search.trials.entries()) {
      const counts = trial.minimumFraction
        ? ['minimum ' + trial.minimum, 'median ' + trial.median, 'lowest fraction ' + trial.minimumFraction.join('/')] : [];
      lines.push([trial.start + '°', ...counts, trial.reason ?? (i === search.winner ? 'winner' : 'eligible')].join(' · '));
    }
  }
  if (status === 'declined') lines.push('Declined · ' + data.reason);
  else {
    lines.push('Proposed · ' + data.control + ' · ' + data.patch.before + ' → ' + data.patch.after,
      'Pictured frames ' + data.shownFrames.join(', '), ...data.images.map(i => i.role + ' · ' + i.output));
  }
  return { data, text: lines.join('\n') };
}
