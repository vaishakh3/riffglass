import { Diagnostic } from '../diagnostic.mjs';
import { controlKey } from '../control-value.mjs';

// Keep the focused surface explicit. The caller's ordinary write/job gates
// still decide whether a tool is registered at all. This is a context budget,
// not a substitute for permissions or for project isolation.
export const authoringTools = new Map(Object.entries({
  project: 'List targets, source revisions and permissions. detail returns full data.',
  reference: 'Starter program or query signatures, brief, plan, recipes. Set compact false for manuals.',
  source_read: 'Read a module, declaration, paged outline or lines with SHA-256.',
  check: 'Check project or target. detail for full data. With target search controls by ID, label, alias or preset substring (empty for all). Use nextOffset as offset.',
  patch_preview: 'Try append, unique replace (+also), file, plan (JSON) or brief (parts list). target and frame for PNG.',
  patch_apply: 'Save on exact revision. brief requires target Model/Film and previewFingerprint. Optional pin otherwise.',
  fixes: 'Find compiler-checked fixes for source or a draft.',
  control_preview: 'Try one English request or id/value/expectedSha256. Optional frame PNG. Review affectedTargets.',
  control_apply: 'Set one checked value or pass the preview’s apply object.',
  inspect: 'PNG. Mesh contacts true or [partA, partB] measures gaps and crossings. Video frames or highlights with subject visibility. part selects an exact key on subject. size 64–320 even. draft tries a patch.',
  preview_frame: 'PNG at zero-based frame. Default authored, layout is fastest.',
  initialize: 'Create project in selected directory. Never overwrites.',
  job_start: 'Start build, render or verify-film on the returned manifest. Pass id to job_wait.',
  job_wait: 'Poll with waitMs up to 10000. detail returns full data.',
  job_cancel: 'Cancel a job.',
}).map(([name, description]) => ['riffglass_' + name, description]));

export const authoringInstructions = 'Start with riffglass_project or initialize. reference gives a complete program. '
  + 'Use patch_preview then patch_apply with the current file SHA-256 (null to create). '
  + 'Include target and frame for PNG. On RG411 read and reconcile. Use check for controls, job_wait for outcomes.';

function pick(value, keys) {
  return Object.fromEntries(keys.filter(key => Object.hasOwn(value, key)).map(key => [key, value[key]]));
}

function summarize(output, name, list, limit, item) {
  if (!list) return;
  output[name] = list.slice(0, limit).map(item);
  if (list.length > limit) output[name + 'Total'] = list.length;
}

export function briefProject(project) {
  const { name, entry, toolchain, files, targets } = project;
  const output = { name, entry, toolchain };
  summarize(output, 'files', files, 16, file => pick(file, ['path', 'sha256', 'readOnly']));
  summarize(output, 'targets', targets, 32, target => pick(target, ['name', 'type', 'path']));
  return output;
}

// Limit the serialized page and its structured response envelope to 8 KiB.
// Count escaped UTF-8 including the per-module hashes and continuation.
export const pageBytes = 8192 - 64;

export function boundedControls(data) {
  if (!data || Buffer.byteLength(JSON.stringify(data)) > pageBytes) {
    throw new Diagnostic('RG429', 'The full control sheet or preview exceeds 8 KiB. Try a focused control search with --authoring.');
  }
  return data;
}

function controlRow(control) {
  const row = pick(control, ['id', 'type', 'value', 'unit', 'min', 'max', 'step', 'path', 'options']);
  if (control.readOnly) row.readOnly = true;
  return row;
}

export function controlPage(check, { controls = '', offset = 0, limit = 16, fingerprint }) {
  if (fingerprint !== undefined && check.fingerprint !== fingerprint) {
    throw new Diagnostic('RG426', 'The target changed. Restart the control search.');
  }
  const needle = controlKey(controls);
  const includes = text => controlKey(text).includes(needle);
  const matches = (check.controls ?? []).filter(c => includes(c.id) || includes(c.label) ||
    c.aliases?.some(includes) || c.choices?.some(choice => includes(choice.label)));
  const page = { target: check.target, fingerprint: check.fingerprint, controls: [],
    controlsTotal: matches.length, revisions: {} };
  const fits = () => Buffer.byteLength(JSON.stringify(page)) <= pageBytes;
  for (const c of matches.slice(offset, offset + limit)) {
    const row = { ...controlRow(c), ...pick(c, ['aliases', 'choices', 'format']) };
    if (c.label !== c.id.split('#')[1]) row.label = c.label;
    const known = Object.hasOwn(page.revisions, c.path);
    page.revisions[c.path] = c.sha256;
    page.controls.push(row);
    const next = offset + page.controls.length;
    if (next < matches.length) page.nextOffset = next;
    else delete page.nextOffset;
    if (fits()) continue;
    if (page.controls.length > 1) {
      page.controls.pop();
      if (!known) delete page.revisions[c.path];
      page.nextOffset = next - 1;
      break;
    }
    // Keep the current value and pin even for unusually long vocabularies.
    if (row.choices || row.aliases) {
      delete row.choices;
      delete row.aliases;
      row.metadataOmitted = true;
      if (fits()) continue;
    }
    // Multibyte or escaped strings can exceed the budget on their own.
    delete row.value;
    row.valueOmitted = true;
    if (!fits()) throw new Diagnostic('RG429', 'Control metadata exceeds the page limit. Use detail or skip this offset.');
  }
  return page;
}

export function briefCheck(check) {
  const output = pick(check, ['target', 'type', 'path', 'fingerprint', 'frames', 'duration', 'fps', 'subtitleCues', 'playbackAudio', 'grid', 'stage']);
  if (check.asset) {
    output.asset = pick(check.asset, ['units', 'bounds', 'triangles', 'pieces']);
    summarize(output.asset, 'parts', check.asset.parts, 32, part => pick(part, ['key', 'pieces']));
  }
  summarize(output, 'shots', check.shots, 24, shot => pick(shot, ['name', 'range']));
  if (check.controls) {
    const revisions = new Map();
    summarize(output, 'controls', check.controls, 32, control => {
      revisions.set(control.path, control.sha256);
      return controlRow(control);
    });
    output.revisions = Object.fromEntries(revisions);
  }
  return output;
}

export function briefControl(details) {
  if (details.status === 'declined') return details;
  if (details.status === 'proposed') {
    return { ...pick(details, ['status', 'path', 'affectedTargets', 'picture', 'apply']),
      patch: pick(details.patch, ['offset', 'before', 'after']) };
  }
  return pick(details, ['applied', 'path', 'sha256', 'target', 'id', 'value', 'fingerprint', 'picture']);
}

function delivery(result) {
  return pick(result, ['target', 'output', 'manifest', 'audio', 'fingerprint', 'frames', 'rate', 'duration', 'width', 'height', 'warnings']);
}

export function briefJob(job) {
  const output = pick(job, ['id', 'kind', 'status', 'target', 'diagnostic', 'historyError']);
  if (!job.result) return output;
  if (job.kind === 'verify-film' && job.result.audio) {
    const { target, manifest, output: movie, sha256, video, comparison, audio, warnings } = job.result;
    output.result = { target, manifest, output: movie, sha256, video, comparison, warnings,
      audio: pick(audio, ['rate', 'channels', 'samples', 'decodedSamples', 'comparedSamples', 'snrDb']) };
  } else if (job.kind === 'build' && Array.isArray(job.result)) output.result = job.result.map(delivery);
  else if (job.kind === 'render') output.result = delivery(job.result);
  else output.detailAvailable = true;
  return output;
}
