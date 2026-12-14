// Reproduce a blocked camera, then check every frame of the revised film.
// Both paths use the same freshly recorded game. No prior build is required.
import assert from 'node:assert/strict';
import { appendFileSync, copyFileSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openProject } from '../src/api.mjs';
import { capture } from '../src/jobs.mjs';
import { loadProject } from '../src/project.mjs';

const root = mkdtempSync(join(tmpdir(), 'riffglass-homewater-'));
const fixture = join(import.meta.dirname, '..', 'docs', 'examples', 'pelagic');
const measure = film => film.framing({ preset: '1080p', subject: 'guide' });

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
  const info = capture(loadProject(root), 'Pelagic', 'takes/call.take', undefined, 'call.json');
  const cut = measure(openProject(root).film('Homewater'));
  assert.equal(cut.samples.length, 336);
  assert.equal(cut.flagged, 0, JSON.stringify(cut.samples.find(row => row.flags.length)));
  assert.ok(cut.samples.every(row => row.subject.visibility > 0.75));
  const shots = Object.groupBy(cut.samples, row => row.shot);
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
  const control = measure(openProject(root).film('Blocked'));
  assert.equal(control.samples.length, shots.sunward.length);
  assert.equal(control.samples[0].subject.visibility, 0);
  assert.equal(control.samples[0].subject.blockers[0].object, 'pots9');
  assert.ok(control.samples.some(row => row.flags.includes('clearance')));
  assert.equal(cut.samples[0].subject.visibility, 1);
  const { grid, stride, width, height, clearance, subject, range, flagged } = cut;
  console.log(JSON.stringify({
    take: info.content, subject, width, height, grid, stride, clearance, range, flagged,
    control: summarize(control.samples),
    shots: Object.fromEntries(Object.entries(shots).map(([name, rows]) => [name, summarize(rows)])),
  }, null, 2));
} finally {
  rmSync(root, { recursive: true, force: true });
}
