import assert from 'node:assert/strict';

// Authored times follow manta.rg's 24 intervals, coral.rg's 12 intervals,
// and the two equal intervals in interchange-chime.rg and the smoke flag.
const step = { cruise: 100, glide: 200, sway: 400, ring: 500, probe: 500 };
const ticks = (end, by) => Array.from({ length: end / by + 1 }, (_, i) => by * i);
const near = (a, b) => Math.abs(a - b) <= 0.01;

// inspectGlb checks validity. Preserve the actual dense float32 timestamps
// separately, so a key time can be distinguished from a sampled value.
export function channels(bytes, clip) {
  const end = 20 + bytes.readUInt32LE(12);
  const doc = JSON.parse(bytes.subarray(20, end));
  const actions = doc.animations.filter(a => a.name === clip.name);
  assert.equal(actions.length, 1, 'Expected one ' + clip.name + ' action');
  const [action] = actions;
  const tracks = {};
  for (const { sampler, target: { node, path } } of action.channels) {
    const { input, output, interpolation = 'LINEAR' } = action.samplers[sampler];
    const id = (path === 'weights' ? 'mesh' : doc.nodes[node].name) + '/' + path;
    assert.ok(!tracks[id], 'Duplicate channel ' + id);
    const a = doc.accessors[input], view = doc.bufferViews[a.bufferView];
    assert.ok(a.type === 'SCALAR' && a.componentType === 5126 && !a.sparse && view.buffer === 0 &&
      !view.byteStride && a.count > 0 && (a.byteOffset ?? 0) + a.count * 4 <= view.byteLength,
    'Expected dense float32 key times');
    const start = end + 8 + (view.byteOffset ?? 0) + (a.byteOffset ?? 0);
    const ms = Array.from({ length: a.count }, (_, i) => bytes.readFloatLE(start + i * 4) * 1000);
    assert.ok(ms.every((t, i) => t >= 0 && Number.isFinite(t) && (!i || ms[i - 1] < t)), 'Bad timestamps');
    tracks[id] = { node, input, output, interpolation, ms };
  }
  return tracks;
}

export function clock(clip, inventories) {
  const regular = [...ticks(clip.period, 5), clip.period - 1].sort((a, b) => a - b);
  const all = inventories.flatMap(ch => Object.values(ch).flatMap(c => c.ms));
  const extra = [];
  for (const t of [...new Set(all)].sort((a, b) => a - b)) {
    if (t < 0 || t > clip.period || near(t, Math.round(t / 5) * 5) || near(t, clip.period - 1)) continue;
    if (!extra.length || !near(t, extra.at(-1))) extra.push(t);
  }
  return [...regular, ...extra].sort((a, b) => a - b);
}

// Match one-to-one in ascending order. A second nearby key cannot count
// as either another match for one original or a replacement on a sibling.
function match(before, after) {
  const missingMs = [], addedMs = [];
  let i = 0, j = 0;
  while (i < before.length && j < after.length) {
    if (near(before[i], after[j])) { i++; j++; }
    else if (before[i] < after[j]) missingMs.push(before[i++]);
    else addedMs.push(after[j++]);
  }
  missingMs.push(...before.slice(i));
  addedMs.push(...after.slice(j));
  return { total: before.length, kept: before.length - missingMs.length, missingMs, addedMs };
}

export function coverage(clip, native, returned, fps) {
  const authored = ticks(clip.period, step[clip.name]);
  const frame = 1000 / fps;
  const outside = list => list.filter(t => !near(t, Math.round(t / frame) * frame));
  const summary = { authored: 0, authoredKept: 0, stored: 0, storedKept: 0, added: 0,
    storedOffFrame: 0, offFrameKept: 0, interpolationChanges: 0 };
  const rows = [];
  for (const id of [...new Set([...Object.keys(native), ...Object.keys(returned)])].sort()) {
    const before = native[id], after = returned[id];
    const stored = match(before?.ms ?? [], after?.ms ?? []);
    const source = match(before ? authored : [], after?.ms ?? []);
    const { addedMs, ...captured } = stored;
    const offFrameMs = outside(before?.ms ?? []);
    const offFrameKept = offFrameMs.length - outside(stored.missingMs).length;
    const changed = !!(before && after && before.interpolation !== after.interpolation);
    rows.push({ id, before: before?.interpolation ?? null, after: after?.interpolation ?? null,
      authored: { total: source.total, kept: source.kept, missingMs: source.missingMs },
      stored: captured, offFrameMs, offFrameKept, added: addedMs.length });
    summary.authored += source.total;
    summary.authoredKept += source.kept;
    summary.stored += stored.total;
    summary.storedKept += stored.kept;
    summary.added += addedMs.length;
    summary.storedOffFrame += offFrameMs.length;
    summary.offFrameKept += offFrameKept;
    if (changed) summary.interpolationChanges++;
  }
  return { authoredMs: authored, authoredOffFrameMs: outside(authored), summary, rows };
}
