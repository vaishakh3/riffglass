// Revisit saved, evaluated model plans with the inspection tools. No model,
// external project or free-form program is executed. Verify that the source
// and EVERY film tile reproduce the original checker hashes before reporting.
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeModel, openProject } from 'riffglass';
import { png } from '../../src/artifacts.mjs';
import { pngPixels } from '../../src/png-input.mjs';
import { hash } from '../../src/project.mjs';
import { initializeProject } from '../../src/templates.mjs';
import { briefs, stripFence } from './judge.mjs';
import { layoutModes, layoutPlan } from './layout.mjs';

const source = readFileSync(process.argv[2] ?? new URL('../../docs/release/agent-proof/pilot-1.json', import.meta.url));
const pilot = JSON.parse(source);
assert.equal(pilot.complete, true);
assert.ok(['riffglass.pilot/1', 'riffglass.placement/1'].includes(pilot.schema));
assert.equal(pilot.limits.size, '320x180');
const output = process.argv[3];
if (output) mkdirSync(output, { mode: 0o700 });
const rows = [];
let sampled = 0;

function verify({ png: sheet, report }, samples) {
  const width = 320, height = 180, row = width * 4;
  const all = pngPixels(sheet, report.width, report.height);
  const pixels = new Uint8Array(row * height);
  assert.deepEqual(report.tiles.map(t => t.frame), samples.map(t => t.frame));
  for (const [i, tile] of report.tiles.entries()) {
    for (let y = 0; y < height; y++) {
      const start = ((tile.y + y) * report.width + tile.x) * 4;
      pixels.set(all.subarray(start, start + row), y * row);
    }
    assert.equal(hash(png({ width, height, pixels })), samples[i].sha256, `film frame ${tile.frame} changed`);
    sampled++;
  }
}

function review(root, answer, id, mode) {
  const { check, text } = answer;
  const input = JSON.parse(stripFence(text));
  const code = composeModel(layoutModes.includes(mode) ? layoutPlan(input, mode) : input);
  assert.equal(hash(code), check.source.sha256);
  writeFileSync(join(root, 'main.rg'), code);
  const p = openProject(root);
  const model = p.inspect('Model');
  const frames = briefs.trials.shots.map(t => Math.floor(48 * t));
  const film = p.inspect('Film', { size: '320x180', frames, subject: 'product', margin: 0.01 });
  verify(film, check.samples);
  if (output) {
    for (const [type, picture] of Object.entries({ model, film })) {
      writeFileSync(join(output, id + '-' + type + '.png'), picture.png, { flag: 'wx' });
    }
  }
  const { parts, tiles, unsampledParts } = model.report;
  assert.ok(!model.report.partsTotal);
  const { distinctImages, cameraStates, subjectPoses, unsampledKeys, flagged } = film.report;
  return { parts: parts.length, frontMisses: parts.filter((_, i) => !tiles[0].partIndices.includes(i)),
    sixViewMisses: unsampledParts.map(i => parts[i]), filmMisses: unsampledKeys,
    distinctImages, cameraStates, subjectPoses, flagged, modelSheet: model.report.sha256, filmSheet: film.report.sha256 };
}

const root = mkdtempSync(join(tmpdir(), 'riffglass-visual-audit-'));
try {
  initializeProject(root, 'asset');
  for (const { task, mode, seed, attempts } of pilot.cases) {
    if (!['plan', 'absolute', 'relative', ...layoutModes].includes(mode)) continue;
    for (const [index, attempt] of attempts.entries()) {
      const id = rows.length + 1;
      const row = { id, task, mode, seed, attempt: index + 1, final: index === attempts.length - 1 };
      if (attempt.check?.evaluated && attempt.check?.samples?.length) Object.assign(row, review(root, attempt, id, mode));
      rows.push(row);
    }
  }
} finally {
  rmSync(root, { recursive: true, force: true });
}
const sum = (list, f) => list.reduce((total, item) => total + f(item), 0);
const totals = {};
for (const mode of new Set(rows.map(r => r.mode))) {
  const final = rows.filter(r => r.mode === mode && r.final);
  const seen = final.filter(r => r.parts);
  totals[mode] = {
    final: final.length, inspected: seen.length,
    parts: sum(seen, r => r.parts), frontMisses: sum(seen, r => r.frontMisses.length),
    sixViewMisses: sum(seen, r => r.sixViewMisses.length), filmMisses: sum(seen, r => r.filmMisses.length),
    staticImages: seen.filter(r => r.distinctImages === 1).length, framesFlagged: sum(seen, r => r.flagged),
  };
}
console.log(JSON.stringify({ input: hash(source), sampled, totals, rows }, null, 2));
