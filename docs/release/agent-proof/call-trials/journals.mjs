// The independent seals printed by the frozen verifier bind the whole report,
// including every raw evidence hash. Never take extraction paths from the gzip.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync, gunzipSync } from 'node:zlib';

const here = dirname(fileURLToPath(import.meta.url));
const archive = join(here, 'journals.json.gz');
const hash = data => createHash('sha256').update(data).digest('hex');
const json = value => JSON.stringify(value, null, 2) + '\n';
const planSha256 = '572dd1efe12e8cccb20a4f1d1373c14785e209f9dfb2fdbfbe787ce93dbfc050';
const seals = {
  q15: '09b1ddb1c299fb47a5bd86d22a5dd03fe108c932aedd14173ee1d5b447eca802',
  q7: '6abf8568379b10aba8cee9c01a76e746f1a129044071f68a2e8f4d5aced16219',
};
const models = Object.keys(seals);
const turns = Array.from({ length: 12 }, (_, i) => 'turn-' + String(i + 1).padStart(2, '0'));
const headers = ['manifest.json', 'results.json'];
const records = ['input.json', 'stream.jsonl', 'answer.json', 'row.json'];
const files = [...headers, ...turns.flatMap(turn => records.map(name => turn + '/' + name))];
const paths = models.flatMap(model => files.map(file => model + '/' + file));

export function inspect(journals) {
  assert.deepEqual(Object.keys(journals).sort(), paths.toSorted(), 'Expected both complete 50-file runs.');
  return models.map(model => {
    const raw = file => journals[model + '/' + file];
    const result = JSON.parse(raw('results.json'));
    const { reportSha256, ...body } = result;
    assert.equal(reportSha256, seals[model]);
    assert.equal(hash(json(body)), reportSha256);
    assert.equal(raw('results.json'), json(result));
    assert.equal(raw('manifest.json'), json(result.identity));
    const { model: profile, ...plan } = result.identity;
    assert.equal(hash(json(plan)), planSha256);
    assert.equal(hash(readFileSync(join(here, 'PROTOCOL.md'))), plan.components['benchmarks/authoring/call-trials/PROTOCOL.md']);
    assert.equal(profile.name, 'Qwen2.5-Coder-' + (model === 'q15' ? '1.5B' : '7B') + '-Instruct');
    assert.equal(result.complete, true);
    assert.equal(result.rows.length, turns.length);
    for (const [i, turn] of turns.entries()) {
      const row = result.rows[i], { id, arm } = plan.schedule[i];
      assert.deepEqual([row.index, row.id, row.arm], [i, id, arm]);
      assert.equal(raw(turn + '/row.json'), json(row));
      for (const file of ['input.json', 'answer.json', 'stream.jsonl']) {
        assert.equal(hash(raw(turn + '/' + file)), row.evidence[file.split('.')[0]], model + '/' + turn + '/' + file);
      }
    }
    return result;
  });
}

export function tables(reports) {
  const rows = [
    '| Qwen | Feedback | Passed | Compiled | Input tokens | Output tokens |',
    '| --- | --- | ---: | ---: | ---: | ---: |',
  ];
  for (const { summary, identity } of reports) {
    for (const arm of ['generic', 'guided']) {
      const { passed, compiled, observedInput, observedOutput } = summary[arm];
      rows.push('| ' + [identity.model.name.split('-')[2], arm, passed + '/6', compiled + '/6', observedInput, observedOutput].join(' | ') + ' |');
    }
  }
  rows.push('', '| Case | 1.5B generic | 1.5B guided | 7B generic | 7B guided |', '| --- | --- | --- | --- | --- |');
  for (const id of new Set(reports[0].rows.map(row => row.id))) {
    const outcomes = reports.flatMap(report => ['generic', 'guided'].map(arm => {
      const { score } = report.rows.find(r => r.id === id && r.arm === arm);
      return score.code ?? score.status;
    }));
    rows.push('| ' + [id, ...outcomes].join(' | ') + ' |');
  }
  return rows.join('\n');
}

function pack(root) {
  const journals = {};
  for (const model of models) {
    const dir = join(root, model);
    for (const turn of ['', ...turns]) {
      const folder = join(dir, turn);
      assert.ok(lstatSync(folder).isDirectory());
      const expected = turn ? records : [...headers, ...turns];
      assert.deepEqual(readdirSync(folder).sort(), expected.toSorted(), 'Unexpected or missing evidence.');
    }
    for (const file of files) {
      const path = join(dir, file);
      assert.ok(lstatSync(path).isFile());
      const bytes = readFileSync(path);
      assert.ok(bytes.equals(Buffer.from(bytes.toString())), 'Expected lossless UTF-8.');
      journals[model + '/' + file] = bytes.toString();
    }
  }
  inspect(journals);
  writeFileSync(archive, gzipSync(JSON.stringify(journals), { level: 9 }), { flag: 'wx' });
}

export function readArchive() {
  return JSON.parse(gunzipSync(readFileSync(archive), { maxOutputLength: 8 * 1024 * 1024 }));
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  const [mode, directory, ...rest] = process.argv.slice(2);
  assert.ok(!mode || (['--pack', '--unpack'].includes(mode) && directory && !rest.length));
  if (mode === '--pack') pack(directory);
  const journals = readArchive(), reports = inspect(journals);
  if (mode === '--unpack') {
    mkdirSync(directory, { mode: 0o700 });
    for (const name of paths) {
      const path = join(directory, name);
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
      writeFileSync(path, journals[name], { flag: 'wx', mode: 0o600 });
    }
  }
  console.log(tables(reports));
}
