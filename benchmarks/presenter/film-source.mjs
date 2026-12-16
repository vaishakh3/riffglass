// Reproduce the native plan fingerprint and mix without drawing any frames.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { mixWav } from '../../src/artifacts.mjs';
import { core, hash, loadProject } from '../../src/project.mjs';
import { takeDigest } from './cycles/take.mjs';
import { portrait } from './web/profile.mjs';

const root = process.argv[2];
const take = takeDigest(root);
const sources = new Map();
const project = loadProject(root, sources);
const target = project.target('Mira');
if (project.manifest.entry !== 'main.rg' || target.type !== 'Video') {
  throw Error('Expected the presenter film in main.rg.');
}
// As in web/pack.mjs, the plan fingerprint is the one film.estimate()
// supplies to the native renderer. The timing seal covers different files.
const plan = project.plan(target);
const timeline = core.timeline(plan.value);
if (core.asNumber(plan.fps) !== portrait.fps || core.asNumber(timeline.duration) !== portrait.count / portrait.fps) {
  throw Error('Expected a five-second presenter film at 24 fps.');
}
const source = {
  fingerprint: plan.fingerprint, take,
  mainSha256: hash(sources.get('main.rg')),
  performanceSha256: hash(readFileSync(join(root, 'performance.json'))),
  stereoPcm16: hash(mixWav(timeline, 48000).subarray(44)),
};
if (take !== takeDigest(root)) throw Error('The project changed during the timing check.');
console.log(JSON.stringify(source));
