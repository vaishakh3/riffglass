import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { z } from 'zod';
import { Diagnostic } from '../diagnostic.mjs';
import { projectService, sourcePath } from '../mcp/project-service.mjs';
import { inspectionWorker } from '../mcp/inspection-worker.mjs';
import { projectJobs } from '../mcp/jobs.mjs';
import { hash, json, version } from '../project.mjs';
import { recipeNames } from '../recipes.mjs';
import { modelSource, previewOrSaveBrief, studioMonitor } from './monitor.mjs';
import { studioDrafts } from './drafts.mjs';
import { audioRate } from '../media-format.mjs';
import { controlApplyInput, controlInput, controlPreviewInput, directionInput, editInput, estimateInput, inspectionInput, jobInput, jobId, listInput, cameraInput, filmPreviewInput, previewInput, sourceInput, targetInput, waveformInput } from '../workspace-input.mjs';

const maxRequestBytes = 2 * 1024 * 1024;
const securityHeaders = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; connect-src 'self'; img-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
};
const files = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/studio.css', ['studio.css', 'text/css; charset=utf-8']],
  ['/studio.mjs', ['studio.mjs', 'text/javascript; charset=utf-8']],
  ['/recipe-dialog.mjs', ['recipe-dialog.mjs', 'text/javascript; charset=utf-8']],
  ['/model-draft.mjs', ['model-draft.mjs', 'text/javascript; charset=utf-8']],
  ['/control-presets.mjs', ['control-presets.mjs', 'text/javascript; charset=utf-8']],
  ['/contact-sheet.mjs', ['contact-sheet.mjs', 'text/javascript; charset=utf-8']],
  ['/preview-audio.mjs', ['preview-audio.mjs', 'text/javascript; charset=utf-8']],
  ['/curves.mjs', ['curves.mjs', 'text/javascript; charset=utf-8']],
  ['/timing.mjs', ['timing.mjs', 'text/javascript; charset=utf-8']],
  ['/fonts/geist.woff2', ['fonts/geist.woff2', 'font/woff2']],
  ['/fonts/geist-mono.woff2', ['fonts/geist-mono.woff2', 'font/woff2']],
]);
const requestHeader = z.strictObject({ action: z.string().min(1).max(40), input: z.unknown() });
const byId = z.strictObject({ id: jobId });
const revision = z.string().regex(/^[a-f0-9]{64}$/);
// Studio reviews one existing editor buffer or the selected saved revision.
const sheetInput = inspectionInput.extend({
  draft: editInput.extend({ mode: z.literal('file'), expectedSha256: revision }).optional(),
}).refine(input => input.draft || input.fingerprint, 'Supply a target fingerprint or a revision-checked draft.');
const reviewedEdit = editInput.extend({
  expectedSha256: revision, target: targetInput.shape.target, previewFingerprint: revision,
});
const briefInput = sourceInput.extend({
  text: z.string().max(8192), expectedSha256: revision,
  repaints: z.array(z.string().min(1).max(8192)).min(1).max(12).optional(),
});
const recipeInput = sourceInput.extend({
  expectedSha256: revision, recipe: z.enum(recipeNames),
  // A flat map of at most eight control values. Check the exact names,
  // types, color syntax and numeric limits in composeModel.
  args: z.custom(args => args && Object.getPrototypeOf(args) === Object.prototype &&
    Object.keys(args).length <= 8 && Object.entries(args).every(([key, value]) =>
      /^[a-z][a-zA-Z0-9]{0,31}$/.test(key) &&
      (Number.isFinite(value) || typeof value === 'boolean' || (typeof value === 'string' && value.length <= 7)))).optional(),
});
const previewFields = { frame: previewInput.shape.frame.max(47) };
const reviewFields = { previewFingerprint: revision, draftSha256: revision };
export const modelPreview = z.union([briefInput.extend(previewFields), recipeInput.extend(previewFields)]);
export const modelApply = z.union([
  briefInput.extend({ ...reviewFields, repaintToken: revision.optional() }),
  recipeInput.extend({ ...reviewFields, recipeToken: revision }),
]);
const audioInput = targetInput.extend({
  fingerprint: revision, start: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER - audioRate * 2),
  count: z.number().int().min(1).max(audioRate * 2),
});

