// Keep the focused surface explicit. The caller's ordinary write/job gates
// still decide whether a tool is registered at all. This is a context budget,
// not a substitute for permissions or for project isolation.
export const authoringTools = new Map(Object.entries({
  project: 'List targets, source revisions and permissions. detail returns full data.',
  reference: 'Starter program, or query signatures, "plan" or "recipes". Set compact false for manuals.',
  source_read: 'Read a module, declaration, paged outline or lines with SHA-256.',
  check: 'Check project or inspect a target and its controls. detail returns full data.',
  patch_preview: 'Try append, unique replace (also for more), file or plan (JSON text to file). Give target and frame for PNG.',
  patch_apply: 'Save on exact revision. Optional previewFingerprint pins the reviewed target result.',
  fixes: 'Find compiler-checked fixes for source or a draft.',
  control_preview: 'Try a control value from check. Optional frame PNG.',
  control_apply: 'Set one control on the checked revision.',
  inspect: 'PNG of mesh views or video frames. Omit frames for highlights. Give subject for pose and visibility. Tile size 64–320 even. draft tries an unsaved patch.',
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
      const result = pick(control, ['id', 'type', 'value', 'unit', 'min', 'max', 'step', 'path', 'options']);
      if (control.readOnly) result.readOnly = true;
      return result;
    });
    output.revisions = Object.fromEntries(revisions);
  }
  return output;
}

export function briefControl(details) {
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
