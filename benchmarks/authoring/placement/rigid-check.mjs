// Checks for these five generated fixtures only. Derive the moving branch
// from source and its translation from the original full-precision vertices.
import assert from 'node:assert/strict';
import { graphics } from '../../../src/artifacts.mjs';
import { pngPixels } from '../../../src/png-input.mjs';
import { hash, loadProject } from '../../../src/project.mjs';

const sides = ['left', 'right', 'below', 'above', 'back', 'front'];
export const options = { views: ['front', 'quarter', 'right', 'back'], size: '192x192', contacts: true };
export const filmSize = [256, 144];
const sameKeys = (a, b) => assert.deepEqual(a.toSorted(), b.toSorted(), 'part or export keys');
const near = (a, b) => assert.ok(Number.isFinite(a) && Math.abs(a - b) <= 1e-9, 'expected ' + b + ' m, got ' + a);

export function bounds(root) {
  const p = loadProject(root);
  const mesh = p.plan(p.target('Model')).value;
  const boxes = new Map();
  for (const piece of mesh) {
    const box = Array.from({ length: 3 }, () => [Infinity, -Infinity]);
    for (const { points } of graphics.faces(piece)) for (const point of points) {
      for (let i = 0; i < 3; i++) {
        box[i][0] = Math.min(box[i][0], point[i]);
        box[i][1] = Math.max(box[i][1], point[i]);
      }
    }
    boxes.set(piece.key, box);
  }
  assert.equal(boxes.size, mesh.length, 'unique part names');
  return boxes;
}

function plan(source, request, boxes) {
  const { child, support, side } = request;
  const links = new Map();
  for (const match of source.matchAll(/^const part_(\w+) = .*?\.place\((part_(\w+)), ("[a-z]+")\)/gm)) {
    const [line, key, anchor, base, face] = match;
    links.set(key, { base, face, anchor, line, offset: match.index });
  }
  const moving = new Set([child]);
  for (const key of moving) for (const [other, link] of links) if (link.base === key) moving.add(other);
  assert.ok(!moving.has(support) && sides.includes(side));
  const { base, face, anchor, line, offset } = links.get(child);
  const edits = [[anchor, 'part_' + support], [face, JSON.stringify(side)]].filter(([a, b]) => a !== b)
    .map(([before, after]) => ({ offset: offset + line.lastIndexOf(before), before, after }));
  assert.ok(edits.length, 'expected a changed relation');
  const k = sides.indexOf(side), axis = k >> 1, positive = k % 2;
  const deltaM = boxes.get(child).map((pair, i) => {
    const target = boxes.get(support)[i];
    return i === axis ? target[positive] - pair[1 - positive] :
      (target[0] + target[1] - pair[0] - pair[1]) / 2;
  });
  const next = new Map();
  for (const [key, box] of boxes) {
    const shifted = box.map((pair, i) => pair.map(x => x + (moving.has(key) ? deltaM[i] : 0)));
    next.set(key, shifted);
  }
  return { moved: [...moving], deltaM, axis, next, edits, previous: { support: base, side: JSON.parse(face) } };
}

function touches(report) {
  const { total, checked, separatedByBounds, unchecked, shown, counts } = report.contacts;
  assert.equal(unchecked, 0);
  assert.equal(checked + separatedByBounds, total);
  const hits = shown.filter(row => row.kind === 'touch');
  assert.equal(hits.length, counts.touch ?? 0, 'all touches shown');
  assert.ok(hits.every(row => row.touchAxes?.length));
  return hits.map(row => row.parts.toSorted().join(' ')).sort();
}

