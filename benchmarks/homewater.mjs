// Reproduce a blocked camera, then check every frame of the revised film.
// Both paths use the same freshly recorded game. No prior build is required.
import assert from 'node:assert/strict';
import { appendFileSync, copyFileSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openProject } from '../src/api.mjs';
import { capture } from '../src/jobs.mjs';
import { loadProject } from '../src/project.mjs';

const skiing = process.argv.includes('--rimepost');
const [game, name, script, output, subjectName] = skiing
  ? ['Rimepost', 'FirstLight', 'route.json', 'takes/sunrise.take', 'head']
  : ['Pelagic', 'Homewater', 'call.json', 'takes/call.take', 'guide'];
const root = mkdtempSync(join(tmpdir(), 'riffglass-framing-'));
const fixture = join(import.meta.dirname, '..', 'docs', 'examples', game.toLowerCase());
const measure = film => film.framing({ preset: '1080p', subject: subjectName });

function summarize(samples) {
  const minimum = key => samples.reduce((a, b) => key(a) <= key(b) ? a : b);
  const near = minimum(row => row.nearest.depth);
  const small = minimum(row => row.subject.coverage);
  const hidden = minimum(row => row.subject.visibility);
  return {
    first: samples[0].frame, last: samples.at(-1).frame, flagged: samples.filter(row => row.flags.length).length,
    nearest: { frame: near.frame, ...near.nearest },
    minimumCoverage: { frame: small.frame, fraction: small.subject.coverage },
    leastVisible: { frame: hidden.frame, ...hidden.subject },
  };
}

try {
  for (const file of readdirSync(fixture).filter(name => /\.(rg|json)$/.test(name))) {
    copyFileSync(join(fixture, file), join(root, file));
  }
  const info = capture(loadProject(root), game, output, undefined, script);
  const cut = measure(openProject(root).film(name));
  assert.equal(cut.samples.length, skiing ? 384 : 336);
  assert.equal(cut.flagged, 0, JSON.stringify(cut.samples.find(row => row.flags.length)));
  assert.ok(cut.samples.every(row => row.subject.visibility > 0.75));
  const shots = Object.groupBy(cut.samples, row => row.shot);
  let control;
  if (skiing) {
    assert.deepEqual(Object.keys(shots), ['sunrise', 'turn', 'ears', 'crossing', 'ropeway', 'flight',
      'pursuit', 'wings', 'express', 'postmark']);
    appendFileSync(join(root, 'main.rg'), `
video Blocked {
    sequence [shot(rush.window(6500ms, 8s), [
        point3(0.901m, 3.561m, 5.53m), point3(-2.781m, 3.48m, 5.21m), point3(-4.92m, 2.62m, 3.81m)
    ], 57deg, -4deg)]
}
export Blocked to "film/blocked.mp4" at 24fps
`);
    control = measure(openProject(root).film('Blocked'));
    assert.equal(control.samples.length, shots.ropeway.length);
    const flag = control.samples.find(row => row.flags.includes('blocked'));
    assert.equal(flag?.subject.blockers[0].object, 'gate4');
  } else {
    assert.deepEqual(Object.keys(shots), ['sunward', 'mio', 'kea', 'current', 'luma', 'passage', 'home']);

    appendFileSync(join(root, 'main.rg'), `
video Blocked {
    sequence [clean(recorded.window(0s, 1750ms))
        .withView(look(51deg, -4deg)).onRail(curve3d([
            point3(-5.1m, -2.61m, 2.59m), point3(-4.67m, -3.18m, 1.38m),
            point3(-4.14m, -3.26m, 0.01m), point3(-3.48m, -2.65m, -1.48m)
        ])).travelingWith("guide").aimedAt("guide")]
}
export Blocked to "film/blocked.mp4" at 24fps
`);
    control = measure(openProject(root).film('Blocked'));
    assert.equal(control.samples.length, shots.sunward.length);
    assert.equal(control.samples[0].subject.visibility, 0);
    assert.equal(control.samples[0].subject.blockers[0].object, 'pots9');
    assert.ok(control.samples.some(row => row.flags.includes('clearance')));
    assert.equal(cut.samples[0].subject.visibility, 1);
  }
  const { grid, stride, width, height, clearance, subject, range, flagged } = cut;
  console.log(JSON.stringify({
    take: info.content, subject, width, height, grid, stride, clearance, range, flagged,
    control: summarize(control.samples),
    shots: Object.fromEntries(Object.entries(shots).map(([name, rows]) => [name, summarize(rows)])),
  }, null, 2));
} finally {
  rmSync(root, { recursive: true, force: true });
}
