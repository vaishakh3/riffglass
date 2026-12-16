import { compactReference, quickGuide } from '../reference.mjs';
import { warnings } from '../lint.mjs';
import { readFileSync, readdirSync } from 'node:fs';
import { extname } from 'node:path';
import { McpServer, ResourceTemplate } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { z } from 'zod';
import { Diagnostic } from '../diagnostic.mjs';
import { core, hash, version } from '../project.mjs';
import { inspectionWorker } from './inspection-worker.mjs';
import { projectService } from './project-service.mjs';
import { authoringInstructions, authoringTools, briefCheck, briefControl, briefJob, briefProject, boundedControls, controlPage, pageBytes } from './authoring.mjs';
import { artifactLimit, projectJobs } from './jobs.mjs';
import { readArtifact } from './history.mjs';
import { initializeProject, templateNames } from '../templates.mjs';
import { saveExtension } from '../save-migration.mjs';
import { preflightBatch } from '../batch.mjs';
import {
  authoringJobInput, audioMeterInput, batchInput, batchSource, controlApplyInput, controlInput, controlPreviewInput, directionInput, editInput, estimateInput, jobId, jobInput, listInput, cameraInput, filmPreviewInput, patchInput, sectionInput, targetInput, targetName,
  inspectionInput, orbitInput, waveformInput,
} from '../workspace-input.mjs';

const position = z.object({ file: z.string(), line: z.number().int(), column: z.number().int(), length: z.number().int() });
const diagnostic = z.object({
  code: z.string(), message: z.string(), location: position.optional(), notes: z.array(z.string()),
  context: z.record(z.string(), z.string()).optional(),
});
const outputSchema = z.object({ ok: z.boolean(), data: z.record(z.string(), z.json()).optional(), diagnostics: z.array(diagnostic) });
const mutable = { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false };
const readOnly = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const mimeTypes = new Map([
  ['.png', 'image/png'], ['.html', 'text/html'], ['.json', 'application/json'], ['.take', 'application/json'],
  ['.glb', 'model/gltf-binary'], ['.mp4', 'video/mp4'], ['.wav', 'audio/wav'],
  ['.rgmedia', 'application/octet-stream'],
  ['.ttf', 'font/ttf'], ['.otf', 'font/otf'],
  ['.vtt', 'text/vtt'], ['.srt', 'application/x-subrip'], ['.rgsub', 'application/json'],
  ['.rgpack', 'application/json'],
]);

function artifacts(job) {
  if (!job.files) return [];
  return job.files.map((file, index) => ({
    ...file, mimeType: mimeTypes.get(extname(file.path)) ?? 'application/octet-stream',
    ...(file.sha256 ? { uri: `riffglass://job/${job.id}/artifact/${index}` } : {}),
  }));
}

function result(data, content = []) {
  const structuredContent = JSON.parse(JSON.stringify({ ok: true, data, diagnostics: [] }));
  return { structuredContent, content: [{ type: 'text', text: JSON.stringify(structuredContent) }, ...content] };
}

function failure(error) {
  const diagnostics = [typeof error?.code === 'string' && /^RG\d+$/.test(error.code)
    ? { code: error.code, message: error.message, location: error.location,
      ...(error instanceof Diagnostic && error.context && { context: error.context }), notes: [...error.notes ?? [],
      ...(error.code === 'RG402' && error.message === 'Missing project input riffglass.json.'
        ? ['This directory has no project yet. Call riffglass_initialize with a template; it needs a server started with --allow-write.'] : [])] }
    : { code: 'RG499', message: 'The local project operation failed.', notes: [] }];
  return { isError: true, structuredContent: { ok: false, diagnostics },
    content: [{ type: 'text', text: JSON.stringify(diagnostics[0]) }] };
}

function register(server, name, description, inputSchema, annotations, handler) {
  server.registerTool(name, { description, inputSchema, outputSchema, annotations }, async (args, context) => {
    try {
      return await handler(args, context.mcpReq);
    } catch (error) {
      return failure(error);
    }
  });
}

