// One read-only worker owns the last inspected film. Keep source edits,
// local job control and cancellation responsive while a frame is tracing.
import { Worker, parentPort, workerData } from 'node:worker_threads';
import { Diagnostic } from '../diagnostic.mjs';
import { projectService } from '../mcp/project-service.mjs';
import { draftModel } from '../brief.mjs';
import { composeModel } from '../model-plan.mjs';
import { repaintModel } from '../repaint.mjs';
import { parseJson } from '../project.mjs';
import { recipe, recipeNames } from '../recipes.mjs';

// Always reconstruct the draft from its original description. A color
// change is addressed by group, even when two groups share a text span.
export function briefSource(text, repaints = []) {
  const { inventory, plan: base, height } = draftModel(text);
  const changes = [];
  let plan = base, bytes = 0;
  for (const [index, request] of repaints.entries()) {
    try {
      bytes += Buffer.byteLength(request);
      if (bytes > 8192) throw new Diagnostic('RG448', 'Keep all color requests within 8,192 UTF-8 bytes.');
      const { plan: next, ...change } = repaintModel(plan, request);
      changes.push(change);
      plan = next;
    } catch (error) {
      if (error instanceof Diagnostic) error.context = { ...error.context, repaint: index };
      throw error;
    }
  }
  return { source: composeModel(plan), inventory, plan, changes, height: plan.height, defaultHeight: !height };
}

// Recipe IDs select bundled declarations only. Materialize their current
// defaults so the downloaded plan and all exposed controls agree.
export function modelSource({ text, repaints, recipe: name, args }) {
  if (name === undefined) return briefSource(text, repaints);
  if (!recipeNames.includes(name)) throw new Diagnostic('RG446', 'Select a bundled recipe.');
  // An optional swatch seeds the picker. Omitting it keeps the recipe's original finish.
  const defaults = recipe(name).params.filter(param => param.preset === undefined).map(({ name, value }) => [name, value]);
  const settings = Object.fromEntries([...defaults, ...Object.entries(args ?? {})]);
  const plan = { parts: [{ id: 'prop', recipe: name, args: settings, at: [0, 0, 0] }] };
  return { source: composeModel(plan), plan, recipe: name };
}

export function previewOrSaveBrief(project, { text, repaints, recipe: name, args, ...options }, draft, apply = false) {
  if (!repaints && !name) return project.patch({ ...options, text, mode: 'brief', target: 'Film' }, apply);
  // The generic plan API also supports imported modules. Studio only
  // replaces the entry, so enforce the same constraint for this overlay.
  if (parseJson(project.readManifest(), 'riffglass.json').entry !== options.path) {
    throw new Diagnostic('RG447', 'Draft a model in the project entry module.');
  }
  return project.patch({ ...options, text: JSON.stringify(draft.plan), mode: 'plan', target: 'Film' }, apply);
}

if (workerData?.kind === 'riffglass.monitor') {
  const project = projectService(workerData.root);
  const reads = new Map([
    ['inspect', project.inspect], ['frame', project.frame], ['hierarchy', project.hierarchy],
    ['motion', project.motion], ['camera', project.camera], ['renderEstimate', project.renderEstimate],
    ['waveform', project.waveform], ['audioPreview', project.audioPreview],
    ['recipes', () => recipeNames.map(name => ({ name, params: recipe(name).params }))],
    ['briefPreview', options => {
      const draft = modelSource(options);
      const { details, bytes } = previewOrSaveBrief(project, options, draft);
      if (project.source(options.path).sha256 !== options.expectedSha256) {
        throw new Diagnostic('RG411', 'The entry changed while drawing this draft. Reload the project.');
      }
      return { ...details, ...draft, png: bytes.toString('base64') };
    }],
    ['controlPreview', options => {
      const { details, bytes } = options.request === undefined ?
        project.editControl({ ...options, apply: false }) : project.previewDirection(options);
      return { ...details, ...(bytes ? { png: bytes.toString('base64') } : {}) };
    }],
  ]);
  parentPort.on('message', request => {
    if (!request) return parentPort.close();
    const { method, args } = request;
    try {
      if (Atomics.load(workerData.shared, 2)) return parentPort.postMessage({});
      parentPort.postMessage({ value: reads.get(method)(...args) });
    } catch (error) {
      parentPort.postMessage({ problem: error instanceof Diagnostic ? error.toJSON() :
        { code: 'RG499', message: 'Studio could not prepare this preview.' } });
    }
  });
}

export function studioMonitor(root) {
  let worker, shared, active, closed = false;
  const queue = [];
  const stopping = new Set();
  const failure = () => new Diagnostic('RG499', 'The Studio preview stopped.');

  function retire(current) {
    if (current !== worker) return;
    worker = undefined;
    // Forced termination during module startup can crash Node itself.
    // Interrupt long traces between tiles and let the port close in order.
    Atomics.store(shared, 2, 1);
    current.postMessage(null);
    finish(undefined, failure());
  }

  function finish(value, problem) {
    const request = active;
    active = undefined;
    if (request) {
      request.response.off('close', request.cancel);
      if (problem) request.reject(problem);
      else request.resolve(value);
    }
    next();
  }

  function next() {
    if (closed || active || !queue.length) return;
    active = queue.shift();
    if (active.response.destroyed) return finish(undefined, failure());
    try {
      if (!worker) {
        shared = new Int32Array(new SharedArrayBuffer(12));
        const current = new Worker(new URL(import.meta.url), { workerData: { kind: 'riffglass.monitor', root, shared }, execArgv: [] });
        worker = current;
        const stopped = new Promise(resolve => current.once('exit', resolve)).finally(() => stopping.delete(stopped));
        stopping.add(stopped);
        current.on('message', ({ value, problem }) => {
          if (current === worker) finish(value, Atomics.load(shared, 2) ? failure() : problem);
        });
        current.on('error', () => retire(current));
        current.on('exit', () => retire(current));
      }
      Atomics.store(shared, 2, 0);
      worker.postMessage({ method: active.method, args: active.args });
    } catch {
      finish(undefined, failure());
    }
  }

  function read(method, toArgs = input => [input]) {
    return (input, response) => new Promise((resolve, reject) => {
      if (closed || response.destroyed) return reject(failure());
      if (queue.length >= 64) return reject(new Diagnostic('RG420', 'The preview queue is full. Try again after the next frame.'));
      const request = { method, args: toArgs(input), resolve, reject, response, cancel() {
        if (request === active) {
          // Layout doesn't trace. Finishing one quick raster frame retains
          // expensive texture bakes across a continuous drag of the playhead.
          if ((method === 'frame' && input.quality !== 'layout') || method === 'controlPreview') Atomics.store(shared, 2, 1);
        } else {
          const index = queue.indexOf(request);
          if (index >= 0) queue.splice(index, 1);
          reject(failure());
        }
      } };
      response.once('close', request.cancel);
      // Filmstrips can queue sixteen pictures. Put an interactive request
      // before outstanding thumbnail work while keeping each group FIFO.
      request.thumbnail = method === 'frame' && input.width <= 144 && input.quality === 'layout';
      const behind = request.thumbnail ? -1 : queue.findIndex(entry => entry.thumbnail);
      if (behind < 0) queue.push(request);
      else queue.splice(behind, 0, request);
      next();
    });
  }

  async function close() {
    closed = true;
    for (const request of queue.splice(0)) {
      request.response.off('close', request.cancel);
      request.reject(failure());
    }
    if (worker) retire(worker);
    await Promise.all(stopping);
  }
  return { read, close };
}
