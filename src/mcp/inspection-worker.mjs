// A large contact sheet must not block MCP transport, status or cancellation.
// One worker per request keeps revisions and renderer state isolated. Only
// validated project options and a path supplied by the host cross this boundary.
import { Worker, parentPort, workerData } from 'node:worker_threads';
import { Diagnostic } from '../diagnostic.mjs';

const kind = 'riffglass.inspection';
const budget = reason => new Diagnostic('RG410', reason, undefined, [
  'Use one view or one explicit frame, or inspect a smaller asset.',
]);

if (workerData?.kind === kind) {
  const { root, request } = workerData;
  try {
    if (workerData.orbit) {
      const { inspectOrbit } = await import('../orbit-report.mjs');
      parentPort.postMessage(inspectOrbit(root, request));
    } else {
      const { projectService } = await import('./project-service.mjs');
      parentPort.postMessage(projectService(root).inspection(request));
    }
  } catch (error) {
    if (!(error instanceof Diagnostic)) throw error;
    parentPort.postMessage({ diagnostic: error.toJSON() });
  }
}

export function inspectionWorker(root, { timeoutMs = 45_000 } = {}) {
  let active, closed = false;
  async function run(request, signal, orbit) {
    if (closed || signal?.aborted) throw budget('Inspection cancelled.');
    if (active) throw new Diagnostic('RG410', 'Another inspection is running. Retry when it completes.');
    const worker = new Worker(new URL(import.meta.url), {
      workerData: { kind, root, request, orbit }, execArgv: [],
      resourceLimits: { maxOldGenerationSizeMb: 512 },
    });
    let timer, abort, done;
    const finished = new Promise(resolve => { done = resolve; });
    try {
      return await new Promise((resolve, reject) => {
        abort = () => reject(budget('Inspection cancelled.'));
        active = { abort, finished };
        signal?.addEventListener('abort', abort, { once: true });
        timer = setTimeout(() => reject(budget('Inspection exceeded its time limit.')), timeoutMs);
        worker.once('error', error => reject(error.code === 'ERR_WORKER_OUT_OF_MEMORY'
          ? budget('Inspection exceeded its worker heap limit.') : error));
        worker.once('exit', () => reject(budget('Inspection ended before producing a picture.')));
        worker.once('message', ({ png, images, report, diagnostic }) => {
          if (diagnostic) {
            const { code, message, location, notes, context } = diagnostic;
            reject(new Diagnostic(code, message, location, notes, context));
          } else if (orbit) resolve({ report, images: images.map(image => Buffer.from(image)) });
          else resolve({ report, png: Buffer.from(png) });
        });
      });
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      try { await worker.terminate(); }
      finally {
        active = undefined;
        done();
      }
    }
  }

  function close() {
    closed = true;
    active?.abort();
    return active?.finished;
  }
  return {
    inspect: (request, signal) => run(request, signal, false),
    orbit: (request, signal) => run(request, signal, true),
    close,
  };
}
