import assert from 'node:assert/strict';
import { test } from 'node:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hash, revised, scene, slots, source, sourceNames, tools, validate } from '../benchmarks/authoring/literal/asset.mjs';
import { delta } from '../benchmarks/authoring/literal/native.mjs';
import { abstain, arms, construction, decision, grammar, kinds, prompt, questions, schedule, table } from '../benchmarks/authoring/literal/protocol.mjs';
import { inputFor, manifest, parents, save } from '../benchmarks/authoring/literal/records.mjs';
import { checkedResults, classify, filesAt, turn } from '../benchmarks/authoring/literal/run.mjs';
import { collect, summarize } from '../benchmarks/authoring/literal/summary.mjs';

function directory(t) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-literal-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

// Pure synthetic labels. This test does not open the independent request set.
function mock() {
  const targets = ['b', 'e', 'g', 'l', 'k', 'i'];
  return Object.entries(kinds).map(([kind, field], index) => {
    let answer = null;
    if (field) {
      const slot = slots.find(s => s.id === targets[index]);
      answer = { part: slot.part, field, value: slot.range?.[0] ?? '#e8a1af' };
    }
    return { id: 'q' + (index + 1), kind, brief: 'Synthetic request ' + index, answer };
  });
}
function book() {
  const requests = questions(mock());
  return { requests, sha256: hash(JSON.stringify(requests)) };
}
const encode = ([id, value]) => typeof value === 'number' ? '["' + id + '",' + value.toFixed(2) + ']' : JSON.stringify([id, value]);
const generated = text => ({
  text, stop: 'eogToken', input: 41, output: 7, calls: 1, seed: 17, inferenceMs: 10,
  contextMs: 1, promptTokens: 41, wrapper: 'Qwen', runtime: { usedInputTokens: 40, usedOutputTokens: 7 },
});

function emit(record, text) {
  const answer = generated(text);
  record({ contextMs: 1, promptTokens: 41, wrapper: 'Qwen' });
  record({ text, runtime: answer.runtime, inferenceMs: 10 });
  return answer;
}

test('syntax parity, neutral controls and no answer leakage in any arm', () => {
  const words = 'A private test sentence.';
  assert.equal(slots.length, 13);
  assert.equal(new Set(slots.map(s => s.id)).size, slots.length);
  for (const arm of arms) {
    const view = construction(arm), text = prompt(arm, words);
    assert.ok(text.includes(table) && text.endsWith(words));
    assert.doesNotMatch(text, /blocked-range|q[1-8]\b|override\.json|writeFileSync|export_scene|\.mp4|\.glb/);
    if (arm === 'unread') {
      assert.equal(view, '');
      assert.doesNotMatch(text, /dial_left|pad_right|Riffglass|Three\.js|Blender/);
    } else {
      assert.ok(text.includes(view));
      assert.match(view, /dial_left/);
      assert.match(view, /pad_right/);
    }
  }
  assert.match(grammar, /\[a-m\]/);
});

test('all 39 native defaults are exact one-literal changes and affect only one requested field', () => {
  const original = scene();
  for (const s of slots) for (const value of s.range ?? ['#43de22']) {
    const edit = [s.id, value];
    const expected = structuredClone(original);
    const p = expected.parts.find(p => p.id === s.part);
    if (s.field === 'color') p.color = value;
    else if (s.field === 'z') p.at[2] = value;
    else p.size[0] = value;
    assert.deepEqual(scene(edit), expected);
    assert.deepEqual(decision(encode(edit)), { status: 'patch', value: edit });
    for (const tool of tools) {
      const result = revised(tool, edit);
      const { start, before, after } = result.patch;
      const parent = source(tool);
      assert.equal(parent.slice(start, start + before.length), before);
      assert.equal(result.source, parent.slice(0, start) + after + parent.slice(start + before.length));
      assert.ok(start < construction(tool).length);
      assert.deepEqual(result.override, { [s.id]: value });
      assert.equal(revised(tool).source, parent);
    }
  }
});

