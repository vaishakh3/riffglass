// Read only trusted local source from the exact frozen checkout when supplied.
// No inference, scene evaluation, external programs or acceptance rescoring.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export const digest = b => createHash('sha256').update(b).digest('hex');
export const json = obj => JSON.stringify(obj, null, 2) + '\n';
const parse = file => JSON.parse(readFileSync(new URL('../../../../benchmarks/authoring/' + file, import.meta.url)));
const { contract } = parse('briefs.json');
const catalog = parse('transfer/briefs.json');
const brief = id => [...catalog.simple, ...catalog.revisions].find(x => x.id === id)?.brief;

export async function frozenEngine(dir, reference) {
  if (!dir) return null;
  for (const [file, hash] of Object.entries({ ...reference.files, 'package-lock.json': reference.versions.lockSha256 })) {
    assert.equal(digest(readFileSync(join(dir, file))), hash, 'Wrong frozen checkout at ' + file);
  }
  const { spatial } = await import(pathToFileURL(join(dir, 'benchmarks/authoring/spatial.mjs')));
  const { composeModel } = await import(pathToFileURL(join(dir, 'src/model-plan.mjs')));
  const fingerprint = fn => digest(fn.toString());
  const arms = spatial.modes.map(({ id, system, grammar, lower }) =>
    ({ id, system, grammar: { functionSha256: fingerprint(grammar) }, lowerSha256: fingerprint(lower) }));
  const protocol = { id: spatial.id, metadata: spatial.metadata, arms, functionSha256: fingerprint(spatial.prompt) };
  return { spatial, composeModel, protocol };
}

export function replay(c, index, parent, journal, engine) {
  const a = c.attempts[index], prev = c.attempts[index-1];
  const parse = file => JSON.parse(journal(file + '.json'));
  const input = parse('input'), generation = parse('generation'), proposal = parse('proposal');
  assert.equal(journal('response.txt'), a.text);
  const { evidence, check, elapsedMs, recovered, preflightMs, ...data } = a;
  assert.deepEqual(proposal, { ...data, preflightMs: proposal.preflightMs, ...(proposal.check && { check }) });
  const { lowerMs, metadata, plan, check: proposalCheck, preflightMs: beforeSave, ...raw } = proposal;
  const { check: generationCheck, ...generated } = generation;
  assert.deepEqual(raw, generated);
  if (generationCheck) assert.deepEqual(proposalCheck, generationCheck);
  else if (proposalCheck) assert.equal(check.failure.stage, 'lower');
  assert.ok(beforeSave >= (prev?.elapsedMs ?? 0) + generation.generationMs);
  assert.ok(preflightMs <= elapsedMs && preflightMs >= (prev?.elapsedMs ?? 0));
  const reserved = parse('reserved');
  assert.ok(Number.isSafeInteger(reserved.started) && reserved.seed === 17);
  const chunks = journal('stream.jsonl').split('\n').slice(0, -1).map(s => JSON.parse(s));
  assert.deepEqual(chunks.shift(), { contextMs: a.contextMs, promptTokens: a.promptTokens, wrapper: a.wrapper });
  assert.equal(chunks.map(chunk => chunk.text).join(''), a.text);
  if (a.incompleteMeter) {
    assert.deepEqual([recovered, a.stop, check.failure.stage], [true, 'interrupted', 'interrupted']);
    if (!chunks.length) assert.deepEqual([a.calls, a.input, a.output], [null, null, null]);
  } else {
    assert.equal(a.promptSha256, digest(input.prompt));
    assert.equal(a.grammarSha256, digest(input.grammar));
  }
  if (chunks.length) {
    assert.deepEqual(chunks.at(-1).runtime, a.runtime);
    assert.ok(chunks.at(-1).inferenceMs <= a.inferenceMs);
  }
  const ctx = { task: c.task, brief: brief(c.task), contract, track: c.track, variant: c.variant,
    seed: 17, mode: c.mode, attempt: index + 1, parentBrief: brief(c.parent), parent, previous: prev };
  assert.ok(input.prompt.includes('Request: ' + ctx.brief));
  if (prev) {
    assert.ok(input.prompt.includes('Previous answer: ' + prev.text));
    assert.ok(input.prompt.includes('Checker feedback: ' + JSON.stringify(prev.check.errors)));
  }
  if (parent) assert.ok(input.prompt.includes('Original request: ' + ctx.parentBrief));
  if (engine) {
    const { spatial, composeModel } = engine, mode = spatial.modes.find(m => m.id === c.mode);
    assert.equal(journal('input.json'), json({ system: mode.system, prompt: spatial.prompt(ctx), grammar: mode.grammar(ctx) }));
    if (!generation.check) {
      const lower = () => mode.lower({ ...ctx, text: a.text });
      if (proposalCheck) assert.throws(lower, error => error.message.slice(0, 500) === check.failure.reason);
      else assert.deepEqual(lower(), { plan, metadata });
      if (check.source) {
        const source = composeModel(plan);
        assert.deepEqual(check.source, { bytes: Buffer.byteLength(source), sha256: digest(source) });
      }
    }
  }
  if (proposalCheck) {
    assert.equal(a.plan, undefined);
    assert.equal(evidence['checking.json'], undefined);
    return;
  }
  const request = { task: c.task, mode: 'plan', text: JSON.stringify(plan), parent: parent?.check };
  assert.equal(parse('checking').sha256, digest(json(request)));
  assert.deepEqual(parse('check'), check);
  const timing = journal('timing.jsonl').trim().split('\n').map(line => JSON.parse(line));
  assert.equal(timing.at(-1).name, 'project');
  assert.equal(Math.round(timing.at(-1).cpuMs), check.nodeCpuMs);
  if (check.passed) {
    assert.deepEqual(timing.slice(0,-1).map(t => t.name), ['ffmpeg','probe','decode-video','decode-audio']);
    assert.ok(timing.slice(0,-1).every(t => t.status === 0));
    assert.equal(Math.round(timing[0].elapsedMs), check.ms.ffmpeg);
  }
}
