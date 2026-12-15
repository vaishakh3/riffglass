import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { composeModel } from '../src/api.mjs';
import { controlPage } from '../src/mcp/authoring.mjs';
import { bundle, installPackages } from '../src/packages.mjs';
import { hash } from '../src/project.mjs';

const cli = fileURLToPath(new URL('../bin/riffglass.mjs', import.meta.url));
const modern = '2026-07-28';
const legacy = '2025-11-25';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-controls-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const file of ['riffglass.json', 'riffglass.lock.json']) {
    copyFileSync(new URL('../templates/asset/' + file, import.meta.url), join(root, file));
  }
  return {
    root,
    put(name, text) {
      const file = join(root, name);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, text);
    },
    read: name => readFileSync(join(root, name), 'utf8'),
  };
}

async function connect(root, protocol, ...flags) {
  const transport = new StdioClientTransport({ command: process.execPath, stderr: 'pipe', env: { TMPDIR: tmpdir() },
    args: [cli, 'mcp', '--project', root, ...flags] });
  const mode = protocol === legacy ? 'legacy' : { pin: protocol };
  const client = new Client({ name: 'control-test', version: '1' }, { versionNegotiation: { mode } });
  await client.connect(transport);
  assert.equal(client.getNegotiatedProtocolVersion(), protocol);
  const call = (args, name = 'check') => client.callTool({ name: 'riffglass_' + name, arguments: args });
  async function check(args) {
    const result = await call(args);
    const { ok, data } = result.structuredContent;
    assert.ok(ok, JSON.stringify(result.structuredContent.diagnostics));
    assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
    return data;
  }
  return { client, call, check };
}

function diagnostic(result, code) {
  assert.ok(result.isError);
  assert.equal(result.structuredContent.data, undefined);
  assert.equal(result.structuredContent.diagnostics[0].code, code);
}

for (const protocol of [legacy, modern]) {
  test(protocol + ' focused check can page past the 32nd Desk control and apply only the pinned duration', async t => {
    const { root, put, read } = fixture(t);
    const source = composeModel(JSON.parse(readFileSync(new URL('../docs/examples/desk.json', import.meta.url))));
    put('main.rg', source);
    const { client, check, call } = await connect(root, protocol, '--authoring', '--allow-write');
    try {
      const target = 'Film';
      const brief = await check({ target });
      assert.equal(brief.controls.length, 32);
      assert.equal(brief.controlsTotal, 37);
      const all = await check({ target, detail: true });
      assert.equal(all.controls.length, 37);
      const { fingerprint } = brief;
      const page = await check({ target, controls: '' });
      assert.equal(page.nextOffset, 16);
      const tail = await check({ target, offset: page.nextOffset, limit: 32, fingerprint });
      assert.equal(tail.nextOffset, undefined);
      assert.deepEqual([...page.controls, ...tail.controls].map(c => c.id), all.controls.map(c => c.id));
      const found = await check({ target, controls: '#Dura', fingerprint });
      assert.equal(found.controlsTotal, 1);
      assert.deepEqual(found.controls, [{ id: 'main.rg#duration', type: 'Time', unit: 's',
        min: 0.1, max: 60, step: 0.01, value: 4, path: 'main.rg' }]);
      assert.equal(found.fingerprint, fingerprint);
      const expectedSha256 = found.revisions['main.rg'];
      assert.equal(expectedSha256, hash(source));
      const edit = { target, fingerprint, id: found.controls[0].id, value: 5, expectedSha256 };
      const draft = (await call(edit, 'control_preview')).structuredContent.data;
      assert.equal(draft.applied, false);
      assert.equal(read('main.rg'), source);
      const applied = (await call(edit, 'control_apply')).structuredContent.data;
      assert.equal(applied.applied, true);
      assert.equal(applied.fingerprint, draft.fingerprint);
      assert.equal(applied.sha256, draft.sha256);
      assert.equal(read('main.rg'), source.replace('control(4s,', 'control(5s,'));
      diagnostic(await call({ target, controls: 'duration', fingerprint }), 'RG426');
      diagnostic(await call(edit, 'control_apply'), 'RG426');
      diagnostic(await call({ ...edit, fingerprint: applied.fingerprint }, 'control_apply'), 'RG411');
      const fresh = await check({ target, controls: 'duration' });
      assert.equal(fresh.controls[0].value, 5);
      assert.equal(fresh.revisions['main.rg'], hash(read('main.rg')));
      assert.equal(fresh.fingerprint, applied.fingerprint);
    } finally { await client.close(); }
  });
}

