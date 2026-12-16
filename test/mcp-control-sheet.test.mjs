import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { openProject } from 'riffglass';
import { createAgent } from '../src/mcp/server.mjs';
import { hash } from '../src/project.mjs';
import { initializeProject } from '../src/templates.mjs';

const palette = 'pub const tone: String = control("#005396", aliases = ["Body"], choices = [choice("Indigo", "#4255a1")])\n';
const entry = [
  'use "palette.rg"',
  'const width: Length = control(2m, min = 1m, max = 4m, step = 0.1m)',
  'const Plate = box(width, 0.1m, 1m).paint(tone)',
  'const Tray = box(1m, 1m, 1m).paint(tone)',
  'export Plate to "plate.glb"',
  'export Tray to "tray.glb"', '',
].join('\n');
const target = 'Plate', id = 'palette.rg#tone', value = '#4255a1';

function project(t) {
  const root = mkdtempSync(join(tmpdir(), 'mcp-sheet-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'asset');
  const put = (name, text) => writeFileSync(join(root, name), text);
  const read = name => readFileSync(join(root, name), 'utf8');
  put('main.rg', entry);
  put('palette.rg', palette);
  return { root, put, read, disk: () => readdirSync(root).sort().map(name => [name, read(name)]) };
}

async function connect(t, root, options) {
  const agent = createAgent(root, options);
  const [wire, transport] = InMemoryTransport.createLinkedPair();
  const server = serveStdio(agent.factory, { transport });
  const mode = options.authoring ? { pin: '2026-07-28' } : 'legacy';
  const client = new Client({ name: 'sheet-test', version: '1' }, { versionNegotiation: { mode } });
  t.after(async () => { await client.close(); await server.close(); await agent.close(); });
  await client.connect(wire);
  assert.equal(client.getNegotiatedProtocolVersion(), mode.pin ?? '2025-11-25');
  const tools = new Map((await client.listTools()).tools.map(tool => [tool.name.slice('riffglass_'.length), tool]));
  const call = (tool, args) => client.callTool({ name: 'riffglass_' + tool, arguments: args });
  const check = args => call('check', args ?? { target, sheet: true });
  return { check, tools, preview: args => call('control_preview', args), apply: args => call('control_apply', args) };
}

function data(reply) {
  assert.ok(reply.structuredContent?.ok, JSON.stringify(reply.content[0]));
  assert.deepEqual(JSON.parse(reply.content[0].text), reply.structuredContent);
  return reply.structuredContent.data;
}
function diagnostic(reply, code) {
  assert.ok(reply.isError);
  assert.equal(reply.structuredContent.data, undefined);
  assert.equal(reply.structuredContent.diagnostics[0].code, code);
}

const train = readFileSync(new URL('../docs/release/agent-proof/spatial/assets/recheck-t4a.rg', import.meta.url), 'utf8');

for (const authoring of [false, true]) {
  const mode = authoring ? 'focused' : 'standard';

  test(mode + ' MCP sheet requests stay opt-in and read-only by default', async t => {
    const { root, disk } = project(t), before = disk();
    const old = await connect(t, root, { authoring });
    const enabled = await connect(t, root, { authoring, controlSheet: true });
    assert.deepEqual([...enabled.tools.keys()], [...old.tools.keys()]);
    for (const [key, tool] of old.tools) {
      if (!['check', 'control_preview'].includes(key)) assert.deepEqual(enabled.tools.get(key), tool);
      else assert.ok(enabled.tools.get(key).annotations.readOnlyHint);
    }
    assert.ok(!enabled.tools.has('control_apply'));
    assert.equal(old.tools.get('check').inputSchema.properties.sheet, undefined);
    assert.equal(old.tools.get('control_preview').inputSchema.properties.request.type, 'string');
    assert.deepEqual(enabled.tools.get('check').inputSchema.properties.sheet.enum, [true, 'parts', 'placements']);
    assert.ok((await old.check()).isError);
    const result = await enabled.check();
    const sheet = data(result);
    assert.ok(Buffer.byteLength(result.content[0].text) <= 8192);
    assert.deepEqual(sheet, openProject(root).controlSheet(target));
    const request = { sheetRevision: sheet.sheetRevision, selection: [id, value] };
    assert.ok((await old.preview({ target, request })).isError);
    assert.deepEqual(data(await old.check({ target })), data(await enabled.check({ target })));
    const draft = data(await enabled.preview({ target, request }));
    assert.deepEqual(draft, data(await enabled.preview({ target, request: 'Set body to Indigo' })));
    assert.equal(draft.status, 'proposed');
    assert.deepEqual(draft.affectedTargets, ['Plate', 'Tray']);
    assert.equal(draft.apply.id, id);
    assert.equal(draft.apply.value, value);
    await assert.rejects(enabled.apply(draft.apply), /unknown tool|not found|not registered|unrecognized tool|does not exist/iu);
    const typed = { target, id, value, expectedSha256: draft.apply.expectedSha256 };
    assert.deepEqual(data(await old.preview(typed)), data(await enabled.preview(typed)));
    for (const change of [{ selection: null }, { selection: ['Body', value] }, { selection: [id, 'Indigo'] },
      { preserveTargets: ['Tray'] }, { preserveTargets: ['Missing'] }]) {
      const declined = data(await enabled.preview({ target, request: { ...request, ...change } }));
      assert.equal(declined.status, 'declined');
      assert.equal(declined.apply, undefined);
    }
    assert.deepEqual(disk(), before);
  });

  test(mode + ' MCP placements require opt-in and review a fitted model without writing', async t => {
    const { root, put, disk } = project(t);
    put('main.rg', train);
    const before = disk(), target = 'Model', args = { target, sheet: 'placements' };
    const old = await connect(t, root, { authoring, allowWrite: true });
    const reader = await connect(t, root, { authoring, controlSheet: true });
    assert.ok((await old.check(args)).isError);
    assert.ok(!reader.tools.has('control_apply'));
    const { sheetRevision, parts } = data(await reader.check(args));
    assert.deepEqual(parts, [
      { key: 'engine' }, { key: 'wagon', support: 'engine', side: 'back' },
      { key: 'stack', support: 'engine', side: 'above' }, { key: 'lamp', support: 'wagon', side: 'back' },
    ]);
    const request = { sheetRevision, child: 'lamp', support: 'engine', side: 'front' };
    assert.ok((await old.preview({ target, request })).isError);
    const result = await reader.preview({ target, request, frame: 0 });
    const draft = data(result);
    assert.equal(draft.status, 'proposed');
    assert.equal(result.content[1].mimeType, 'image/png');
    assert.ok(Buffer.byteLength(result.content[0].text) <= 8192);
    assert.deepEqual(draft.previous, { support: 'wagon', side: 'back' });
    assert.deepEqual(draft.affectedTargets, ['Model', 'Film']);
    assert.deepEqual(draft.edits.map(({ before, after }) => [before, after]),
      [['part_wagon', 'part_engine'], ['"back"', '"front"']]);
    assert.equal(draft.audit.eligible, true);
    assert.deepEqual(draft.audit.moved.map(p => p.key), ['lamp']);
    assert.ok(Math.abs(draft.audit.moved[0].delta[2] - 4 / 3) < 1e-12);
    assert.deepEqual(draft.audit.changed, []);
    assert.ok((await old.apply(draft.apply)).isError);
    for (const change of [{ child: 'wagon', side: 'above' }, { preserveTargets: ['Film'] }, { support: 'lamp' }]) {
      const refused = data(await reader.preview({ target, request: { ...request, ...change } }));
      assert.equal(refused.status, 'declined');
      assert.ok(refused.reason);
      assert.equal(refused.apply, undefined);
      if (change.child) assert.deepEqual(refused.audit.changed, ['engine', 'wagon', 'stack', 'lamp']);
    }
    for (const invalid of [{ sheetRevision, child: 'lamp', support: 'engine' }, { ...request, selection: null },
      { ...request, part: null }, { ...request, preserveTargets: ['Film', 'Film'] }]) {
      assert.ok((await reader.preview({ target, request: invalid })).isError);
    }
    assert.ok((await reader.preview({ target, request, id, value, expectedSha256: hash(train) })).isError);
    assert.deepEqual(disk(), before);
  });

  test(mode + ' MCP keeps a fitted lamp rigid only after reviewing the new overall height', async t => {
    const { root, put, read } = project(t);
    put('main.rg', train);
    const target = 'Model';
    const { check, preview, apply } = await connect(t, root, { authoring, controlSheet: true, allowWrite: true });
    const { sheetRevision } = data(await check({ target, sheet: 'placements' }));
    const request = { sheetRevision, move: 'Put the lamp below the engine.' };
    const relation = { sheetRevision, child: 'lamp', support: 'engine', side: 'below' };
    const original = data(await preview({ target, request }));
    assert.equal(original.status, 'declined');
    assert.ok(!original.apply && !original.edits);
    for (const keepPartSizes of [false, 'true', 1]) {
      assert.ok((await preview({ target, request: { ...request, keepPartSizes } })).isError);
    }
    const proposal = data(await preview({ target, request: { ...request, keepPartSizes: true } }));
    assert.equal(proposal.status, 'proposed');
    const { fit, apply: edit } = proposal;
    assert.deepEqual(edit.placement, { ...relation, keepPartSizes: true });
    assert.deepEqual(fit, { axis: 'height', before: 0.8, after: 1.06666666666667, declaration: 'Model' });
    assert.deepEqual(proposal.edits.map(e => e.after), ['part_engine', '"below"', fit.after + 'm']);
    assert.deepEqual(proposal.audit.changed, []);
    assert.deepEqual(proposal.audit.moved.map(p => p.key), ['lamp']);
    assert.deepEqual(data(await preview({ target, request: edit.placement })), proposal);
    const fixed = { ...request, keepPartSizes: true, preserveTargets: ['Film'] };
    assert.equal(data(await preview({ target, request: fixed })).status, 'declined');
    for (const change of [{ placement: relation }, { fit }, { placement: { ...edit.placement, fit } }]) {
      assert.ok((await apply({ ...edit, ...change })).isError);
    }
    assert.equal(read('main.rg'), train);
    assert.equal(data(await apply(edit)).applied, true);
    const expected = train.replace('place(part_wagon, "back")', 'place(part_engine, "below")')
      .replace('.fitSize(0.8m)', '.fitSize(1.06666666666667m)');
    assert.equal(read('main.rg'), expected);
    assert.ok((await apply(edit)).isError);
    assert.equal(read('main.rg'), expected);
  });

  test(mode + ' MCP placement apply binds the whole request, sources and both fingerprints', async t => {
    const { root, put, read } = project(t);
    // The write lease is durable even when a reviewed save is rejected.
    // Allow only released tickets, and compare every source byte separately.
    const disk = () => {
      const names = readdirSync(root).sort();
      if (names.includes('build')) {
        assert.deepEqual(readdirSync(join(root, 'build')), ['_mcp-jobs']);
        assert.deepEqual(readdirSync(join(root, 'build/_mcp-jobs')), ['lease']);
        const folder = 'build/_mcp-jobs/lease';
        for (const file of readdirSync(join(root, folder))) {
          assert.match(file, /^\d{20}\.json$/);
          const ticket = JSON.parse(read(join(folder, file)));
          assert.deepEqual([ticket.format, ticket.released], ['riffglass.lease/1', true]);
        }
      }
      return names.filter(name => name !== 'build').map(name => [name, read(name)]);
    };
    put('main.rg', train);
    const before = disk(), target = 'Model';
    const { check, preview, apply } = await connect(t, root, { authoring, controlSheet: true, allowWrite: true });
    const { sheetRevision } = data(await check({ target, sheet: 'placements' }));
    const { fingerprint } = data(await check({ target }));
    const request = { sheetRevision, child: 'lamp', support: 'engine', side: 'front' };
    const candidate = { target, request, fingerprint };
    const { apply: edit } = data(await preview(candidate));
    const named = { sheetRevision, move: "Move the lamp to the engine's front face." };
    const spoken = data(await preview({ ...candidate, request: named }));
    assert.deepEqual(spoken.apply, edit);
    const guarded = data(await preview({ target, request: { ...named, preserveTargets: ['Film'] } }));
    assert.equal(guarded.status, 'declined');
    assert.ok(!guarded.apply && !guarded.edits);
    assert.ok((await preview({ target, request: { ...named, ...request } })).isError);
    assert.ok((await apply({ ...edit, placement: named })).isError);
    const { revision, previewFingerprint } = edit;
    assert.deepEqual(edit, { target, placement: request, expectedSha256: hash(train), revision, fingerprint, previewFingerprint });
    assert.match(revision, /^[0-9a-f]{64}$/);
    assert.notEqual(previewFingerprint, fingerprint);
    const bad = '0'.repeat(64);
    assert.ok((await preview({ ...candidate, fingerprint: bad })).isError);
    for (const key of Object.keys(edit)) {
      const partial = { ...edit };
      delete partial[key];
      assert.ok((await apply(partial)).isError, key);
    }
    for (const change of [{ id, value }, { request }, { target: 'Film' }, { expectedSha256: bad }, { revision: bad },
      { fingerprint: bad }, { previewFingerprint: bad }, { placement: { ...request, preserveTargets: ['Film'] } },
      { placement: { ...request, side: 'right' } }, { edits: [] }]) {
      assert.ok((await apply({ ...edit, ...change })).isError, JSON.stringify(change));
    }
    assert.deepEqual(disk(), before);
    for (const extra of ['// comment only\n', 'const Other = part_lamp\nexport Other to "other.glb"\n']) {
      put('main.rg', train + '\n' + extra);
      const stale = disk();
      assert.equal(data(await check({ target })).fingerprint, fingerprint);
      assert.ok((await preview(candidate)).isError);
      assert.ok((await apply(edit)).isError);
      assert.deepEqual(disk(), stale);
    }
    // Dropping a valid preservation constraint leaves the rendered result unchanged.
    put('main.rg', train + '\nconst Spare = part_engine\nexport Spare to "spare.glb"\n');
    const current = disk(), sheet = data(await check({ target, sheet: 'placements' }));
    const bare = { ...request, sheetRevision: sheet.sheetRevision };
    const pinned = data(await preview({ target, request: { ...bare, preserveTargets: ['Spare'] } }));
    assert.equal(pinned.status, 'proposed');
    assert.ok((await apply({ ...pinned.apply, placement: bare })).isError);
    assert.deepEqual(disk(), current);
    put('main.rg', train);
    const expected = train.replace('place(part_wagon, "back")', 'place(part_engine, "front")');
    const saved = data(await apply(edit));
    assert.deepEqual([saved.target, saved.applied, saved.fingerprint, saved.sha256], [target, true, previewFingerprint, hash(expected)]);
    assert.equal(data(await check({ target })).fingerprint, previewFingerprint);
    assert.ok((await apply(edit)).isError);
    assert.deepEqual(disk(), before.map(([name, text]) => [name, name === 'main.rg' ? expected : text]));
  });

  test(mode + ' MCP sheet preview and apply pin aliases, consumers, target and literal', async t => {
    const { root, put, read } = project(t);
    const { check, preview, apply } = await connect(t, root, { authoring, controlSheet: true, allowWrite: true });
    const { sheetRevision } = data(await check());
    const { fingerprint } = data(await check({ target }));
    const request = { sheetRevision, selection: ['main.rg#width', 2.5], preserveTargets: ['Tray'] };
    const candidate = { target, request, fingerprint };
    const png = await preview({ ...candidate, frame: 0 });
    const draft = data(png);
    assert.equal(png.content[1].mimeType, 'image/png');
    assert.equal(draft.patch.after, '2.5m');
    assert.deepEqual(draft.affectedTargets, ['Plate']);
    assert.equal(draft.apply.fingerprint, fingerprint);
    assert.notEqual(draft.apply.revision, sheetRevision);
    diagnostic(await preview({ target: 'Tray', request }), 'RG411');
    diagnostic(await preview({ ...candidate, fingerprint: '0'.repeat(64) }), 'RG426');
    for (const fields of [candidate, { ...draft.apply, request }, { ...draft.apply, sheetRevision }]) assert.ok((await apply(fields)).isError);
    diagnostic(await apply({ ...draft.apply, value: 3 }), 'RG411');
    diagnostic(await apply({ ...draft.apply, previewFingerprint: fingerprint }), 'RG426');
    for (const [path, stale, original] of [['palette.rg', palette.replace('Body', 'Coat'), palette],
      ['main.rg', entry + 'const Panel = Plate\nexport Panel to "panel.glb"\n', entry]]) {
      put(path, stale);
      assert.equal(data(await check({ target })).fingerprint, fingerprint);
      diagnostic(await preview(candidate), 'RG411');
      diagnostic(await apply(draft.apply), 'RG411');
      assert.equal(read(path), stale);
      put(path, original);
    }
    assert.equal(read('main.rg'), entry);
    const saved = data(await apply(draft.apply));
    assert.ok(saved.applied);
    assert.equal(saved.fingerprint, draft.apply.previewFingerprint);
    assert.equal(read('main.rg'), entry.replace('control(2m,', 'control(2.5m,'));
    assert.equal(read('palette.rg'), palette);
    diagnostic(await preview(candidate), 'RG411');
  });
}

test('MCP rejects malformed or conflicting sheet arguments without an edit', async t => {
  const { root, disk } = project(t), before = disk();
  const { check, preview } = await connect(t, root, { authoring: true, controlSheet: true, allowWrite: true });
  const { sheetRevision } = data(await check());
  const request = { sheetRevision, selection: [id, value] };
  for (const extra of [{ detail: false }, { controls: '' }, { limit: 1 }, { offset: 0 }, { fingerprint: sheetRevision }]) {
    diagnostic(await check({ target, sheet: true, ...extra }), 'RG429');
  }
  diagnostic(await check({ sheet: true }), 'RG429');
  for (const sheet of [false, 1, [], 'true']) assert.ok((await check({ target, sheet })).isError);
  for (const selection of [[], [id], [id, value, value], [1, 2], [id, null], [id, {}], [id, []],
    ['x'.repeat(513), value], [id, 'x'.repeat(4097)], { id, value }, [request.selection, request.selection]]) {
    assert.ok((await preview({ target, request: { ...request, selection } })).isError);
  }
  for (const invalid of [{ sheetRevision }, { selection: null }, { ...request, sheetRevision: 'wrong' },
    { ...request, extra: true }, { ...request, ['__proto__']: { unsafe: true } }, { ...request, preserveTargets: ['Tray', 'Tray'] },
    { ...request, preserveTargets: Array.from({ length: 33 }, (_, i) => 'A' + i) },
    { ...request, preserveTargets: ['bad/target'] }, ['First request', 'Second request']]) {
    assert.ok((await preview({ target, request: invalid })).isError);
  }
  assert.equal(data(await preview({ target, request: JSON.stringify(request) })).status, 'declined');
  for (const extra of [{ id }, { value }, { expectedSha256: sheetRevision }, { sheetRevision }, { apply: true }]) {
    assert.ok((await preview({ target, request, ...extra })).isError);
  }
  assert.deepEqual(disk(), before);
});

test('MCP sheets and typed preview text fit the escaped UTF-8 budget or decline in full', async t => {
  const { root, put, disk } = project(t);
  const film = title => 'const title: String = control("' + title + '")\nvideo Title { sequence [card(title, "world", 1s)] }\nexport Title to "title.mp4"\n';
  const { check, preview } = await connect(t, root, { authoring: true, controlSheet: true });
  const args = { target: 'Title', sheet: true };
  put('main.rg', film('猫'.repeat(2800)));
  diagnostic(await check(args), 'RG429');
  const page = data(await check({ target: 'Title', controls: 'title' }));
  assert.equal(page.controls[0].valueOmitted, true);
  put('main.rg', film('猫'.repeat(2500)));
  const result = await check(args);
  assert.ok(Buffer.byteLength(result.content[0].text) <= 8192);
  const { sheetRevision } = data(result), before = disk();
  diagnostic(await preview({ target: 'Title', request: { sheetRevision, selection: ['main.rg#title', '猫'.repeat(2800)] } }), 'RG429');
  assert.deepEqual(disk(), before);
});

test('sheets fit the MCP identifier contract and cap shared export metadata', async t => {
  const { root, put } = project(t);
  const { check } = await connect(t, root, { controlSheet: true });
  const width = 'x'.repeat(505);
  put('main.rg', entry.replaceAll('width', width));
  assert.equal(openProject(root).controlSheet(target).rows.find(([key]) => key.startsWith('main.rg#'))[0].length, 513);
  diagnostic(await check(), 'RG429');
  const panels = Array.from({ length: 64 }, (_, i) => {
    const name = 'Panel' + 'X'.repeat(86) + i;
    return 'const ' + name + ' = Plate\nexport ' + name + ' to "panel' + i + '.glb"\n';
  });
  put('main.rg', entry + panels.join(''));
  assert.equal(openProject(root).controlSheet(target).rows.find(([key]) => key === id)[3].also.length, 65);
  diagnostic(await check(), 'RG429');
});

test('a sheet reads source metadata even when the current target cannot render', async t => {
  const { root, put } = project(t);
  put('palette.rg', palette.replace('#005396', 'invalid'));
  const { check } = await connect(t, root, { controlSheet: true });
  assert.ok((await check({ target })).isError);
  assert.equal(data(await check()).rows.find(([key]) => key === id)[2], 'invalid');
});