// The reference as sections, one per heading, from the documents shipped with the toolchain.
const referenceFiles = ['language', 'scenes', 'collision', 'formats', 'media', 'compositing', 'typography', 'subtitles', 'audio-mix', 'render-quality', 'inspection', 'batch', 'packages'];
let sections;
function referenceSections() {
  if (sections) return sections;
  sections = [];
  for (const name of referenceFiles) {
    let text;
    try {
      text = readFileSync(new URL(`../../docs/${name}.md`, import.meta.url), 'utf8');
    } catch {
      continue;
    }
    let current;
    let fenced = false;
    for (const line of text.split('\n')) {
      if (line.startsWith('```')) fenced = !fenced;
      const heading = fenced ? undefined : /^#{1,3} (.+)$/.exec(line)?.[1];
      if (heading) sections.push(current = { topic: heading, document: `${name}.md`, lines: [] });
      else current?.lines.push(line);
    }
  }
  sections = sections.map(({ lines, ...section }) => ({ ...section, text: lines.join('\n').trim() })).filter(section => section.text);
  return sections;
}

const referencePage = 12_000;
const examplesAt = new URL('../../docs/examples/', import.meta.url);
function exampleNames() {
  try {
    return readdirSync(examplesAt).filter(name => name.endsWith('.rg')).sort();
  } catch {
    return [];
  }
}

function lookUp(query, offset = 0, example) {
  const all = referenceSections();
  if (example) {
    const name = example.endsWith('.rg') ? example : `${example}.rg`;
    if (!exampleNames().includes(name)) throw new Diagnostic('RG404', `Unknown example ${example}.`, undefined, [`Examples: ${exampleNames().join(', ')}.`]);
    return { example: name, text: readFileSync(new URL(name, examplesAt), 'utf8') };
  }
  if (!query) return { topics: all.map(({ topic, document }) => ({ topic, document })), examples: exampleNames() };
  const words = query.toLowerCase().split(/[^a-z0-9_]+/).filter(Boolean);
  const count = (text, word) => text.toLowerCase().split(word).length - 1;
  // A topic that names the word outranks one that only mentions it.
  const scored = all.map(section => ({ section, score: words.reduce((sum, word) => sum + 50 * count(section.topic, word) + count(section.text, word), 0) }))
    .filter(entry => entry.score > 0).sort((a, b) => b.score - a.score);
  const found = [];
  let length = 0;
  for (const { section } of scored.slice(offset)) {
    if (found.length && length + section.text.length > referencePage) break;
    found.push({ ...section, text: section.text.slice(0, referencePage * 2) });
    length += section.text.length;
  }
  const next = offset + found.length;
  return { query, matches: scored.length, sections: found, ...(next < scored.length && { nextOffset: next }) };
}