test('unsupported requests require an explicit refusal. A skipped, invalid or interrupted reply never earns it', () => {
  assert.deepEqual(decision('["?",null]'), { status: 'abstained', value: abstain });
  for (const wire of ['', 'null', '[]', '["?",0]', '["a",0.09]', '["a",0.52]', '["a",0.123]', '["b",0.06]',
    '["b","#123abc"];exit()', '["a",NaN]', '["a",0.13,"c",0.16]', '["../",0.05]', '["b","#36cfa2"]']) {
    assert.equal(decision(wire).status, 'invalid', wire);
  }
  for (const raw of [['x', 0.09], ['f', NaN], ['a', Infinity], ['b', '#332211\n'], ['b', 245],
    ['b', '"#ffffff"'], ['a', 0.511], ['b', '#ffffff" + x'], ['a', 0.52], ['f', 0.09], ['a', 0.05, 'f']]) {
    assert.throws(() => validate(raw));
    for (const tool of tools) assert.throws(() => revised(tool, raw));
  }
  for (const stop of ['error', 'interrupted', 'input_limit', 'maxTokens', 'abort']) {
    assert.notEqual(classify({ ...generated('["?",null]'), stop }).status, 'abstained');
  }
  assert.equal(classify({ ...generated('["?",null]'), output: 1201 }).status, 'budget');
  assert.equal(classify(generated('')).status, 'invalid');
});

test('each position and ordered predecessor pair are balanced in both halves', () => {
  const rows = schedule();
  assert.equal(rows.length, 32);
  for (const start of [0, 16]) {
    const block = rows.slice(start, start + 16);
    const pairs = new Set();
    for (let i = 0; i < 4; i++) {
      assert.equal(new Set(block.filter((_, j) => j % 4 === i).map(r => r.arm)).size, 4);
      const group = block.slice(4 * i, 4 * i + 4);
      assert.equal(new Set(group.map(r => r.task)).size, 1);
      assert.equal(new Set(group.map(r => r.arm)).size, 4);
      for (let j = 1; j < 4; j++) pairs.add(group[j - 1].arm + '/' + group[j].arm);
    }
    assert.equal(pairs.size, 12);
  }
  assert.ok(rows.every(r => r.seed === 17));
  const wrong = mock();
  wrong[0].answer.field = 'radius';
  assert.throws(() => questions(wrong));
});

test('a missing parent artifact or stale parent digest blocks measurement', t => {
  const dir = directory(t);
  const trials = tools.map(tool => {
    const folder = join(dir, tool);
    mkdirSync(folder);
    const receipt = { name: tool, tool, edit: null, passed: true, exported: true, verified: true,
      readback: { model: { passed: true }, turn: { passed: true } } };
    for (const [name, type] of [[sourceNames[tool], 'source'], ['model.glb', 'rest'], ['turn.glb', 'turn'], ['film.mp4', 'mp4']]) {
      const value = type === 'source' ? source(tool) : name;
      writeFileSync(join(folder, name), value);
      receipt[type] = { bytes: Buffer.byteLength(value), sha256: hash(value) };
    }
    receipt.mp4.frames = 48;
    receipt.turn.motion = { samples: 48 };
    receipt.rest.triangles = receipt.turn.triangles = 324;
    return receipt;
  });
  save(join(dir, 'results.json'), { schema: 'riffglass.literal.parents/1', complete: true, freeze: {}, trials });
  assert.ok(parents(dir, {}).digest);
  assert.throws(() => parents(dir, { changed: true }));
  writeFileSync(join(dir, 'three', 'turn.glb'), 'edited');
  assert.throws(() => parents(dir, {}));
  rmSync(join(dir, 'three', 'turn.glb'));
  assert.throws(() => parents(dir, {}));
});

test('a crossed or collateral edit is rejected even with a visibly different film', () => {
  const parent = { tool: 'blender', parts: { pad_left: 'a', pad_right: 'b' }, framing: { rgb: '0' }, mp4: { decoded: '0' } };
  const changed = { tool: 'blender', edit: ['k', 0.20], framing: { rgb: '1' }, mp4: { decoded: '1' } };
  delta(parent, { ...changed, parts: { pad_left: 'c', pad_right: 'b' } });
  for (const parts of [{ pad_left: 'a', pad_right: 'c' }, { pad_left: 'c', pad_right: 'c' }, parent.parts]) {
    assert.throws(() => delta(parent, { ...changed, parts }));
  }
  assert.throws(() => delta(parent, { ...changed, parts: { pad_left: 'c', pad_right: 'b' }, mp4: parent.mp4 }));
});