function diagnostic(error) {
  if (typeof error?.code === 'string' && /^RG\d+$/.test(error.code)) {
    return { code: error.code, message: error.message, location: error.location, notes: error.notes ?? [],
      ...(error.code === 'RG446' && error.context?.parameter && { parameter: error.context.parameter }),
      ...(Number.isInteger(error.context?.repaint) && { repaint: error.context.repaint }),
      ...(error.code === 'RG448' && error.context?.start && { span: [Number(error.context.start), Number(error.context.end)] }) };
  }
  return { code: 'RG499', message: 'The local Studio operation failed.', notes: [] };
}

function send(response, status, type, body, headers = {}) {
  response.writeHead(status, { ...securityHeaders, 'Content-Type': type, ...headers });
  response.end(body);
}

function sendJson(response, status, data) {
  send(response, status, 'application/json; charset=utf-8', json(data));
}

async function requestBody(request) {
  const chunks = [];
  let length = 0;
  for await (const bytes of request) {
    length += bytes.length;
    if (length > maxRequestBytes) throw new Diagnostic('RG420', 'Studio request is too large.');
    chunks.push(bytes);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new Diagnostic('RG420', 'Studio expected a JSON request.');
  }
}

function validate(schema, input) {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new Diagnostic('RG420', 'Invalid Studio API input.', undefined,
    parsed.error.issues.slice(0, 5).map(issue => `${issue.path.join('.') || 'request'}: ${issue.message}`));
  return parsed.data;
}

// A new sheet can reach Studio before the previous socket closes and the
// cancelled worker exits. Allow a single brief wait for that slot. Never
// retry a render that started or queue further work behind the waiter.
export function sheetReader(worker, waitMs = 400) {
  let active, waiting = false;
  return async (options, signal) => {
    signal.throwIfAborted();
    if (active && !waiting) {
      waiting = true;
      const timer = new AbortController();
      try {
        await Promise.race([active, delay(waitMs, undefined, { signal: AbortSignal.any([timer.signal, signal]) })]);
      } finally {
        timer.abort();
        waiting = false;
      }
      signal.throwIfAborted();
    }
    if (active) throw new Diagnostic('RG410', 'Another inspection is running. Retry when it completes.');
    const result = worker.inspect(options, signal);
    // A failure belongs to that request alone. A waiter only needs its completion.
    active = result.then(() => {}, () => {});
    try { return await result; }
    finally { active = undefined; }
  };
}

