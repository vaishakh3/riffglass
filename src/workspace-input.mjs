import { z } from 'zod';
import { Diagnostic } from './diagnostic.mjs';
import { core, maxVideoFrames, relativePath } from './project.mjs';
import { audioRate, maxSequenceFrames, sequencePattern, sequenceRate } from './media-format.mjs';
import { maxTemporalSamples, picturePresets } from './render-quality.mjs';

export const targetName = z.string().max(128).regex(/^[A-Za-z_][A-Za-z0-9_]*$/);
const pathName = z.string().min(4).max(499);
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const frameIndex = z.number().int().min(0).max(maxVideoFrames - 1);
export const jobId = z.uuid();
export const batchSpecLimit = 64_000;
export const pictureOptions = {
  size: z.string().regex(/^\d{2,4}x\d{2,4}$/).optional(),
  preset: z.enum(Object.keys(picturePresets)).optional(),
  portrait: z.boolean().optional(), spatial: z.number().int().min(1).max(2).optional(),
  temporal: z.number().int().min(1).max(maxTemporalSamples).optional(), shutter: z.number().int().min(1).max(360).optional(),
};
export const editInput = z.strictObject({ path: pathName, text: z.string().max(256_000), expectedSha256: digest.nullable() });
export const sourceInput = z.strictObject({ path: pathName });
export const sectionInput = sourceInput.extend({
  declaration: targetName.optional(), outline: z.boolean().optional(),
  offset: z.number().int().min(0).max(256_000).optional(),
  fromLine: z.number().int().min(1).max(256_001).optional(), lines: z.number().int().min(1).max(256).optional(),
});
export const patchInput = editInput.extend({
  mode: z.enum(['append', 'replace', 'file', 'plan', 'brief', 'layout']), find: z.string().min(1).max(256_000).optional(),
  declaration: targetName.optional(), target: targetName.optional(), frame: frameIndex.optional(),
  also: z.array(z.strictObject({
    declaration: targetName.optional(), find: z.string().min(1).max(256_000), text: z.string().max(256_000),
  })).min(1).max(15).optional(),
});
export const batchInput = z.strictObject({
  path: pathName.regex(/^(?!-).+\.json$/).optional(),
  spec: z.record(z.string(), z.json()).optional(),
  renderer: z.enum(['software', 'webgl', 'webgpu']).optional(),
});
export const targetInput = z.strictObject({ target: targetName });
export const controlInput = targetInput.extend({
  id: z.string().min(1).max(512),
  value: z.union([z.number(), z.boolean(), z.string().max(4096)]),
  expectedSha256: digest,
  fingerprint: digest.optional(),
});
const quality = z.enum(['layout', 'draft', 'authored']).optional();
export const controlPreviewInput = controlInput.extend({ frame: frameIndex.optional(), quality });
export const directionInput = controlPreviewInput.pick({ target: true, fingerprint: true, frame: true, quality: true })
  .extend({ request: z.string().min(1).max(512) });
// A normal typed edit retains its original contract. A reviewed direction
// pins both sides of the preview as well as all the source it depended on.
export const controlApplyInput = controlInput.extend({ revision: digest.optional(), previewFingerprint: digest.optional() })
  .refine(input => input.revision === undefined ? input.previewFingerprint === undefined :
    input.fingerprint !== undefined && input.previewFingerprint !== undefined,
  'Pass the complete apply object from the control preview.');
