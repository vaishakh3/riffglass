// One worker of a film render: draws the frames it takes from a shared list and sends each encoded frame.
import { workerData } from 'node:worker_threads';

const { root, target, options, identity, missing, shared, port } = workerData;
const send = (message, transfer) => {
  port.postMessage(message, transfer);
  Atomics.add(shared, 0, 1);
  Atomics.notify(shared, 0);
};
try {
  const [{ loadProject }, { prepareRender, renderIdentity, softwareFrame }, { frameExposure }] =
    await Promise.all([import('./project.mjs'), import('./jobs.mjs'), import('./render-quality.mjs')]);
  const project = loadProject(root);
  const prepared = prepareRender(project, project.target(target), options);
  if (renderIdentity(prepared) === identity) {
    const exposure = frameExposure(prepared.timeline, prepared.fps, prepared.details.quality);
    while (!Atomics.load(shared, 2)) {
      const position = Atomics.add(shared, 1, 1);
      if (position >= missing.length) break;
      const encoded = softwareFrame(prepared, exposure, missing[position]);
      const bytes = encoded.byteLength === encoded.buffer.byteLength ? encoded : new Uint8Array(encoded);
      send({ index: missing[position], bytes }, [bytes.buffer]);
    }
  }
} catch {
  // The caller draws what is left itself and reports what goes wrong there.
} finally {
  send({ stopped: true });
  port.close();
}