export async function serveStudio(directory, { port = 0, allowWrite = false, allowJobs = false, allowGPU = false, chrome } = {}) {
  const project = projectService(directory);
  const jobs = projectJobs(project.root, { chrome, allowGPU });
  const key = randomBytes(32).toString('base64url');
  const authorization = Buffer.from('Bearer ' + key);
  const workspaceId = hash(project.root);
  const monitor = studioMonitor(project.root);
  const drafts = studioDrafts(project.root);
  const sheets = inspectionWorker(project.root);
  const readSheet = sheetReader(sheets);
  const capabilities = { applySource: allowWrite, runJobs: allowJobs, webglJobs: allowGPU };
  const assets = new Map([...files].map(([path, [name, type]]) => [
    path, { body: readFileSync(new URL(name, import.meta.url)), type },
  ]));
  const requireJobs = () => {
    if (!allowJobs) throw new Diagnostic('RG414', 'Start Studio with --allow-jobs to run jobs.');
  };
  const editing = (method, apply) => options => {
    if (apply && !allowWrite) throw new Diagnostic('RG414', 'Start Studio with --allow-write to save source.');
    const edit = () => method({ ...options, apply });
    return apply ? jobs.write(edit) : edit();
  };
  // No server-side source snapshots. Authorize a history replay only for the
  // two revisions of an actual model replacement in this server session.
  const historyKey = randomBytes(32);
  const modelToken = (path, before, after) => createHmac('sha256', historyKey)
    .update(JSON.stringify([path, ...[before, after].sort()])).digest('hex');
  const readBrief = monitor.read('briefPreview');
  const recipeToken = ({ path, expectedSha256, recipe, args }, sha256, fingerprint) => createHmac('sha256', historyKey)
    .update(JSON.stringify(['recipe', path, expectedSha256, recipe, Object.entries(args ?? {}).sort(), sha256, fingerprint])).digest('hex');
  const repaintToken = ({ path, expectedSha256, text, repaints }, sha256, fingerprint) => createHmac('sha256', historyKey)
    .update(JSON.stringify(['repaint', path, expectedSha256, text, repaints, sha256, fingerprint])).digest('hex');
  // Replacing the entry can make other modules and their controls disappear.
  // Check for drafts from other tabs under the job lease, including on Undo.
  const modelEdit = (input, save) => {
    const original = project.describe();
    if (original.entry !== input.path) throw new Diagnostic('RG447', 'Draft a model in the project entry module.');
    if (drafts.controls().length || drafts.list().some(draft => original.files.some(file => file.path === draft.path))) {
      throw new Diagnostic('RG411', 'Apply or discard pending source and control edits before replacing the entry.');
    }
    return save();
  };
  const actions = new Map([
    ['project', [z.strictObject({}), () => {
      try {
        return { ...project.describe(), workspaceId, capabilities };
      } catch (error) {
        const manifest = JSON.parse(project.readManifest());
        const entry = sourcePath(manifest.entry);
        return { name: manifest.name ?? 'Riffglass project', entry, toolchain: version, workspaceId, capabilities,
          files: [{ path: entry }], targets: [], diagnostic: diagnostic(error) };
      }
    }]],
    ['source', [sourceInput, ({ path }) => project.source(path)]],
    // Drafts are kept under build/ whatever the write permission: they change no source.
    ['draft_list', [z.strictObject({}), () => ({ drafts: drafts.list() })]],
    ['draft_keep', [editInput.extend({ expectedSha256: editInput.shape.expectedSha256.unwrap() }), ({ path, text, expectedSha256 }) => {
      project.source(path);
      return drafts.keep(path, text, expectedSha256);
    }]],
    ['draft_drop', [sourceInput, ({ path }) => drafts.drop(path)]],
    ['control_draft_list', [z.strictObject({}), () => ({ controls: drafts.controls() })]],
    ['control_draft_keep', [controlInput.pick({ target: true, id: true }).extend({ value: controlInput.shape.value.optional(), from: controlInput.shape.value.optional() }),
      ({ target, id, value, from }) => drafts.keepControl(target, id, from === undefined ? undefined : value, from)]],
    ['inspect', [targetInput, monitor.read('inspect', ({ target }) => [target])]],
    ['contact_sheet', [sheetInput, async (options, response) => {
      const controller = new AbortController();
      const cancel = () => controller.abort();
      if (response.destroyed) cancel();
      response.once('close', cancel);
      try {
        const { png, report } = await readSheet(options, controller.signal);
        return { png: png.toString('base64'), report };
      } finally {
        response.off('close', cancel);
      }
    }]],
    ['edit_preview', [editInput, editing(project.edit, false)]],
    ['edit_apply', [editInput, editing(project.edit, true)]],
    ['sheet_apply', [reviewedEdit, editing(({ apply, ...input }) => project.patch({ ...input, mode: 'file' }, apply).details, true)]],
    ['recipes', [z.strictObject({}), monitor.read('recipes')]],
    ['brief_preview', [modelPreview, async (input, response) => {
      const draft = await readBrief(input, response);
      if (input.recipe) draft.recipeToken = recipeToken(input, draft.sha256, draft.fingerprint);
      if (input.repaints) draft.repaintToken = repaintToken(input, draft.sha256, draft.fingerprint);
      return draft;
    }]],
    ['brief_apply', [modelApply,
      editing(({ apply, draftSha256, repaintToken: reviewed, recipeToken: signed, ...input }) => modelEdit(input, () => {
        if (input.recipe && !timingSafeEqual(Buffer.from(signed),
          Buffer.from(recipeToken(input, draftSha256, input.previewFingerprint)))) {
          throw new Diagnostic('RG426', 'Review the current recipe settings before replacing the entry.');
        }
        if (input.repaints ? !reviewed || !timingSafeEqual(Buffer.from(reviewed),
          Buffer.from(repaintToken(input, draftSha256, input.previewFingerprint))) : reviewed) {
          throw new Diagnostic('RG426', 'Review the current color changes before replacing the entry.');
        }
        const draft = modelSource(input);
        if (hash(draft.source) !== draftSha256) {
          throw new Diagnostic('RG426', 'The generated source changed. Preview this draft again.');
        }
        const { details } = previewOrSaveBrief(project, input, draft, apply);
        return { ...details, historyToken: modelToken(input.path, details.previousSha256, details.sha256) };
      }), true)]],
    ['brief_history', [editInput.extend({ expectedSha256: revision, historyToken: revision }),
      editing(({ historyToken, ...input }) => modelEdit(input, () => {
        const token = modelToken(input.path, input.expectedSha256, hash(input.text));
        if (!timingSafeEqual(Buffer.from(token), Buffer.from(historyToken))) {
          throw new Diagnostic('RG411', 'The restored source differs from this model edit.');
        }
        return project.edit(input);
      }), true)]],
    ['control_preview', [controlPreviewInput, monitor.read('controlPreview')]],
    ['direction_preview', [directionInput, monitor.read('controlPreview')]],
    ['control_apply', [controlApplyInput, options => editing(input => {
      if (input.revision !== undefined && (drafts.controls().some(control => control.id === input.id) ||
          drafts.list().some(draft => input.id.startsWith(draft.path + '#')))) {
        throw new Diagnostic('RG411', 'Apply or discard pending edits to this source or control before saving a direction.');
      }
      return project.editControl(input);
    }, true)(options).details]],
    ['preview', [filmPreviewInput,
      monitor.read('frame', ({ target, frame, width, height, fingerprint, quality }) => [target, frame, width, height, fingerprint, quality])]],
    ['camera', [cameraInput,
      monitor.read('camera', ({ target, frame, fingerprint, currentOnly }) => [target, frame, fingerprint, currentOnly])]],
    ['hierarchy', [previewInput.pick({ target: true, frame: true }).extend({ fingerprint: revision.optional() }),
      monitor.read('hierarchy', ({ target, frame, fingerprint }) => [target, frame, fingerprint])]],
    ['motion', [previewInput.pick({ target: true, frame: true }).extend({ node: z.string().min(1).max(64), fingerprint: revision.optional() }),
      monitor.read('motion', ({ target, frame, node, fingerprint }) => [target, frame, node, fingerprint])]],
    ['fixes', [z.strictObject({ draft: editInput.pick({ path: true, text: true }).optional() }), ({ draft }) => project.fixes(draft)]],
    ['scripts', [targetInput, ({ target }) => ({ scripts: project.inputScripts(target) })]],
    ['trace', [targetInput.extend({ input: z.string().min(1).max(1024).optional(), first: z.number().int().min(1).max(10_000_000).optional() }),
      ({ target, input, first }) => project.traceGame(target, input, first, undefined, true)]],
    ['trace_picture', [previewInput.omit({ frame: true }).extend({ input: z.string().min(1).max(1024).optional(), tick: z.number().int().min(0).max(10_000_000) }),
      ({ target, input, tick, width, height }) => project.tracePicture(target, input, tick, width, height)]],
    ['picture', [previewInput.omit({ frame: true }), ({ target, width, height }) => project.targetPicture(target, width, height)]],
    ['render_estimate', [estimateInput, monitor.read('renderEstimate')]],
    ['waveform', [waveformInput.extend({ fingerprint: revision.optional() }),
      monitor.read('waveform', ({ target, bins, fingerprint }) => [target, bins, fingerprint])]],
    ['audio_preview', [audioInput, monitor.read('audioPreview', ({ target, fingerprint, start, count }) => [target, start, count, fingerprint])]],
    ['job_list', [listInput, ({ limit }) => {
      requireJobs();
      return { jobs: jobs.list(limit) };
    }]],
    ['job_start', [jobInput, operation => {
      requireJobs();
      return jobs.start(operation);
    }]],
    ['job_status', [byId, ({ id }) => {
      requireJobs();
      return jobs.status(id);
    }]],
    ['job_cancel', [byId, ({ id }) => {
      requireJobs();
      return jobs.cancel(id);
    }]],
    ['job_resume', [byId, ({ id }) => {
      requireJobs();
      return jobs.resume(id);
    }]],
  ]);
  let host;
  const http = createServer({ headersTimeout: 5000, requestTimeout: 10_000, keepAliveTimeout: 2000 }, async (request, response) => {
    if (request.headers.host !== host) {
      sendJson(response, 403, { ok: false });
      return;
    }
    const asset = assets.get(request.url);
    if (request.method === 'GET' && request.url === '/favicon.ico') {
      send(response, 204, 'image/x-icon', '');
      return;
    }
    if (request.method === 'GET' && asset) {
      send(response, 200, asset.type, asset.body);
      return;
    }
    if (request.method !== 'POST' || request.url !== '/api') {
      sendJson(response, 404, { ok: false });
      return;
    }
    const received = Buffer.from(request.headers.authorization ?? '');
    if (request.headers.origin !== `http://${host}` || received.length !== authorization.length ||
        !timingSafeEqual(received, authorization)) {
      sendJson(response, 403, { ok: false });
      return;
    }
    if (!/^application\/json(?:;|$)/i.test(request.headers['content-type'] ?? '')) {
      sendJson(response, 415, { ok: false });
      return;
    }
    if (Number(request.headers['content-length']) > maxRequestBytes) {
      sendJson(response, 413, { ok: false });
      return;
    }
    try {
      const { action, input } = validate(requestHeader, await requestBody(request));
      const route = actions.get(action);
      if (!route) throw new Diagnostic('RG420', 'Unknown Studio request.');
      const [schema, run] = route;
      const result = await run(validate(schema, input), response);
      if (response.destroyed) return;
      if (action === 'preview' || action === 'picture') {
        send(response, 200, 'image/png', result.bytes, {
          'X-Riffglass-Time': result.meta.time, 'X-Riffglass-SHA256': result.meta.sha256,
          ...(result.meta.quality && { 'X-Riffglass-Quality': result.meta.quality }),
          ...(result.meta.sourceImage !== undefined ? { 'X-Riffglass-Source-Image': result.meta.sourceImage } : {}),
        });
      } else if (action === 'audio_preview') {
        send(response, 200, 'audio/wav', result.bytes, {
          'X-Riffglass-Sample-Start': result.start, 'X-Riffglass-Sample-End': result.end,
        });
      } else sendJson(response, 200, { ok: true, data: result });
    } catch (error) {
      if (!response.destroyed) sendJson(response, 400, { ok: false, diagnostic: diagnostic(error) });
    }
  });
  http.listen(port, '127.0.0.1');
  await once(http, 'listening');
  host = `127.0.0.1:${http.address().port}`;
  return {
    url: `http://${host}/#${key}`,
    close: async () => {
      const pending = jobs.close();
      const closed = once(http, 'close');
      http.close();
      http.closeAllConnections();
      await Promise.all([closed, pending, monitor.close(), sheets.close()]);
    },
  };
}
