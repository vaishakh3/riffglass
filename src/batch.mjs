import { randomUUID } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { z } from 'zod';
import { Diagnostic } from './diagnostic.mjs';
import { core, atomic, fileInside, hash, json, loadProject, parseJson, readProjectFile } from './project.mjs';
import { reachable } from './compiler.mjs';
import { applyControlPatch, controlPatch } from './control-value.mjs';
import { graphics, sampleBoundary } from './artifacts.mjs';
import { audioRate } from './media-format.mjs';
import { estimateRender, prepareRender, renderPrepared, renderPreparedBrowser } from './jobs.mjs';
import { batchSpecLimit, pictureOptions } from './workspace-input.mjs';
import { pinJobBatch } from './mcp/job-plan.mjs';

export { batchSpecLimit };

const key = z.string().regex(/^[a-z][a-z0-9-]{0,31}$/);
const specSchema = z.strictObject({
  format: z.literal('riffglass.batch/1'),
  id: key,
  variants: z.array(z.object({ id: key }).passthrough()).min(1).max(32),
});
const dimensions = z.number().int().min(64).max(3840).multipleOf(2);
const maxCaptions = 16;
const maxDiagnostics = 8;
const variantSchema = z.strictObject({
  id: key,
  target: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,127}$/),
  controls: z.record(z.string().min(1).max(512), z.union([z.number(), z.boolean(), z.string().max(4096)])).optional(),
  ...pictureOptions,
  stems: z.boolean().optional(),
  expect: z.strictObject({
    dimensions: z.tuple([dimensions, dimensions]).optional(),
    duration: z.string().regex(/^\d{1,18}(?:\/[1-9]\d{0,17})?$/).optional(),
    frames: z.number().int().positive().optional(),
    audioSamples: z.number().int().nonnegative().optional(),
    audioBuses: z.array(z.string().regex(/^[a-z][a-z0-9-]{0,23}$/)).max(17).optional(),
    maskKinds: z.array(z.enum(['ellipse', 'rounded', 'polygon', 'image'])).max(4).optional(),
    firstMediaSample: z.number().int().nonnegative().nullable().optional(),
    subtitleCues: z.number().int().nonnegative().max(core.maxSubtitleCues).optional(),
    captions: z.array(z.string().min(1).max(640)).max(maxCaptions).optional(),
  }).optional(),
});

function checkedSchema(schema, value) {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  const notes = result.error.issues.slice(0, 4).map(issue => `${issue.path.join('.').slice(0, 160) || 'specification'}: ${issue.message.slice(0, 240)}`);
  throw new Diagnostic('RG436', 'Invalid batch specification or variant.', undefined, notes);
}

function batchSpec(directory, source) {
  const path = Buffer.isBuffer(source) ? null : source;
  if (path !== null && (typeof path !== 'string' || !path.endsWith('.json') || path.startsWith('-'))) {
    throw new Diagnostic('RG436', 'Choose a project-relative batch .json file.');
  }
  const root = realpathSync(directory);
  const bytes = path === null ? source : readProjectFile(root, path, batchSpecLimit);
  if (bytes.length > batchSpecLimit) throw new Diagnostic('RG436', `A batch spec can use up to ${batchSpecLimit} bytes.`);
  const spec = checkedSchema(specSchema, parseJson(bytes, path ?? 'batch input'));
  if (new Set(spec.variants.map(variant => variant.id)).size !== spec.variants.length) {
    throw new Diagnostic('RG436', 'Batch variant IDs must be unique.');
  }
  return { root, path, spec, bytes, sha256: hash(bytes), folder: `build/_batches/batch-${spec.id}` };
}

const limits = { sourceBudget: 2_000_000, fileBudget: 128 };

function openProject(root) {
  const sources = new Map();
  try {
    return { sources, project: loadProject(root, sources, limits) };
  } catch (error) {
    return { error };
  }
}

function prepareVariant(base, variant, renderer) {
  if (base.error) throw base.error;
  let project = base.project;
  const edits = Object.entries(variant.controls ?? {});
  if (edits.length) {
    const target = project.target(variant.target);
    const declarations = reachable(project.program, target.id, target.settings);
    const byFile = new Map();
    for (const [id, value] of edits) {
      const declaration = declarations.get(id);
      if (!declaration?.control) throw new Diagnostic('RG429', `${id} is not a control reachable from ${variant.target}.`);
      const file = declaration.control.location.file;
      const patch = controlPatch(base.sources.get(file), declaration, value);
      if (!byFile.has(file)) byFile.set(file, []);
      byFile.get(file).push(patch);
    }
    const overlay = new Map(base.sources);
    for (const [file, patches] of byFile) {
      let source = overlay.get(file);
      for (const patch of patches.sort((a, b) => b.offset - a.offset)) source = applyControlPatch(source, patch);
      overlay.set(file, source);
    }
    project = loadProject(project.root, new Map(), { ...limits, overlay });
  }
  const prepared = prepareRender(project, project.target(variant.target), { ...variant, renderer });
  return { project, prepared };
}

