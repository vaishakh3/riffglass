// Protocol checks with synthetic replies only. No film or MCP server needed.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { accounting, edits, path, refusal, replacement, revise, shots, target } from '../benchmarks/second-bell/script.mjs';

const initial = [
  '// ♫ Keep duplicate literals in presets and unrelated declarations.',
  'const bridgeLight: String = control("#ff773a", choices = [choice("default", "#ff773a")])',
  'const openingRoll: Angle = control(3deg, min = -12deg, max = 12deg)',
  'const quayLight: String = control("#65a9ff", choices = [choice("default", "#65a9ff")])',
  'const other = 3deg',
].join('\n');
const sha = text => createHash('sha256').update(text).digest('hex');

test('the file script touches one default literal per request and fails closed on drift', () => {
  const final = edits.reduce((text, edit) => replacement(text, edit).text, initial);
  assert.equal(final, initial.replace('"#ff773a"', '"#24e4d2"').replace('3deg', '-6deg').replace('"#65a9ff"', '"#ff9657"'));
  for (const edit of edits) {
    assert.throws(() => replacement(final, edit));
    assert.throws(() => replacement(initial + '\n' + initial, edit));
  }
});

async function simulate(mode, fault) {
  let source = initial;
  const approved = new Map(), calls = [], saved = [];
  async function call(group, tool, args) {
    calls.push({ group, tool, request: { tokens: 2, bytes: 6 }, reply: { tokens: 3, bytes: 8 },
      ...(group === 'review' && { pngBytes: 21 }) });
    const ok = data => ({ ok: true, data });
    const revision = sha(source), fingerprint = sha('film' + source);
    if (tool === 'project') return ok({ entry: path, targets: [{ name: target, type: 'Video' }] });
    if (tool === 'source_read') return ok({ text: source, sha256: revision });
    if (tool === 'check') return ok({ target, frames: 96, fps: '24', fingerprint, revisions: { [path]: revision },
      shots: shots.map((name, i) => ({ name, range: [i * 24, i * 24 + 24] })),
      controls: edits.map(e => ({ id: path + '#' + e.key, min: -12, max: 12, unit: 'deg',
        value: saved.includes(e.shot) ? e.to : e.from })) });
    if (tool === 'preview_frame') {
      const shot = shots[Math.floor(args.frame / 24)];
      return ok({ frame: args.frame, sha256: sha(shot + (saved.includes(shot) || fault === 'spill' && saved.length)) });
    }
    if (tool.endsWith('_preview')) {
      if (args.request === refusal) return ok({ status: 'declined', candidates: ['main.rg#openingRoll'], reason: '-12deg to 12deg' });
      const edit = args.request ? edits.find(e => e.request === args.request) : edits[saved.length === 0 && approved.size === 0 ? 2 : saved.length];
      const { text, patch } = replacement(source, edit);
      const previewFingerprint = sha('film' + text);
      const apply = args.request ? { target, id: path + '#' + edit.key, value: edit.to, fingerprint, revision: sha('graph' + text),
        expectedSha256: revision, previewFingerprint } : { ...args, previewFingerprint };
      approved.set(previewFingerprint, { apply, edit, text });
      if (args.request) return ok({ status: 'proposed', affectedTargets: fault === 'scope' ? [target, 'Other'] : [target], path, patch, apply });
      assert.equal(text, args.text);
      return ok({ applied: false, fingerprint: previewFingerprint, sha256: sha(text) });
    }
    const { apply, edit, text } = approved.get(args.previewFingerprint);
    assert.deepEqual(args, apply);
    if (args.expectedSha256 !== revision) {
      if (fault === 'stale') source = text;
      return { ok: false, diagnostics: [{ code: 'RG411' }] };
    }
    saved.push(edit.shot);
    source = text;
    return ok({ applied: true, sha256: sha(source), fingerprint: args.previewFingerprint });
  }
  const result = await revise(mode, initial, call, text => assert.equal(source, text), () => {});
  return { ...result, ...accounting(calls) };
}

test('the two scripts reach identical states and charge safety, reviews and rediscovery separately', async () => {
  const english = await simulate('english'), file = await simulate('file');
  assert.deepEqual(english.states, file.states);
  assert.equal(english.declined.status, 'declined');
  assert.equal(file.groups.source.calls, 1);
  assert.equal(english.groups.source, undefined);
  for (const run of [english, file]) {
    assert.equal(run.groups.recheck.calls, 3);
    assert.equal(run.groups.discovery.calls, 2);
    assert.equal(run.groups.review.calls, 16);
    assert.equal(run.all.pngBytes, 16 * 21);
    assert.equal(run.all.calls, 31);
    assert.equal(run.all.total.tokens, run.matched.total.tokens + run.groups.safety.total.tokens);
    assert.deepEqual(run.all.total, { tokens: 31 * 5, bytes: 31 * 14 });
  }
});

test('a wider proposal, off-shot change or stale write fails the replay', async () => {
  for (const fault of ['scope', 'spill', 'stale']) await assert.rejects(simulate('english', fault), assert.AssertionError);
});
