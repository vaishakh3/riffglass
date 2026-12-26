import { AsyncLocalStorage } from 'node:async_hooks';
import { Diagnostic } from '../diagnostic.mjs';
import { maxGameScriptBytes } from '../game-input.mjs';
import { hash } from '../project.mjs';
import { jobHistory } from './history.mjs';

const activePlan = new AsyncLocalStorage();
const projectJobs = new Set(['render', 'build', 'capture', 'package', 'export-subtitles', 'replay']);

export function withJobPlan(root, id, operation, run) {
  const history = jobHistory(root);
  const expected = history.plan(id);
  function pin(current) {
    if (expected && current !== expected) {
      throw new Diagnostic('RG411', 'The saved job’s source, edit spec or pinned inputs changed. Start a new job for the current revision.');
    }
    history.putPlan(id, current);
  }
  return activePlan.run({ operation, pin }, run);
}

export function bindJobProject(project) {
  const job = activePlan.getStore();
  if (!job || !projectJobs.has(job.operation.kind)) return project;
  const { operation, pin } = job;
  const targets = operation.target ? [project.target(operation.target)] :
    [...project.program.exports.values()].filter(item => item.type === 'Game' || item.type === 'Mesh');
  const plans = new Map(targets.map(item => [item, item.type === 'Game' ? project.game(item.name) : project.plan(item)]));
  const fingerprints = [...plans.values()].map(plan => plan.fingerprint);
  const source = operation.kind === 'replay' ? operation.path : operation.kind === 'capture' ? operation.input : undefined;
  const input = source && project.read(source, operation.kind === 'capture' ? maxGameScriptBytes : 16 * 1024 * 1024);
  if (input) fingerprints.push(hash(input));
  pin(hash(JSON.stringify(fingerprints)));

  // The command consumes the evaluated plans and input bytes it just checked.
  return {
    ...project,
    plan(item) { return plans.get(item) ?? project.plan(item); },
    game(name) {
      const item = project.target(name);
      return (item.type === 'Game' && plans.get(item)) || project.game(name);
    },
    read(path, limit, location) { return input && source === path ? input : project.read(path, limit, location); },
  };
}

export function pinJobBatch(report) {
  const job = activePlan.getStore();
  if (job?.operation.kind !== 'render-batch') return;
  job.pin(hash(JSON.stringify([report.specSha256, report.renderer,
    report.variants.map(({ id, fingerprint, status }) => [id, fingerprint, status])])));
}

export function pinJobFilmManifest(bytes) {
  const job = activePlan.getStore();
  if (job?.operation.kind === 'verify-film') job.pin(hash(bytes));
}
