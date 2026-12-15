import { fileURLToPath } from 'node:url';
import { Diagnostic } from '../diagnostic.mjs';
import { hash, loadProject, readProjectFile } from '../project.mjs';
import { maxGameScriptBytes } from '../game-input.mjs';
import { batchSource } from '../workspace-input.mjs';
import { jobHistory } from './history.mjs';
import { watchSession } from './job-watch.mjs';

async function planFingerprint(root, operation) {
  if (operation.kind === 'verify-film') return hash(readProjectFile(root, operation.path, 1024 * 1024));
  if (operation.kind === 'render-batch') {
    const { preflightBatch } = await import('../batch.mjs');
    const report = preflightBatch(root, batchSource(operation), operation);
    return hash(JSON.stringify([report.specSha256, report.renderer,
      report.variants.map(({ id, fingerprint, status }) => [id, fingerprint, status])]));
  }
  if (!['render', 'build', 'capture', 'package', 'export-subtitles', 'replay'].includes(operation.kind)) return;
  const project = loadProject(root);
  const targets = operation.target ? [project.target(operation.target)] :
    [...project.program.exports.values()].filter(item => item.type === 'Game' || item.type === 'Mesh');
  const plans = targets.map(item => project.plan(item).fingerprint);
  const source = operation.kind === 'replay' ? operation.path : operation.kind === 'capture' ? operation.input : undefined;
  if (source) plans.push(hash(readProjectFile(root, source, operation.kind === 'capture' ? maxGameScriptBytes : 16 * 1024 * 1024)));
  return hash(JSON.stringify(plans));
}

// Release only after the coordinator has recorded our PID and holds the project lease.
if (process.connected) {
  const leave = () => {
    if (process.platform === 'win32') process.exit(1);
    process.kill(-process.pid, 'SIGTERM');
  };
  process.once('disconnect', leave);
  watchSession();
  const { args, id, operation, root } = await new Promise(resolve => process.once('message', resolve));
  const cli = new URL('../../bin/riffglass.mjs', import.meta.url);
  try {
    const history = jobHistory(root);
    const expected = history.plan(id);
    const current = await planFingerprint(root, operation);
    if (expected && current !== expected) {
      throw new Diagnostic('RG411', 'The saved job’s source, edit spec or pinned inputs changed. Start a new job for the current revision.');
    }
    if (current) history.putPlan(id, current);
    process.argv = [process.execPath, fileURLToPath(cli), ...args, '--project', root, '--json'];
    await import(cli.href);
  } catch (error) {
    const code = /^RG\d+$/.test(error.code) ? error.code : 'RG413';
    console.error(JSON.stringify({ code, message: error.message, location: error.location, notes: error.notes ?? [] }));
    process.exitCode = 1;
  } finally {
    process.removeListener('disconnect', leave);
    if (process.connected) process.disconnect();
  }
}