test('a reservation survives process interruption and repeated resumes cannot generate again', async t => {
  const root = directory(t), input = inputFor(schedule()[0], book().requests);
  const f = filesAt(root, 0);
  mkdirSync(f.folder);
  save(f.input, input);
  save(f.started, { time: 1, seed: 17 });
  writeFileSync(f.stream, JSON.stringify({ text: '["?",null]', runtime: generated('').runtime }) + '\n{"partial"');
  let calls = 0;
  const never = { answer() { calls++; throw Error('charged twice'); } };
  const first = await turn(root, 0, input, never);
  assert.equal(first.decision.status, 'interrupted');
  assert.equal(first.answer.input, 41);
  assert.equal(first.answer.output, 7);
  assert.deepEqual(await turn(root, 0, input, never), first);
  assert.equal(calls, 0);
  await assert.rejects(turn(root, 0, { ...input, prompt: 'changed' }, never));
});

test('one mocked matrix preserves failures, all token debits and the no-source denominator', async t => {
  const root = directory(t), registry = book();
  const identity = manifest({ name: 'mock' }, 'parent', {}, registry);
  const report = { identity, complete: true, sessions: [{ wallMs: 4200 }], turns: [] };
  save(join(root, 'manifest.json'), identity);
  let calls = 0;
  for (const [i, row] of identity.schedule.entries()) {
    const input = inputFor(row, registry.requests);
    const q = registry.requests.find(r => r.id === row.task);
    assert.equal(hash(input.prompt), row.prompt.sha256);
    const session = {
      async answer(params, record) {
        assert.deepEqual(params, input);
        calls++;
        const wire = row.arm === 'three' && q.kind === 'paint' ? '["h","#111111"]' :
          row.arm === 'riffglass' && q.kind === 'blocked-pair' ? '["k",0.20]' :
          row.arm === 'unread' ? '["?",null]' : encode(q.expected);
        return emit(record, wire);
      },
    };
    const item = await turn(root, i, input, session);
    assert.deepEqual(await turn(root, i, input, session), item);
    report.turns.push(item);
  }
  assert.equal(calls, 32);
  save(join(root, 'results.json'), report);
  assert.deepEqual(checkedResults(root, identity, registry), report);
  const jobs = collect(registry.requests, [report]);
  assert.equal(jobs.length, 6 * 3 + 2);
  const trials = jobs.map(job => ({
    ...job, exported: true, verified: true, passed: !(job.tool === 'blender' && job.edit[0] === 'b'),
  }));
  const summary = summarize(report, registry.requests, trials);
  const [rg, three, blender, unread] = summary.scores;
  assert.equal(rg.edits.delivered, 6);
  assert.equal(rg.abstentions.correct, 1);
  assert.equal(rg.abstentions.falseAccepts, 1);
  assert.equal(three.edits.exported, 6);
  assert.equal(three.edits.correct, 5);
  assert.equal(three.edits.delivered, 5);
  assert.equal(blender.edits.correct, 6);
  assert.equal(blender.edits.delivered, 5);
  assert.equal(unread.edits.correct, 0);
  assert.equal(unread.edits.delivered, null);
  assert.equal(unread.abstentions.correct, 2);
  assert.equal(summary.cold.meters.input.observed, 41 * calls);
  assert.equal(summary.cold.meters.output.observed, 7 * calls);
  assert.equal(summary.cold.meters.calls.observed, 32);
  assert.equal(summary.cold.wallMs, 4200);
  const paused = summarize({ ...report, complete: false, turns: report.turns.slice(0, 4) }, registry.requests, trials);
  assert.ok(paused.scores.every(arm => arm.unattempted === 7));
  assert.equal(paused.cold.meters.input.perSecond, null);
  const stream = filesAt(root, 2).stream;
  writeFileSync(stream, '{"edited":true}\n');
  assert.throws(() => checkedResults(root, identity, registry));
});