test('focused discovery sees only reachable matches and their exact module revisions', async t => {
  const { root, read, put } = fixture(t);
  put('riffglass.package.json', JSON.stringify({ format: 1, name: 'kit', version: '1.0.0', license: 'MIT', entry: 'palette.rg' }));
  const swatch = (name, color) => `const tint: String = control("${color}", label = "Enamel", description = "Hidden note")
pub const ${name} = box(1m, 1m, 1m).paint(tint)
`;
  put('palette.rg', swatch('locked', '#faa920'));
  const pkg = bundle(root);
  put('riffglass.json', JSON.stringify({ ...JSON.parse(read('riffglass.json')), dependencies: { kit: pkg.output } }));
  installPackages(root);
  put('one/palette.rg', swatch('left', '#003344'));
  put('two/palette.rg', swatch('right', '#004455'));
  put('private.rg', swatch('unused', '#220066'));
  put('main.rg', `use "one/palette.rg"
use "two/palette.rg"
use "private.rg"
use "@kit"
const Plates = merge([left, right, locked])
const Blank = box(1m, 1m, 1m)
export Plates to "plates.glb"
export Blank to "blank.glb"
export unused to "unused.glb"
`);
  const { client, check, call } = await connect(root, modern, '--authoring');
  try {
    assert.ok(!(await client.listTools()).tools.some(t => t.name === 'riffglass_control_apply'));
    const target = 'Plates';
    const page = await check({ target, controls: 'nameL' });
    assert.equal(page.controlsTotal, 3);
    assert.deepEqual(page.controls.map(c => c.id), ['one/palette.rg#tint', 'two/palette.rg#tint', '@kit/palette.rg#tint']);
    assert.ok(page.controls.every(c => c.label === 'Enamel'));
    assert.doesNotMatch(JSON.stringify(page), /private|220066|Hidden note|declarations|asset|sha256/);
    const locked = page.controls[2];
    assert.equal(locked.readOnly, true);
    diagnostic(await call({ target, id: locked.id, expectedSha256: page.revisions[locked.path], value: '#ffaabb' }, 'control_preview'), 'RG429');
    const single = await check({ target, controls: 'two/palette.rg#ti' });
    assert.deepEqual(single.controls, [page.controls[1]]);
    assert.deepEqual(single.revisions, { 'two/palette.rg': hash(read('two/palette.rg')) });
    const old = single.revisions['two/palette.rg'];
    put('two/palette.rg', '// Editorial note\n' + read('two/palette.rg'));
    const latest = await check({ target, controls: 'tint', fingerprint: page.fingerprint, offset: 1, limit: 1 });
    assert.notEqual(latest.revisions['two/palette.rg'], old);
    assert.deepEqual(latest.revisions, { 'two/palette.rg': hash(read('two/palette.rg')) });
    diagnostic(await call({ target, id: latest.controls[0].id, fingerprint: page.fingerprint,
      expectedSha256: old, value: '#ffaabb' }, 'control_preview'), 'RG411');
    for (const controls of ['.*', '../private.rg', 'Hidden note', '#003344', 'unreachable']) {
      const none = await check({ target, controls });
      assert.deepEqual(none, { target, fingerprint: page.fingerprint, controls: [], controlsTotal: 0, revisions: {} });
    }
    assert.equal((await check({ target: 'Blank', controls: '' })).controlsTotal, 0);
    assert.deepEqual((await check({ target, offset: 256000 })).revisions, {});
    diagnostic(await call({ controls: '' }), 'RG429');
    diagnostic(await call({ target, controls: 'x', detail: true }), 'RG429');
    diagnostic(await call({ target: 'Missing', controls: 'tint' }), 'RG404');
    for (const bad of [{ controls: 'x'.repeat(513) }, { controls: {} }, { offset: -1 }, { offset: 256001 },
      { offset: 1.5 }, { limit: 0 }, { limit: 33 }, { selector: 'tint' }, { fingerprint: 'stale' }]) {
      assert.ok((await call({ target, ...bad })).isError);
    }
  } finally { await client.close(); }
  const full = await connect(root, legacy);
  try {
    const schema = (await full.client.listTools()).tools.find(t => t.name === 'riffglass_check').inputSchema;
    assert.deepEqual(Object.keys(schema.properties), ['target']);
    assert.ok((await full.call({ target: 'Blank', controls: '' })).isError);
  } finally { await full.client.close(); }
});

test('page budget includes escaped values, source hashes and continuation even across a module boundary', () => {
  const controls = Array.from({ length: 55 }, (_, n) => {
    const path = 'palette' + Math.floor(n / 2) + '.rg';
    const label = 'ink' + n;
    return { path, id: path + '#' + label, type: 'String', label, sha256: hash(path),
      value: n === 13 ? '色'.repeat(4096) : '"\\'.repeat(140) };
  });
  const check = { target: 'Tiles', fingerprint: hash('target'), controls };
  const ids = [];
  do {
    const page = controlPage(check, { offset: ids.length, limit: 32 });
    assert.ok(Buffer.byteLength(JSON.stringify({ ok: true, diagnostics: [], data: page })) <= 8192);
    assert.equal(page.controlsTotal, controls.length);
    assert.ok(page.controls.length && page.controls.length < 32);
    const slice = controls.slice(ids.length, ids.length + page.controls.length);
    assert.deepEqual(page.revisions, Object.fromEntries(slice.map(r => [r.path, r.sha256])));
    for (const row of page.controls) {
      if (row.id.endsWith('#ink13')) {
        assert.equal(row.valueOmitted, true);
        assert.equal(row.value, undefined);
      } else assert.equal(row.value, controls[ids.length].value);
      ids.push(row.id);
    }
    assert.equal(page.nextOffset, ids.length === controls.length ? undefined : ids.length);
  } while (ids.length < controls.length);
  assert.deepEqual(ids, controls.map(c => c.id));
});