function diagnostic(error) {
  if (!/^RG\d+$/.test(error?.code ?? '')) {
    return { code: 'RG499', message: 'The local variant operation failed.', notes: [] };
  }
  return { code: error.code, message: error.message.slice(0, 400), location: error.location,
    notes: (error.notes ?? []).slice(0, 3).map(note => note.slice(0, 180)) };
}

function inspectVariant(prepared, expect = {}) {
  const { timeline, fps, details, width, height, layout } = prepared;
  const diagnostics = [];
  let issues = 0;
  const fail = message => {
    if (issues++ < maxDiagnostics) diagnostics.push({ code: 'RG437', message, notes: [] });
  };
  const captions = new Set();
  const maskKinds = new Set();
  const frameAtOrAfter = time => core.ceil(core.mul(time, fps));

  function inspectTrack(track, origin, w, h, minimumFrame) {
    for (const { clip, start, end } of track.segments) {
      const entries = graphics.measureSceneText(clip, w, h);
      if (!entries.length && clip.kind !== 'shape') continue;
      const first = core.add(origin, start);
      const last = core.add(origin, end);
      const firstFrame = frameAtOrAfter(first);
      const endFrame = frameAtOrAfter(last);
      const visible = firstFrame < endFrame && minimumFrame < endFrame;
      if (visible && clip.kind === 'shape') maskKinds.add(clip.mask.kind);
      for (const entry of entries) {
        const where = `${entry.role} at ${core.show(first)}s`;
        if (entry.role === 'caption') {
          if (!entry.text.trim() || !visible) fail(`The ${where} is empty or never appears on a delivered frame.`);
          else if (captions.size <= maxCaptions) captions.add(entry.text);
        }
        if (!visible) continue;
        if (entry.overflow) fail(`The ${where} needs ${entry.width}x${entry.height} pixels and does not fit in ${entry.availableWidth ?? w}x${entry.availableHeight ?? h}.`);
        if (entry.unsupported.length) fail(`The ${where} uses unsupported glyphs: ${JSON.stringify(entry.unsupported)}.`);
      }
    }
    for (const layer of track.overlays) {
      if (!layer.opacity) continue;
      const bounds = graphics.layerBounds(layer.rectangle, w, h);
      const start = core.add(origin, layer.start);
      if (bounds.width <= 0 || bounds.height <= 0) {
        fail(`The overlay at ${core.show(start)}s rounds to an empty rectangle at delivery size.`);
        continue;
      }
      let first = frameAtOrAfter(start);
      if (layer.fade.n && core.compare(layer.fadeStart, layer.start) === 0 &&
          core.compare(core.frameTime(first, fps), start) === 0) first++;
      const firstVisible = first > minimumFrame ? first : minimumFrame;
      if (layer.mask && firstVisible < frameAtOrAfter(core.add(origin, layer.end))) maskKinds.add(layer.mask.kind);
      inspectTrack(layer.track, start, bounds.width, bounds.height, firstVisible);
    }
  }

  const audioSamples = sampleBoundary(timeline.duration, audioRate);
  const pictureDuration = core.frameTime(details.frames, fps);
  const audioDuration = core.tickTime(audioSamples, audioRate);
  const tail = core.sub(pictureDuration, audioDuration);
  const tolerance = core.add(core.frameTime(1, fps), core.tickTime(1, audioRate));
  if (audioSamples <= 0n || tail.n < 0n || core.compare(tail, tolerance) >= 0 ||
      timeline.audio.some(window => window.start.n < 0n || core.compare(window.start, window.end) >= 0 ||
        core.compare(window.end, timeline.duration) > 0)) {
    fail('Picture and audio must align on the delivery clock.');
  }
  let firstMediaSample = null;
  for (const window of timeline.audio) {
    const start = Number(sampleBoundary(window.start, audioRate));
    if (firstMediaSample === null || start < firstMediaSample) firstMediaSample = start;
  }
  inspectTrack(timeline, core.zero, width, height, 0n);
  for (const cue of timeline.subtitles) {
    if (!cue.burn) continue;
    const where = `burned subtitle at ${core.show(cue.start)}s`;
    if (frameAtOrAfter(cue.start) >= frameAtOrAfter(cue.end)) {
      fail(`The ${where} never appears on a delivered frame.`);
      continue;
    }
    const [entry] = graphics.measureSceneText({ caption: cue.text, typography: cue.typography }, width, height);
    if (entry.overflow) fail(`The ${where} does not fit in its ${entry.availableWidth ?? width}x${entry.availableHeight ?? height} area.`);
    if (entry.unsupported.length) fail(`The ${where} uses unsupported glyphs: ${JSON.stringify(entry.unsupported)}.`);
  }
  const actual = { ...details, layout, work: estimateRender(prepared).work,
    sampleRate: audioRate, audioSamples: Number(audioSamples), firstMediaSample,
    audioBuses: timeline.audioBuses, maskKinds: [...maskKinds].sort(),
    pictureDuration: core.show(pictureDuration), audioDuration: core.show(audioDuration), pictureTail: core.show(tail),
    subtitleCues: timeline.subtitles.length,
    captions: [...captions].slice(0, maxCaptions).map(text => text.slice(0, 640)), captionsTruncated: captions.size > maxCaptions,
  };
  if (expect.dimensions && (width !== expect.dimensions[0] || height !== expect.dimensions[1])) {
    fail(`Expected ${expect.dimensions.join('x')} dimensions, got ${width}x${height}.`);
  }
  if (expect.audioBuses && JSON.stringify([...expect.audioBuses].sort()) !== JSON.stringify(actual.audioBuses.map(({ name }) => name))) {
    fail('The routed audio buses differ from the expected bus list.');
  }
  if (expect.maskKinds && JSON.stringify([...expect.maskKinds].sort()) !== JSON.stringify(actual.maskKinds)) {
    fail('The visible masks and vector outlines differ from the expected kinds.');
  }
  if (expect.duration !== undefined) {
    const [n, d = '1'] = expect.duration.split('/');
    if (core.compare(timeline.duration, core.fraction(BigInt(n), BigInt(d))) !== 0) {
      fail(`Expected duration ${expect.duration}s, got ${actual.duration}s.`);
    }
  }
  for (const field of ['frames', 'audioSamples', 'firstMediaSample', 'subtitleCues']) {
    if (expect[field] !== undefined && expect[field] !== actual[field]) {
      fail(`Expected ${field} ${expect[field]}, got ${actual[field]}.`);
    }
  }
  if (expect.captions) {
    const expected = new Set(expect.captions);
    if (expected.size !== captions.size || [...expected].some(text => !captions.has(text))) {
      fail('The visible captions differ from the expected caption set.');
    }
  }
  return { actual, diagnostics, issues };
}