function sheetSchemas() {
  const request = z.strictObject({
    sheetRevision: controlInput.shape.expectedSha256,
    preserveTargets: z.array(targetName).max(32).refine(names => new Set(names).size === names.length,
      'Give each export to preserve once.').optional(),
  });
  const key = z.string().min(1).max(128).refine(core.validPartKey);
  const field = z.enum(['width', 'height', 'depth', 'radius', 'diameter', 'x', 'y', 'z']);
  const length = z.string().min(1).max(64);
  const part = z.union([
    z.tuple([key, field, length]),
    z.tuple([key, field, z.literal('by'), length]),
    z.tuple([key, z.literal('color'), z.string().regex(/^#[0-9a-fA-F]{6}$/)]),
  ]).nullable();
  const attachment = request.extend({ keepPartSizes: z.literal(true).optional() });
  const placement = attachment.extend({ child: key, support: key,
    side: z.enum(['left', 'right', 'below', 'above', 'back', 'front']) });
  const direction = directionInput.extend({ request: z.union([
    directionInput.shape.request,
    request.extend({ selection: z.tuple([controlInput.shape.id, controlInput.shape.value]).nullable() }),
    request.extend({ part }), placement, attachment.extend({ move: z.string().min(1).max(512) }),
  ]) });

  // MCP needs one top-level object. Recheck each strict alternative to
  // reject mixed controls, unreviewed edits or missing fingerprints.
  const digest = controlInput.shape.expectedSha256;
  const move = targetInput.extend({ placement, expectedSha256: digest, revision: digest,
    fingerprint: digest, previewFingerprint: digest });
  const save = controlInput.partial({ id: true, value: true }).extend({
    revision: digest.optional(), previewFingerprint: digest.optional(), placement: placement.optional(),
  }).refine(args => (args.placement === undefined ? controlApplyInput : move).safeParse(args).success,
    'Pass the complete apply object from the preview.');
  return { direction, save };
}

export function createAgent(directory, { allowWrite = false, allowJobs = false, allowGPU = false, chrome, authoring = false,
  controlSheet = false, orbitPreview = false } = {}) {
  controlSheet ||= orbitPreview;
  const project = projectService(directory);
  const sheets = inspectionWorker(project.root);
  const jobs = projectJobs(project.root, { chrome, allowGPU });
  const capabilities = { applySource: allowWrite, runJobs: allowJobs, webglJobs: allowGPU };
  const reference = new URL('../../docs/language.md', import.meta.url);
  function tool(server, name, description, ...rest) {
    if (authoring && !authoringTools.has(name)) return;
    if (authoring) description = authoringTools.get(name);
    if (controlSheet && name === 'riffglass_check') description += ' Use target with sheet true for controls, "parts" for dimensions and colors or "placements" for attachments.';
    if (controlSheet && name === 'riffglass_control_preview') description += ' Send sheetRevision with selection [id,value] or part [key,field,"5cm"], [key,field,"by","+1mm"], [key,"color","#rrggbb"]. Use null to decline. For a placement send sheetRevision with child, support and side or one English move. Use keepPartSizes:true only to let the overall size change. Check fit and audit.moved.';
    register(server, name, description, ...rest);
  }
  // Printing the expanded UUID grammar on every model request is expensive.
  // A host sees a fixed-length handle and the server still checks the UUID.
  const handle = authoring ? z.string().length(36).refine(id => jobId.safeParse(id).success, 'Use the job UUID.') : jobId;
  const detail = authoring ? { detail: z.boolean().optional() } : {};
  const search = authoring ? { controls: z.string().max(512).optional(), offset: sectionInput.shape.offset,
    limit: z.number().int().min(1).max(32).optional(), fingerprint: controlInput.shape.fingerprint } : {};
  const describe = full => authoring && !full ? briefProject(project.describe()) : project.describe();
  const jobData = job => authoring ? briefJob(job) : job;
  const controlData = details => authoring ? briefControl(details) : details;
  // MCP tools need a single object schema. Only the read-only tool accepts
  // a request, and it cannot override the ID, value or SHA of a typed edit.
  const sheetInput = controlSheet ? { sheet: z.literal([true, 'parts', 'placements']).optional() } : {};
  const { direction, save } = controlSheet ? sheetSchemas() : { direction: directionInput, save: controlApplyInput };
  const controlPreview = controlPreviewInput.partial({ id: true, value: true, expectedSha256: true })
    .extend({ request: direction.shape.request.optional() })
    .refine(args => (args.request === undefined ? controlPreviewInput : direction).safeParse(args).success,
      'Give target and either request or id, value and expectedSha256.');
  function factory() {
    const server = new McpServer({ name: 'riffglass', version }, {
      instructions: authoring ? authoringInstructions : 'Start with riffglass_reference({compact:true}) for a complete program. Add query for short signatures or omit compact for manual sections. '
        + 'Use riffglass_project or riffglass_source_read to inspect the configured project. '
        + 'Use riffglass_check and riffglass_edit_preview for preflight. Only registered write and job tools are enabled. '
        + 'Frame previews sample absolute time and return a PNG without writing an artifact.',
      logger: { warn: message => console.error(message) },
    });

    server.registerResource('author-guide', 'riffglass://language/start', {
      description: 'One editable model and film with syntax, units and export rules.', mimeType: 'text/markdown',
    }, async uri => ({ contents: [{ uri: uri.href, mimeType: 'text/markdown', text: quickGuide() }] }));
    server.registerResource('language-reference', 'riffglass://language/reference', {
      description: 'Language syntax, standard functions, and delivery contracts.', mimeType: 'text/markdown',
    }, async uri => ({ contents: [{ uri: uri.href, mimeType: 'text/markdown', text: readFileSync(reference, 'utf8') }] }));
    server.registerResource('project-manifest', 'riffglass://project/manifest', {
      description: 'The manifest of the explicitly selected project.', mimeType: 'application/json',
    }, async uri => ({ contents: [{ uri: uri.href, mimeType: 'application/json', text: project.readManifest() }] }));
    server.registerResource('project-source', new ResourceTemplate('riffglass://project/source/{path}', { list: undefined }), {
      description: 'Read a .rg source file inside the selected project. Encode slashes in the URI component.',
      mimeType: 'text/plain',
    }, async (uri, { path }) => ({ contents: [{ uri: uri.href, mimeType: 'text/plain', text: project.source(path).text }] }));

    tool(server, 'riffglass_project', 'List project targets, sources and enabled agent capabilities.', z.strictObject(detail), readOnly,
      args => result({ ...describe(args.detail), capabilities }));
    tool(server, 'riffglass_reference', 'Set compact for a scene, signatures, brief, layoutModel, plan or recipes. Otherwise search manuals. Use example for bundled .rg code.',
      z.strictObject({ compact: z.boolean().optional(), query: z.string().min(1).max(200).optional(), example: z.string().regex(/^[a-z0-9-]{1,40}(\.rg)?$/).optional(), offset: z.number().int().min(0).max(1000).optional() }), readOnly,
      args => result((args.compact ?? authoring) && !args.example ? compactReference(args.query, args.offset) : lookUp(args.query, args.offset, args.example)));
    tool(server, 'riffglass_source_read', 'Read a source with SHA-256. Choose the whole file, one declaration, outline with offset or 1-based fromLine and lines.', sectionInput, readOnly,
      args => result(project.readSection(args)));
    tool(server, 'riffglass_check', 'Check project source or preflight one target. With no target, also lists locals, constants and functions that are never used and use lines that bring in nothing used. Video inspection includes nested overlays and mask definitions.',
      z.strictObject({ target: targetName.optional(), ...detail, ...search, ...sheetInput }), readOnly,
      ({ target, detail, sheet, ...page }) => {
        if (sheet) {
          if (!target || detail !== undefined || Object.keys(page).length) throw new Diagnostic('RG429', 'Use only target and sheet (true, "parts" or "placements").');
          const controls = boundedControls(project.sheet(target, pageBytes, sheet));
          if (sheet === true && controls.rows.some(([id]) => !controlInput.shape.id.safeParse(id).success)) {
            throw new Diagnostic('RG429', 'A control ID exceeds 512 characters. Use the SDK to read this sheet.');
          }
          return result(controls);
        }
        if (authoring && Object.keys(page).length) {
          if (!target || detail) throw new Diagnostic('RG429', 'Search controls with a target and without detail.');
          return result(controlPage(project.inspect(target), page));
        }
        if (target) {
          const check = project.inspect(target);
          return result(authoring && !detail ? briefCheck(check) : check);
        }
        const unused = warnings(project.root);
        if (authoring && !detail) return result({ ...describe(), warnings: unused.slice(0, 8), warningCount: unused.length });
        return result({ ...describe(true), ...(unused.length ? { warnings: unused } : {}) });
      });
    tool(server, 'riffglass_subtitles', 'Read a page of exact, timeline-relative subtitle cues for a checked video target.',
      targetInput.extend({ offset: z.number().int().min(0).max(4096).default(0), limit: z.number().int().min(1).max(128).default(64) }),
      readOnly, ({ target, offset, limit }) => result(project.subtitles(target, offset, limit)));
    tool(server, 'riffglass_batch_preflight', 'Check a film variant spec and return timing, captions, mask kinds, and per-variant diagnostics without writing files.',
      batchInput, readOnly, args => result(preflightBatch(project.root, batchSource(args), args)));
    const patch = (args, apply) => {
      const { details, bytes } = project.patch(args, apply);
      return result(details, bytes ? [{ type: 'image', mimeType: 'image/png', data: bytes.toString('base64') }] : []);
    };
    tool(server, 'riffglass_patch_preview', 'Try append, unique replace (+also), file or plan JSON. Only the entry accepts layout JSON or brief. target and frame for PNG.',
      patchInput, readOnly, args => patch(args, false));
    tool(server, 'riffglass_edit_preview', 'Compile a proposed full-file replacement in memory. Pass the SHA-256 you read, or null to create a file.',
      editInput, readOnly, args => result(project.edit({ ...args, apply: false })));
    tool(server, 'riffglass_fixes', 'List checked edits for the project’s current error: a misspelled name or member, a match missing arms, a call missing a plain argument, or a bare number that needs a unit. For a project that compiles, lists unused names with an edit that removes each. Pass a draft to check unsaved text. Nothing is written.',
      z.strictObject({ draft: editInput.pick({ path: true, text: true }).optional() }), readOnly, args => result(project.fixes(args.draft)));
    tool(server, 'riffglass_trace', 'Play a game through a project JSON input script and return, for up to 256 ticks, the keys held, each state field that changed with its value before and after, the events emitted and the step time. A step that fails ends the trace with its error and the state it was given. A rally game may leave out the script and is then driven straight at full throttle. Nothing is written.',
      targetInput.extend({ input: z.string().min(1).max(1024).optional(), first: z.number().int().min(1).max(10_000_000).optional(), last: z.number().int().min(1).max(10_000_000).optional() }),
      readOnly, ({ target, input, first, last }) => result(project.traceGame(target, input, first, last)));
    tool(server, 'riffglass_control_preview', 'Review one control. Supply request (one explicit change in English) or id, value and expectedSha256. Optional frame PNG. Check status and affectedTargets before passing apply to control_apply.',
      controlPreview, readOnly, args => {
        const moving = args.request?.child !== undefined || args.request?.move !== undefined;
        const { details, bytes } = moving ? project.editPlacement(args) :
          args.request === undefined ? project.editControl(args) : project.previewDirection(args);
        if (args.request?.part && details.apply && !controlInput.shape.id.safeParse(details.apply.id).success) {
          throw new Diagnostic('RG429', 'The selected control ID exceeds 512 characters. Use the SDK for this edit.');
        }
        const data = moving ? details : controlData(details);
        return result(typeof args.request === 'object' ? boundedControls(data) : data, bytes ? [{ type: 'image', mimeType: 'image/png', data: bytes.toString('base64') }] : []);
      });
    // A separate opt-in in both catalogs. The ordinary inspection worker
    // owns the same concurrency, cancellation, time and memory limits.
    if (orbitPreview) register(server, 'riffglass_orbit_preview',
      'Try bounded start angles for a blocked orbit detail. Use check with sheet true and exact start control. Give an integer limit in degrees and even size 64–320 per axis. Review frame-start counts, saved then draft PNGs and apply with control_apply if approved.',
      orbitInput, readOnly, async (args, request) => {
        const { report, images } = await sheets.orbit(args, request.signal);
        return result(boundedControls(report), images.map(bytes =>
          ({ type: 'image', mimeType: 'image/png', data: bytes.toString('base64') })));
      });
    tool(server, 'riffglass_inspect', 'PNG contact sheet. For mesh views, contacts true or [partA, partB] measures surface gaps and crossings in metres. For video (auto-select by default) give a subject ID for poses, occlusion and margin. Add part to check visibility and blockers of an exact key on a mesh or film subject. Optional draft previews an unsaved patch. Tile size 64–320 even pixels.',
      inspectionInput, readOnly, async (args, request) => {
        const { png, report } = await sheets.inspect(args, request.signal);
        return result(report, [{ type: 'image', mimeType: 'image/png', data: png.toString('base64') }]);
      });
    tool(server, 'riffglass_preview_frame', 'Sample a zero-based video frame as a software PNG with timings and masks. Choose layout for a pinhole view, draft for reduced sampling or authored (default).',
      filmPreviewInput, readOnly,
      ({ target, frame, width, height, fingerprint, quality }) => {
        const preview = project.frame(target, frame, width, height, fingerprint, quality);
        return result(preview.meta, [{ type: 'image', mimeType: 'image/png', data: preview.bytes.toString('base64') }]);
      });
    tool(server, 'riffglass_camera', 'Read the active 3D camera after tracking and retiming. Includes up to 120 film samples and view and focus keys. Use currentOnly for just the selected frame.',
      cameraInput, readOnly, ({ target, frame, fingerprint, currentOnly }) => result(project.camera(target, frame, fingerprint, currentOnly)));
    tool(server, 'riffglass_audio_peaks', 'Read left and right peak levels from the first 30 seconds of a video mix or one audio bus.',
      waveformInput, readOnly, ({ target, bins, bus }) => result(project.waveform(target, bins, undefined, bus)));
    tool(server, 'riffglass_audio_meter', 'Read sample peaks and clipping counts for up to 30 seconds of a master mix or named bus.',
      audioMeterInput, readOnly, args => result(project.audioMeter(args)));
    tool(server, 'riffglass_render_estimate', 'Resolve a delivery’s settings, sample schedule for a selected frame, and work before rendering.',
      estimateInput, readOnly, args => result(project.renderEstimate(args)));
    tool(server, 'riffglass_save_migration_preview', 'Validate a project-relative portable save against a game and preview its upgrade without writes.',
      targetInput.extend({ path: z.string().max(499).regex(saveExtension) }), readOnly,
      ({ target, path }) => result(project.previewSave(target, path)));

    if (allowWrite) {
      tool(server, 'riffglass_initialize', 'Scaffold a project in the selected directory without overwriting any existing project files.',
        z.strictObject({ template: z.enum(templateNames).default('rover-rally') }), mutable, ({ template }) => jobs.write(() => {
          const initialized = initializeProject(project.root, template);
          return result({ template: initialized.template, entry: 'main.rg', ...(authoring && { sha256: project.source('main.rg').sha256 }) });
        }));
      tool(server, 'riffglass_patch_apply', 'Apply on exact revision. Pin target and previewFingerprint from inspect or patch_preview. Both required for brief or layout (Model or Film).',
        patchInput.extend({ previewFingerprint: z.string().regex(/^[0-9a-f]{64}$/).optional() }), mutable, args => jobs.write(() => patch(args, true)));
      tool(server, 'riffglass_edit_apply', 'Apply one checked source-file replacement if its SHA-256 revision still matches.',
        editInput, mutable, args => jobs.write(() => result(project.edit({ ...args, apply: true }))));
      tool(server, 'riffglass_control_apply', 'Save a typed control value on the inspected revision. For a direction pass the complete apply object returned by control_preview.',
        save, mutable, args => jobs.write(() => result(args.placement
          ? project.editPlacement(args, true).details
          : controlData(project.editControl({ ...args, apply: true }).details))));
    }

    if (allowJobs) {
      server.registerResource('job-artifact', new ResourceTemplate('riffglass://job/{id}/artifact/{index}', { list: undefined }), {
        description: 'A completed job artifact up to 4 MiB. Read the project-relative path locally for larger artifacts.',
      }, async (uri, { id, index }) => {
        const file = /^\d{1,5}$/.test(index) ? artifacts(jobs.status(id))[Number(index)] : undefined;
        if (!file?.uri) throw new Diagnostic('RG412', 'This job artifact is unavailable.');
        const bytes = readArtifact(project.root, file.path, artifactLimit);
        if (hash(bytes) !== file.sha256) throw new Diagnostic('RG412', 'This job artifact has been replaced.');
        const content = /^(text\/|application\/(?:json|x-subrip)$)/.test(file.mimeType)
          ? { text: bytes.toString('utf8') } : { blob: bytes.toString('base64') };
        return { contents: [{ uri: uri.href, mimeType: file.mimeType, ...content }] };
      });
      const withArtifacts = ({ files: snapshot, ...job }, full) => {
        const files = artifacts({ ...job, files: snapshot });
        const data = authoring && !full ? briefJob(job) : { ...job, artifacts: files };
        return result(data, files.filter(file => file.uri).slice(0, 24).map(file => ({
          type: 'resource_link', uri: file.uri, name: file.path, mimeType: file.mimeType,
        })));
      };
      tool(server, 'riffglass_job_start', 'Queue a build, package operation, media, font or subtitle import, subtitle export, capture, replay, render, batch or verify-film job. Returns a handle for polling.',
        z.strictObject({ operation: authoring ? authoringJobInput : jobInput }), mutable, ({ operation }) => result(jobData(jobs.start(operation))));
      tool(server, 'riffglass_job_status', 'Read the current status or saved outcome of a project job.',
        z.strictObject({ id: handle }), readOnly, ({ id }) => withArtifacts(jobs.status(id)));
      tool(server, 'riffglass_job_list', 'List queued, running, interrupted, and recent completed jobs from this project.',
        listInput, readOnly,
        ({ limit }) => result({ jobs: jobs.list(limit) }));
      tool(server, 'riffglass_job_wait', 'Wait up to ten seconds for a job result. Cancelling this request stops waiting.',
        z.strictObject({ id: handle, waitMs: z.number().int().min(0).max(10_000).default(4000), ...detail }), readOnly,
        async ({ id, waitMs, detail }, request) => {
          const progressToken = request._meta?.progressToken;
          if (progressToken !== undefined) {
            await request.notify({ method: 'notifications/progress', params: { progressToken, progress: 0, total: 1, message: 'Waiting for the toolchain job.' } });
          }
          const job = await jobs.wait(id, waitMs, request.signal);
          if (progressToken !== undefined && !request.signal.aborted) {
            await request.notify({ method: 'notifications/progress', params: { progressToken, progress: 1, total: 1, message: `Job status: ${job.status}.` } });
          }
          return withArtifacts(job, detail);
        });
      tool(server, 'riffglass_job_cancel', 'Cancel a queued or running toolchain job by handle.',
        z.strictObject({ id: handle }), { ...mutable, idempotentHint: true }, ({ id }) => result(jobData(jobs.cancel(id))));
      tool(server, 'riffglass_job_resume', 'Start a new attempt from a saved interrupted, failed or cancelled job. Returns a new handle linked by retryOf.',
        z.strictObject({ id: handle }), mutable, ({ id }) => result(jobs.resume(id)));
    }

    server.registerPrompt('riffglass_edit_workflow', {
      description: 'Guide an agent through a checked edit and preview of an authored delivery target.',
      argsSchema: targetInput,
    }, ({ target }) => ({
      messages: [{
        role: 'user',
        content: { type: 'text', text: `Preflight Riffglass target ${target}. Read the relevant .rg sources and their SHA-256 revisions. Use ${authoring ? 'riffglass_patch_preview' : 'riffglass_edit_preview'} before applying a replacement. If enabled, run the relevant job and report its artifact paths. For video, sample the key frames.` },
      }],
    }));
    return server;
  }
  return { factory, close: () => Promise.all([jobs.close(), sheets.close()]) };
}

export function serveAgent(directory, options) {
  const agent = createAgent(directory, options);
  const handle = serveStdio(agent.factory, { onerror: error => console.error(`Riffglass MCP: ${error.message}`), maxSubscriptions: 16 });

  const close = () => {
    agent.close();
    void handle.close();
  };
  process.stdin.once('end', close);
  process.once('SIGTERM', close);
  process.once('SIGINT', close);
  return handle;
}
