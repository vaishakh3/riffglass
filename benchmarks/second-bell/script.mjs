// The file client gets one source read and knows the desired literals.
// No English result, parser or editor is used to generate its replacements.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

export const target = 'SecondBell';
export const path = 'main.rg';
export const shots = ['paddle', 'buoy', 'bridge', 'quay'];
export const edits = [
  { request: 'Set bridge light to turquoise', key: 'bridgeLight', from: '#ff773a', to: '#24e4d2', shot: 'bridge' },
  { request: 'Set opening roll to −6 degrees', key: 'openingRoll', from: 3, to: -6, shot: 'paddle' },
  { request: 'Set quay light to apricot', key: 'quayLight', from: '#65a9ff', to: '#ff9657', shot: 'quay' },
];
export const refusal = 'Set opening roll to 90 degrees';
const sha = text => createHash('sha256').update(text).digest('hex');
const id = edit => path + '#' + edit.key;
const literal = value => typeof value === 'number' ? value + 'deg' : JSON.stringify(value);

export function replacement(source, { key, from, to }) {
  const before = literal(from), after = literal(to);
  const declaration = new RegExp('^const ' + key + String.raw`\s*:\s*(?:String|Angle)\s*=\s*control\(\s*`, 'gm');
  const found = [...source.matchAll(declaration)];
  assert.equal(found.length, 1, key);
  const offset = found[0].index + found[0][0].length;
  assert.ok(source.startsWith(before + ',', offset), key + ' default changed');
  return { text: source.slice(0, offset) + after + source.slice(offset + before.length), patch: { offset, before, after } };
}