function prepareBatch(input, renderer) {
  const base = openProject(input.root);
  const variants = input.spec.variants.map(value => {
    try {
      const variant = checkedSchema(variantSchema, value);
      const { prepared } = prepareVariant(base, variant, renderer);
      const { actual, diagnostics, issues } = inspectVariant(prepared, variant.expect);
      const fingerprint = prepared.plan.fingerprint;
      const key = hash(JSON.stringify([fingerprint, actual.width, actual.height, actual.layout, actual.preset,
        actual.quality, renderer, Boolean(variant.stems)])).slice(0, 24);
      return { id: variant.id, target: variant.target, status: issues ? 'invalid' : 'ready',
        directory: `${input.folder}/${variant.id}-${key}`, fingerprint, actual, diagnostics, issues };
    } catch (error) {
      return { id: value.id, status: 'invalid', diagnostics: [diagnostic(error)], issues: 1 };
    }
  });
  const ready = variants.filter(variant => variant.status === 'ready').length;
  return { format: 'riffglass.batch-report/1', mode: 'preflight', id: input.spec.id, spec: input.path,
    specSha256: input.sha256, renderer, status: ready === variants.length ? 'ready' : ready ? 'partial' : 'failed', variants };
}

export function preflightBatch(directory, source, { renderer = 'software' } = {}) {
  return prepareBatch(batchSpec(directory, source), renderer);
}

export async function renderBatch(directory, source, { renderer = 'software', chrome } = {}) {
  const input = batchSpec(directory, source);
  const report = prepareBatch(input, renderer);
  pinJobBatch(report);
  report.mode = 'render';
  report.status = 'running';
  report.report = `${input.folder}/report-${randomUUID()}.json`;
  report.specSnapshot = `${input.folder}/spec-${input.sha256}.json`;
  atomic(fileInside(input.root, report.specSnapshot, { write: true }), input.bytes);
  const save = () => atomic(fileInside(input.root, report.report, { write: true }), json(report));
  save();
  for (const [index, variant] of report.variants.entries()) {
    if (variant.status !== 'ready') continue;
    variant.status = 'rendering';
    save();
    try {
      const specification = checkedSchema(variantSchema, input.spec.variants[index]);
      const { project, prepared } = prepareVariant(openProject(input.root), specification, renderer);
      if (prepared.plan.fingerprint !== variant.fingerprint) {
        throw new Diagnostic('RG411', 'Variant sources or pinned inputs changed after batch preflight.');
      }
      prepared.outputBase = `${variant.directory}/film`;
      const options = { ...specification, chrome, renderer };
      variant.delivery = ['webgl', 'webgpu'].includes(renderer) ? await renderPreparedBrowser(project, prepared, options) :
        renderPrepared(project, prepared, options);
      variant.status = 'succeeded';
    } catch (error) {
      variant.status = 'failed';
      variant.diagnostics.push(diagnostic(error));
      variant.issues++;
    }
    save();
  }
  const succeeded = report.variants.filter(variant => variant.status === 'succeeded').length;
  report.status = succeeded === report.variants.length ? 'succeeded' : succeeded ? 'partial' : 'failed';
  save();
  return report;
}
