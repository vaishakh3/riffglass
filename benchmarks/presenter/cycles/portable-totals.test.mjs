import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { collect, totals } from './portable-totals.mjs';

const hash = text => createHash('sha256').update(text).digest('hex');
function study() {
  return ['one', 'two', 'three'].map((actor, i) => ['A', 'B'].map((line, j) => {
    const models = Object.fromEntries(['face', 'eyes', 'oral', 'hair', 'brows', 'outfit'].map(k => [k, hash(actor + k)]));
    const identity = { id: actor, sha256: hash(actor), models: Object.fromEntries(
      Object.entries(models).map(([k, sha256]) => [k, { sha256, triangles: i + 1 }])) };
    const speech = { line, phones: j ? [] : [{ phone: 'm', startSample: 500, endSample: 700 }] };
    const take = { identity, models: identity.models, fps: 24, frames: 120,
      alignmentSha256: hash(JSON.stringify(speech)), lipContact: { widestOpening: { frame: 11 } },
      closedLipFrames: j ? [] : [3], fullBlinkFrames: [6] };
    const common = { revision: '187', parts: 28, glb: hash(actor + line) };
    const replay = { ...common, validator: '2.0.0-dev.3.10', actor, identity: identity.sha256, models, line,
      errors: 0, warnings: 0, infos: 1, stored: 200 + j, displayed: 120, repeated: 243,
      seals: j ? 0 : 1, edges: j ? 0 : 2, maxSealError: 0, blinks: 1,
      maxErrors: { stored: { weights: 0 }, displayed: { weights: 1e-6 }, hold: { weights: 0 } } };
    const samples = [0, 11, j ? 27 : 3, 6, 104, 119].map(frame => ({
      frame, corners: 18 * (i + 1), maxMetres: (i + 1) * 1e-8, maxNormalVector: 2e-7, maxWeight: 1e-8,
      normalMaps: { width: 540, height: 960, parts: { 'face/Face': {
        normalMap: true, visiblePixels: 4,
        stock: { validPixels: 4, invalidPixels: 0, overOneDegree: j, maxDegrees: j ? 3 : 0.4 },
        assisted: { validPixels: 4, invalidPixels: 0, overOneDegree: 0, maxDegrees: 0.1 },
      } } },
    }));
    return { identity, take, speech, replay,
      portable: { ...common, samples, tangentTargets: { 'face/Face': { exported: 8, loaded: 0 } } } };
  }));
}

test('three independently named actors, paired by source and GLB, sum counts and take maxima', () => {
  const r = totals(study());
  assert.equal(r.samples, 36);
  assert.equal(r.corners, 1296);
  assert.equal(r.controls.stored, 1203);
  assert.equal(r.controls.edges, 6);
  assert.equal(r.maxMetres, 3 * 1e-8);
  assert.deepEqual(r.stock, { valid: 144, invalid: 0, overOneDegree: 18, maxDegrees: 3 });
  assert.deepEqual(r.assisted, { valid: 144, invalid: 0, overOneDegree: 0, maxDegrees: 0.1 });
});

test('reject stale captures, wrong actors, reordered dialogue and mixed versions', () => {
  const reject = (change, expected) => {
    const rows = study();
    change(rows[0][0], rows[1][1], rows);
    assert.throws(() => totals(rows), expected);
  };
  reject((a, b) => { a.portable = b.portable; }, /GLB digest/);
  reject(a => { delete a.portable.glb; }, /GLB digest/);
  reject((a, b) => { a.portable.glb = a.replay.glb = b.replay.glb; }, /Repeated GLB/);
  reject((a, b) => { a.replay.actor = b.replay.actor; }, /replay actor/);
  reject(a => { a.take.identity = { ...a.identity, id: 'other' }; }, /project actor/);
  reject(a => { a.replay.line = 'Other'; }, /dialogue/);
  reject((a, b, rows) => rows[1].reverse(), /dialogue order/);
  reject((a, b, rows) => { rows[2] = rows[0]; }, /Repeated identity/);
  reject(a => { a.replay.models.face = hash('changed'); }, /replay model/);
  reject(a => { a.replay.revision = '188'; }, /r187/);
  reject(a => { a.portable.revision = '186'; }, /r187/);
  reject(a => { a.replay.validator = 'unstable'; }, /validator version/);
  reject(a => a.portable.samples.pop(), /frame selection/);
  reject(a => { a.portable.samples[0].corners++; }, /corner count/);
  reject(a => { a.portable.samples[0].maxNormalVector = NaN; }, /measurement/);
  reject(a => { a.portable.samples[0].normalMaps.parts['face/Face'].stock.overOneDegree = 5; }, /angular count/);
  reject(a => { a.portable.samples[0].normalMaps.parts['face/Face'].stock.validPixels--; }, /coverage/);
});

test('folder and explicit report inputs agree, stale speech fails', t => {
  const dir = mkdtempSync(join(tmpdir(), 'portable-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const paths = [];
  const write = (path, data) => writeFileSync(path, JSON.stringify(data));
  const folders = study().map((rows, i) => {
    const folder = join(dir, String(i));
    mkdirSync(join(folder, 'identity'), { recursive: true });
    write(join(folder, 'identity/identity.json'), rows[0].identity);
    rows.forEach((r, index) => {
      const key = 'ab'[index], project = join(folder, key, 'project');
      mkdirSync(project, { recursive: true });
      write(join(project, 'performance.json'), r.take);
      write(join(project, 'speech.json'), r.speech);
      for (const kind of ['replay', 'portable']) {
        const path = join(folder, key + '-' + kind + '.json');
        write(path, r[kind]);
        paths.push(path);
      }
    });
    return folder;
  });
  assert.deepEqual(collect(folders), collect(folders, paths));
  write(join(folders[0], 'a/project/speech.json'), {});
  assert.throws(() => collect(folders), /Stale alignment/);
});