export function verifyDraft(source, request, boxes, preview) {
  const { child, support } = request;
  const { audit, inspection, comparison } = preview;
  const { moved, deltaM, axis, next, edits, previous } = plan(source, request, boxes);
  assert.equal(preview.path, 'main.rg');
  assert.equal(preview.declaration, 'part_' + child);
  assert.equal(preview.expectedSha256, hash(source));
  assert.deepEqual(preview.previous, previous);
  sameKeys(preview.affectedTargets, ['Model', 'Film']);
  sameKeys([child, ...preview.followers], moved);
  sameKeys(audit.moved.map(p => p.key), moved);
  assert.ok(audit.eligible && audit.units === 'm' && !audit.risk && !audit.reasons.length &&
    !audit.unexpected.length && !audit.changed.length, 'unexpected shape, finish or motion');
  for (const entry of audit.moved) {
    assert.equal(entry.delta.length, 3);
    deltaM.forEach((d, i) => near(entry.delta[i], d));
    for (const [name, map] of [['before', boxes], ['after', next]]) {
      map.get(entry.key).flat().forEach((v, i) => near(entry[name].flat()[i], v));
    }
  }
  const { contact, contacts } = audit;
  assert.equal(contact.kind, 'touch');
  sameKeys(contact.parts, [child, support]);
  assert.deepEqual(contact.touchAxes, ['xyz'[axis]]);
  assert.ok(contact.distance <= contact.tolerance);
  const saved = comparison.saved.report, draft = inspection.report;
  for (const report of [saved, draft]) {
    sameKeys(report.parts, [...boxes.keys()]);
    assert.equal(report.contacts.total, boxes.size * (boxes.size - 1) / 2);
  }
  for (const key of ['total', 'checked', 'separatedByBounds', 'unchecked', 'counts']) {
    assert.deepEqual(contacts[key], draft.contacts[key]);
  }
  assert.ok(Object.keys(contacts.counts).every(k => k === 'touch' || k === 'gap'), 'unsafe contact');
  const old = touches(saved), current = touches(draft), required = [child, support].sort().join(' ');
  assert.ok(current.includes(required) && current.every(pair => pair === required || old.includes(pair)), 'new touch');
  const fit = /^const Model\s*=\s*merge\([^)]*\)\s*\.fitSize\(([^)]*)\)/m.exec(source);
  const size = /\b(\d+(?:\.\d+)?)m\b/.exec(fit[1]);
  const dimension = /"(width|height|depth)"/.exec(fit[1])?.[1] ?? 'height';
  const index = ['width', 'height', 'depth'].indexOf(dimension);
  function extent(map) {
    const ends = [...map.values()].flatMap(box => box[index]);
    return Math.max(...ends) - Math.min(...ends);
  }
  const before = Number(size[1]), requiredSize = extent(next);
  near(before, extent(boxes));
  if (Math.abs(requiredSize - before) > 1e-9) {
    const after = preview.edits.at(-1).after;
    assert.match(after, /^\d+(?:\.\d+)?m$/);
    const value = Number(after.slice(0, -1));
    near(value, requiredSize);
    assert.deepEqual(preview.fit, { axis: dimension, declaration: 'Model', before, after: value });
    edits.push({ offset: fit.index + fit[0].lastIndexOf(size[0]), before: size[0], after });
  } else assert.equal(preview.fit, undefined, 'unnecessary refit');
  assert.deepEqual(preview.edits, edits, 'only changed support, side and required size literals');
  let text = source;
  for (const { offset, before, after } of edits.toReversed()) {
    assert.equal(text.slice(offset, offset + before.length), before);
    text = text.slice(0, offset) + after + text.slice(offset + before.length);
  }
  return { text, next, moved, deltaM, touches: current };
}

export function verifyBounds(expected, actual) {
  sameKeys([...actual.keys()], [...expected.keys()]);
  for (const [key, box] of expected) box.flat().forEach((v, i) => near(actual.get(key).flat()[i], v));
}

function changed(a, b) {
  assert.equal(a.length, b.length);
  let n = 0;
  for (let i = 0; i < a.length; i += 4) if (a.readUInt32LE(i) !== b.readUInt32LE(i)) n++;
  return n;
}

export function capture(sdk, part, sheet, save) {
  const { report, png } = sdk.inspect('Model', { ...options, part });
  assert.deepEqual({ report, png }, sheet, 'independent model views');
  assert.deepEqual(report.tile, { width: 192, height: 192 });
  assert.deepEqual(report.tiles.map(t => t.view), options.views);
  assert.equal(report.sha256, hash(png));
  const image = pngPixels(png, report.width, report.height);
  const tiles = report.tiles.map(({ x, y }) => {
    const tile = Buffer.alloc(192 * 192 * 4);
    for (let i = 0; i < 192; i++) {
      const at = ((y + i) * report.width + x) * 4;
      assert.equal(image.copy(tile, i * 768, at, at + 768), 768);
    }
    return tile;
  });
  const film = sdk.film('Film'), { frames, fps, seconds } = film;
  const indices = [0, Math.floor(frames / 4), Math.floor(frames / 2), frames - 1];
  const pictures = indices.map(i => film.framePng(i, ...filmSize));
  const glb = sdk.modelGlb('Model', { editable: true });
  const hashes = { sheet: save('views.png', png), glb: save('model.glb', glb),
    frames: pictures.map((bytes, i) => save(indices[i] + '.png', bytes)) };
  return { tiles, glb, hashes, timing: { frames, fps, seconds, indices }, frames: pictures.map(p => pngPixels(p, ...filmSize)) };
}

export function comparePictures(before, after, preview) {
  assert.deepEqual(before.timing, after.timing, 'same film clock');
  const differences = key => before[key].map((pixels, i) => changed(pixels, after[key][i]));
  const views = differences('tiles'), frames = differences('frames');
  assert.deepEqual(views, preview.comparison.changedPixels, 'model pixel counts without labels');
  assert.ok(views.some(Boolean) && frames.some(Boolean), 'visible model and film changes');
  return { timing: before.timing, views, frames, before: before.hashes, after: after.hashes };
}