export const previewInput = targetInput.extend({
  frame: frameIndex,
  width: z.number().int().min(64).max(960).default(320),
  height: z.number().int().min(64).max(540).default(180),
});
export const filmPreviewInput = previewInput.extend({ quality, fingerprint: digest.optional() });
export const inspectionInput = targetInput.extend({
  size: pictureOptions.size, fingerprint: digest.optional(),
  draft: patchInput.omit({ target: true, frame: true }).optional(),
  frames: z.array(frameIndex).min(1).max(8).optional(), count: z.number().int().min(2).max(8).optional(),
  contacts: z.union([z.literal(true), z.array(z.string().min(1).max(128)).length(2)]).optional(),
  views: z.array(z.enum(['front', 'quarter', 'right', 'back', 'left', 'high', 'low', 'rear'])).min(1).max(8).optional(),
  shot: z.string().min(1).max(32).optional(), subject: z.string().min(1).max(128).optional(),
  part: z.string().min(1).max(128).optional(),
  margin: z.number().min(0).lt(0.5).optional(), eventFraction: z.string().min(1).max(64).optional(),
});
export const orbitInput = targetInput.extend({
  shot: z.string().regex(/^[a-z][a-z0-9-]{0,31}$/), part: z.string().min(1).max(128).refine(core.validPartKey),
  control: controlInput.shape.id, sheetRevision: digest, limit: z.number().int().min(0).max(180),
  size: z.string().regex(/^\d{2,3}x\d{2,3}$/).refine(size =>
    size.length <= 7 && size.split('x').map(Number).every(n => n >= 64 && n <= 320 && n % 2 === 0)),
});
export const cameraInput = filmPreviewInput.pick({ target: true, frame: true, fingerprint: true }).extend({
  currentOnly: z.boolean().optional(),
});
const audioBusName = z.string().regex(/^[a-z][a-z0-9-]{0,23}$/);
export const waveformInput = targetInput.extend({ bins: z.number().int().min(32).max(512).default(192), bus: audioBusName.optional() });
export const audioMeterInput = targetInput.extend({
  bus: audioBusName.default('master'), fingerprint: digest.optional(),
  startSample: z.number().int().min(0).max(audioRate * 3600).default(0),
  sampleCount: z.number().int().min(1).max(audioRate * 30).default(audioRate * 30),
});
export const listInput = z.strictObject({ limit: z.number().int().min(1).max(64).default(20) });
const renderInput = targetInput.extend({
  ...pictureOptions,
  renderer: z.enum(['software', 'webgl', 'webgpu']).optional(),
  frame: frameIndex.optional(), range: z.tuple([frameIndex, z.number().int().min(1).max(maxVideoFrames)]).optional(),
  shot: z.string().regex(/^[a-z][a-z0-9-]{0,31}$/).optional(),
  exr: z.boolean().optional(), passes: z.boolean().optional(),
  pngOnly: z.boolean().optional(), audioOnly: z.boolean().optional(), stems: z.boolean().optional(),
  loudness: z.number().min(-40).max(-5).multipleOf(0.1).optional(),
});
export const estimateInput = renderInput.extend({ fingerprint: digest.optional() });
const capturePath = pathName.regex(/^takes\/(?:[\w.-]+\/)*[\w.-]+\.take$/);
const replayPath = pathName.regex(/^takes\/(?:[\w.-]+\/)*[\w.-]+\.replay\.json$/);
const verifyFilmInput = z.strictObject({
  kind: z.literal('verify-film'),
  path: pathName.regex(/^build\/.+\.video\.manifest\.json$/).refine(relativePath, 'Use a portable video manifest path in build/.'),
  compare: z.boolean().optional(),
});
export const jobInput = z.discriminatedUnion('kind', [
  verifyFilmInput,
  z.strictObject({ kind: z.literal('build'), target: targetName.optional() }),
  z.strictObject({ kind: z.literal('package'), target: targetName, profile: z.enum(['release', 'debug']).optional() }),
  z.strictObject({ kind: z.literal('bundle') }),
  z.strictObject({ kind: z.literal('deps') }),
  z.strictObject({ kind: z.literal('ingest'), path: pathName.regex(/^(?!-).+\.(?:mp4|wav|png|jpe?g)$/i) }),
  z.strictObject({ kind: z.literal('ingest-font'), path: pathName.regex(/^(?!-).+\.(?:ttf|otf)$/i) }),
  z.strictObject({ kind: z.literal('ingest-subtitles'), path: pathName.regex(/^(?!-).+\.(?:vtt|srt)$/i) }),
  z.strictObject({ kind: z.literal('export-subtitles'), target: targetName }),
  z.strictObject({ kind: z.literal('ingest-sequence'), pattern: pathName.regex(/^(?!-)/).regex(sequencePattern),
    first: z.number().int().min(0).max(999_999_999).optional(), count: z.number().int().min(1).max(maxSequenceFrames),
    rate: z.string().refine(value => Boolean(sequenceRate(value)), 'Use a positive rational rate up to 120 fps.') }),
  z.strictObject({ kind: z.literal('capture'), target: targetName, path: capturePath.optional(), compact: z.boolean().optional(),
    ticks: z.number().int().min(1).max(72_000).optional(), input: pathName.regex(/^(?!-).+\.json$/).refine(relativePath, 'Expected a portable project-relative path.').optional() }),
  z.strictObject({ kind: z.literal('replay'), target: targetName, path: replayPath }),
  batchInput.extend({ kind: z.literal('render-batch') }),
  renderInput.extend({ kind: z.literal('render') }),
]);

// Authoring operations are a strict subset. All requests still pass through
// jobInput and the same worker, renderer and permission checks.
export const authoringJobInput = z.discriminatedUnion('kind', [
  targetInput.extend({ kind: z.literal('build') }),
  renderInput.pick({ target: true, size: true, renderer: true, shot: true, frame: true, range: true })
    .extend({ kind: z.literal('render') }),
  verifyFilmInput,
]);

export function validateJob(request, allowGPU) {
  if (['webgl', 'webgpu'].includes(request.renderer) && !allowGPU) throw new Diagnostic('RG414', (request.renderer === 'webgpu' ? 'WebGPU' : 'WebGL') + ' jobs are disabled for this session.');
  if (request.shot && (request.frame !== undefined || request.range)) throw new Diagnostic('RG405', 'Choose one of a shot, frame or range.');
  if (request.passes && !request.exr) throw new Diagnostic('RG405', 'Object passes require OpenEXR.');
  if (request.exr && (request.pngOnly || request.audioOnly || request.stems || request.loudness !== undefined || ['webgl', 'webgpu'].includes(request.renderer))) {
    throw new Diagnostic('RG405', 'OpenEXR is a software picture delivery. Render the WAV or display copy separately.');
  }
  if (request.frame !== undefined && request.range) throw new Diagnostic('RG405', 'Choose a single frame or a frame range.');
  if (request.range && request.range[0] >= request.range[1]) throw new Diagnostic('RG405', 'The frame range must be non-empty and half-open.');
  if (request.stems && !request.audioOnly && (request.frame !== undefined || request.range !== undefined)) {
    throw new Diagnostic('RG405', 'Stems need a full film or an audio-only delivery.');
  }
  if (request.audioOnly && (request.portrait || request.pngOnly ||
      ['size', 'preset', 'spatial', 'temporal', 'shutter', 'renderer'].some(key => request[key] !== undefined))) {
    throw new Diagnostic('RG405', 'WAV-only delivery does not accept picture sizing, renderer, or PNG options.');
  }
}

export function batchSource({ path, spec }) {
  if ((path === undefined) === (spec === undefined)) {
    throw new Diagnostic('RG436', 'Choose one batch spec path or inline JSON object.');
  }
  if (path !== undefined) return path;
  const bytes = Buffer.from(JSON.stringify(spec));
  if (bytes.length > batchSpecLimit) throw new Diagnostic('RG436', `A batch spec can use up to ${batchSpecLimit} bytes.`);
  return bytes;
}
