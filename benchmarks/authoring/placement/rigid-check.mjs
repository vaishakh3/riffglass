// Check each static prop. Derive the moving branch
// from source and its translation from the original full-precision vertices.
import assert from 'node:assert/strict';
import { graphics } from '../../../src/artifacts.mjs';
import { parse } from '../../../src/parser.mjs';
import { measurePartContacts, partContacts } from '../../../src/part-contact.mjs';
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

// Read ordinary syntax independently of the placement resolver. A named
// part and its source declaration need not share a spelling.
function relation(source, { child, support, side }, boxes) {
  const declarations = parse('main.rg', source).filter(d => d.kind === 'const');
  const starts = [0];
  for (const line of source.split('\n')) starts.push(starts.at(-1) + line.length + 1);
  const token = ({ loc }) => {
    const offset = starts[loc.line - 1] + loc.column - 1;
    return { offset, before: source.slice(offset, offset + loc.length) };
  };
  const arg = (call, name, i) => call.args.find(a => a.name === name)?.value ?? call.args[i]?.value;
  const byName = new Map(), parts = new Map();
  for (const { name, value } of declarations) {
    let key, place;
    for (let node = value; node.kind === 'method'; node = node.target) {
      if (node.name === 'namedPart') key = arg(node, 'key', 0).value;
      if (node.name === 'place') place = node;
    }
    if (!boxes.has(key)) continue;
    assert.ok(!parts.has(key));
    parts.set(key, { name, place });
    byName.set(name, key);
  }
  const links = new Map();
  for (const [key, { place }] of parts) if (place) links.set(key, byName.get(arg(place, 'anchor', 0).name));
  const moving = new Set([child]);
  for (const key of moving) for (const [other, base] of links) if (base === key) moving.add(other);
  assert.ok(!moving.has(support) && sides.includes(side));
  const { name, place } = parts.get(child);
  const anchor = arg(place, 'anchor', 0), face = arg(place, 'side', 1);
  const previous = { support: links.get(child), side: face.value };
  const edits = [];
  if (support !== previous.support) edits.push({ ...token(anchor), after: parts.get(support).name });
  if (side !== previous.side) edits.push({ ...token(face), after: JSON.stringify(side) });
  assert.ok(edits.length, 'expected a changed relation');
  const fit = declarations.find(d => d.name === 'Model').value;
  assert.equal(fit.name, 'fitSize');
  const size = token(arg(fit, 'size', 0));
  assert.match(size.before, /^\d+(?:\.\d+)?m$/);
  const dimension = arg(fit, 'axis', 1)?.value ?? 'height';
  assert.ok(['width', 'height', 'depth'].includes(dimension));
  return { moving, declaration: name, previous, edits, size, dimension };
}

function plan(source, request, boxes) {
  const { child, support, side } = request;
  const { moving, ...tokens } = relation(source, request, boxes);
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
  return { moved: [...moving], deltaM, axis, next, ...tokens };
}

// The public report shows at most twelve rows. Gaps sort before touches.
export function touches(root, text, report) {
  const overlay = new Map([['main.rg', text]]);
  const project = loadProject(root, new Map(), { overlay });
  const mesh = project.plan(project.target('Model')).value;
  const { report: summary, rows } = measurePartContacts(mesh, true);
  assert.deepEqual(summary, report.contacts, 'complete measurement reproduces the inspection summary');
  assert.equal(summary.unchecked, 0);
  assert.equal(rows.length + summary.separatedByBounds, summary.total);
  assert.equal(summary.total, mesh.length * (mesh.length - 1) / 2);
  const hits = rows.filter(row => row.kind === 'touch');
  assert.equal(hits.length, summary.counts.touch ?? 0);
  assert.ok(hits.every(row => row.touchAxes?.length));
  const pair = parts => parts.toSorted().join(' ');
  const pairs = hits.map(row => pair(row.parts)).sort();

  // Check every pair independently with its own budget, even when the
  // summary classified it as separated by its bounding boxes.
  const focused = [];
  for (let i = 0; i < mesh.length; i++) for (let j = 0; j < i; j++) {
    const parts = [mesh[j].key, mesh[i].key];
    const { unchecked, shown } = partContacts(mesh, parts);
    assert.equal(unchecked, 0);
    assert.ok(shown.length === 1 && ['gap', 'touch'].includes(shown[0].kind), pair(parts));
    if (shown[0].kind === 'touch') focused.push(pair(parts));
  }
  assert.deepEqual(pairs, focused.sort(), 'every touch confirmed by a focused measurement');
  return pairs;
}

export function verifyDraft(root, source, request, boxes, preview) {
  const { child, support } = request;
  const { audit, inspection, comparison } = preview;
  const { moved, deltaM, axis, next, edits, previous, declaration, size, dimension } = plan(source, request, boxes);
  assert.equal(preview.path, 'main.rg');
  assert.equal(preview.declaration, declaration);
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
  const index = ['width', 'height', 'depth'].indexOf(dimension);
  function extent(map) {
    const ends = [...map.values()].flatMap(box => box[index]);
    return Math.max(...ends) - Math.min(...ends);
  }
  const before = Number(size.before.slice(0, -1)), requiredSize = extent(next);
  near(before, extent(boxes));
  if (Math.abs(requiredSize - before) > 1e-9) {
    const after = preview.edits.find(edit => edit.offset === size.offset)?.after;
    assert.match(after, /^\d+(?:\.\d+)?m$/);
    const value = Number(after.slice(0, -1));
    near(value, requiredSize);
    assert.deepEqual(preview.fit, { axis: dimension, declaration: 'Model', before, after: value });
    edits.push({ ...size, after });
  } else assert.equal(preview.fit, undefined, 'unnecessary refit');
  edits.sort((a, b) => a.offset - b.offset);
  assert.deepEqual(preview.edits, edits, 'only changed support, side and required size literals');
  let text = source;
  for (const { offset, before, after } of edits.toReversed()) {
    assert.equal(text.slice(offset, offset + before.length), before);
    text = text.slice(0, offset) + after + text.slice(offset + before.length);
  }
  const old = touches(root, source, saved), current = touches(root, text, draft);
  const required = [child, support].sort().join(' ');
  assert.ok(current.includes(required) && current.every(pair => pair === required || old.includes(pair)), 'new touch');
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