// call returns the structured content, including any diagnostic. The separate
// verifier can audit the on-disk project, but cannot supply the next request.
export async function revise(mode, initial, call, verifySource, checkpoint) {
  assert.ok(['english', 'file'].includes(mode));
  const english = mode === 'english';
  const save = english ? 'control_apply' : 'patch_apply';
  let text = initial, fingerprint;
  const states = [];

  async function invoke(group, tool, args, expected = text) {
    const result = await call(group, tool, args);
    verifySource(expected);
    assert.ok(result.ok, JSON.stringify(result.diagnostics));
    return result.data;
  }
  async function check(group, index) {
    const data = await invoke(group, 'check', { target });
    assert.equal(data.target, target);
    assert.equal(data.revisions[path], sha(text));
    assert.match(data.fingerprint, /^[0-9a-f]{64}$/);
    if (fingerprint) assert.equal(data.fingerprint, fingerprint);
    fingerprint = data.fingerprint;
    assert.equal(data.frames, 96);
    assert.equal(data.fps, '24');
    assert.deepEqual(data.shots, shots.map((name, i) => ({ name, range: [i * 24, (i + 1) * 24] })));
    for (const [i, edit] of edits.entries()) {
      const control = data.controls.find(c => c.id === id(edit));
      assert.ok(control && !control.readOnly, edit.key);
      assert.equal(control.value, i < index ? edit.to : edit.from);
      if (edit.key === 'openingRoll') assert.deepEqual([control.min, control.max, control.unit], [-12, 12, 'deg']);
    }
  }
  async function review(index) {
    const images = {};
    for (const [i, shot] of shots.entries()) {
      const frame = i * 24 + 12;
      const data = await invoke('review', 'preview_frame', { target, fingerprint, frame, width: 160, height: 90, quality: 'layout' });
      assert.equal(data.frame, frame);
      assert.match(data.sha256, /^[0-9a-f]{64}$/);
      images[shot] = data.sha256;
    }
    const changed = index ? shots.filter(s => states.at(-1).images[s] !== images[s]) : [];
    assert.deepEqual(changed, index ? [edits[index - 1].shot] : []);
    const state = { revision: sha(text), fingerprint, images, changed };
    await checkpoint(index, state);
    states.push(state);
  }
  async function preview(edit, group = 'preview') {
    const expectedSha256 = sha(text);
    const { text: next, patch } = replacement(text, edit);
    if (english) {
      const draft = await invoke(group, 'control_preview', { target, request: edit.request, fingerprint });
      assert.equal(draft.status, 'proposed', draft.reason);
      assert.deepEqual(draft.affectedTargets, [target]);
      assert.equal(draft.path, path);
      assert.deepEqual(draft.patch, patch);
      const { apply } = draft;
      assert.match(apply.revision, /^[0-9a-f]{64}$/);
      assert.match(apply.previewFingerprint, /^[0-9a-f]{64}$/);
      assert.deepEqual(apply, { target, id: id(edit), value: edit.to, expectedSha256, fingerprint,
        revision: apply.revision, previewFingerprint: apply.previewFingerprint });
      return { args: apply, next };
    }
    const args = { path, target, mode: 'file', text: next, expectedSha256 };
    const draft = await invoke(group, 'patch_preview', args);
    assert.equal(draft.applied, false);
    assert.equal(draft.sha256, sha(next));
    assert.match(draft.fingerprint, /^[0-9a-f]{64}$/);
    return { args: { ...args, previewFingerprint: draft.fingerprint }, next };
  }

  const project = await invoke('discovery', 'project', {});
  assert.equal(project.entry, path);
  assert.ok(project.targets.some(item => item.name === target && item.type === 'Video'));
  await check('discovery', 0);
  if (!english) {
    const source = await invoke('source', 'source_read', { path });
    assert.equal(source.sha256, sha(initial));
    assert.equal(source.text, initial);
    text = source.text;
  }
  await review(0);
  const stale = await preview(edits[2], 'safety');
  let declined, conflict;
  for (const [i, edit] of edits.entries()) {
    if (i === 2) {
      if (english) {
        declined = await invoke('safety', 'control_preview', { target, request: refusal, fingerprint });
        assert.equal(declined.status, 'declined');
        assert.equal(declined.apply, undefined);
        assert.deepEqual(declined.candidates, [id(edits[1])]);
        assert.match(declined.reason, /-12deg to 12deg/);
      }
      const failed = await call('safety', save, stale.args);
      verifySource(text);
      assert.equal(failed.ok, false);
      [conflict] = failed.diagnostics;
      assert.ok(['RG411', 'RG426'].includes(conflict.code));
      if (conflict.context?.currentSha256) assert.equal(conflict.context.currentSha256, sha(text));
      await check('safety', i);
    }
    const { args, next } = await preview(edit);
    assert.notEqual(args.previewFingerprint, fingerprint);
    if (i === 2) assert.notEqual(args.expectedSha256, stale.args.expectedSha256);
    const applied = await invoke('apply', save, args, next);
    assert.equal(applied.applied, true);
    assert.equal(applied.sha256, sha(next));
    assert.equal(applied.fingerprint, args.previewFingerprint);
    fingerprint = applied.fingerprint;
    text = next;
    await check('recheck', i + 1);
    await review(i + 1);
  }
  assert.equal(new Set(states.map(s => s.fingerprint)).size, 4);
  return { states, declined, conflict };
}

export function accounting(calls) {
  const units = Object.keys(calls[0].request);
  function sum(rows) {
    const count = side => Object.fromEntries(units.map(key => [key, rows.reduce((n, row) => n + row[side][key], 0)]));
    const request = count('request'), reply = count('reply');
    return { calls: rows.length, request, reply,
      total: Object.fromEntries(units.map(key => [key, request[key] + reply[key]])),
      pngBytes: rows.reduce((total, row) => total + (row.pngBytes ?? 0), 0) };
  }
  return { groups: Object.fromEntries([...Map.groupBy(calls, row => row.group)].map(([group, rows]) => [group, sum(rows)])),
    matched: sum(calls.filter(row => row.group !== 'safety')), all: sum(calls) };
}