test('same reply is safe to deduplicate per tool only. Published options never inspect executable answers', () => {
  const { requests } = book(), identity = { schedule: schedule() };
  const turns = identity.schedule.map((row, index) => {
    const q = requests.find(q => q.id === row.task);
    return { index, decision: decision(encode(q.expected)) };
  });
  const report = { identity, turns };
  assert.equal(collect(requests, [report, report]).length, 18);
  assert.equal(collect(requests, []).length, 18);
  const bad = structuredClone(report);
  bad.turns[0].decision.value = ['../../a', '#abcdef'];
  assert.throws(() => collect(requests, [bad]));
  const src = readFileSync(new URL('../benchmarks/authoring/literal/native.mjs', import.meta.url), 'utf8');
  assert.match(src, /--disable-autoexec/);
  assert.match(src, /join\(here, 'synth\.py'\)/);
  assert.match(src, /join\(here, 'synth\.mjs'\)/);
  assert.doesNotMatch(src, /\beval\(|new Function|shell:\s*true/);
});

test('study prompts and schedule are identical when only hidden answers change', () => {
  const registry = book(), changed = mock();
  changed[0].answer.value = '#831907';
  const other = questions(changed);
  for (const row of schedule()) assert.deepEqual(inputFor(row, registry.requests), inputFor(row, other));
  const baseline = manifest(null, 'trial', {}, registry);
  assert.deepEqual(baseline.schedule, manifest(null, 'trial', {}, { ...registry, requests: other }).schedule);
  assert.equal(baseline.limits.attempts, 1);
  assert.deepEqual(baseline.limits.seeds, [17]);
  assert.equal(baseline.schedule.length, 32);
});

test('missing input and corrupted committed response are never regenerated', async t => {
  const root = directory(t);
  const input = inputFor(schedule()[1], book().requests);
  let calls = 0;
  const session = { answer(_input, record) { calls++; return emit(record, '["?",null]'); } };
  const initial = await turn(root, 1, input, session);
  assert.equal(initial.decision.status, 'abstained');
  const f = filesAt(root, 1);
  rmSync(f.generation);
  await assert.rejects(turn(root, 1, input, session), /Missing generation/);
  rmSync(f.input);
  await assert.rejects(turn(root, 1, input, session));
  assert.equal(calls, 1);
});

test('budget and missing-meter setup failures retain a durable receipt', async t => {
  const root = directory(t);
  const input = inputFor(schedule()[0], book().requests);
  const setup = await turn(root, 0, input, { answer() { throw Error('setup failed'); } });
  assert.equal(setup.decision.status, 'error');
  assert.equal(setup.answer.calls, null);
  assert.equal(setup.answer.wallMs, null);
  const budget = await turn(root, 1, input, {
    answer(_input, record) {
      const header = { contextMs: 1, wrapper: 'Qwen', promptTokens: 6123 };
      record(header);
      return { ...generated(''), ...header, stop: 'input_limit', calls: 0, input: 0, output: 0,
        runtime: { usedInputTokens: 0, usedOutputTokens: 0 } };
    },
  });
  assert.equal(budget.decision.status, 'budget');
});

test('recovering a completed generation checks its original stream before writing a receipt', async t => {
  const root = directory(t);
  const input = inputFor(schedule()[0], book().requests);
  const { seed } = input, text = '["?",null]';
  const header = { contextMs: 4, promptTokens: 41, wrapper: 'Qwen' };
  const final = { ...generated(text), ...header, seed, wallMs: 20, promptSha256: hash(input.prompt) };
  const chunks = [header,
    { text: '["?"', inferenceMs: 6, runtime: { usedInputTokens: 40, usedOutputTokens: 2 } },
    { text: ',null]', inferenceMs: 9, runtime: final.runtime },
  ];
  const f = filesAt(root, 0);
  mkdirSync(f.folder);
  save(f.started, { seed, time: 1 });
  save(f.input, input);
  const stream = events => writeFileSync(f.stream, events.map(event => JSON.stringify(event) + '\n').join(''));
  stream(chunks);
  const recover = () => turn(root, 0, input, { answer() { assert.fail('reserved turn must not run'); } });
  for (const change of [
    { text: '["a",1]' }, { promptTokens: 40 }, { wrapper: 'wrong' }, { contextMs: 9 },
    { input: 99, runtime: { usedInputTokens: 98, usedOutputTokens: 7 } },
    { output: 6, runtime: { usedInputTokens: 40, usedOutputTokens: 6 } },
  ]) {
    save(f.generation, { ...final, ...change }, true);
    await assert.rejects(recover(), /stream/);
    assert.equal(existsSync(f.turn), false);
  }
  save(f.generation, final, true);
  for (const change of [
    { inferenceMs: 12 }, { runtime: { usedInputTokens: 40, usedOutputTokens: 17 } },
    { runtime: { usedInputTokens: -1, usedOutputTokens: 1 } },
  ]) {
    stream([header, { ...chunks[1], ...change }, chunks[2]]);
    await assert.rejects(recover(), /stream/);
    assert.equal(existsSync(f.turn), false);
  }
  stream(chunks);
  assert.deepEqual((await recover()).answer, final);
});
