// Separate real, unedited replies from targeted one-error regressions.
// No model, rendering, source write or automatic retry.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const repo = resolve(import.meta.dirname, '../..');
const engine = process.argv[2] ? resolve(process.argv[2]) : repo;
const { projectService } = await import(pathToFileURL(join(engine, 'src/mcp/project-service.mjs')));
const { core, loadProject } = await import(pathToFileURL(join(engine, 'src/project.mjs')));
const root = join(engine, 'templates/asset');
const project = projectService(root);
const path = 'main.rg';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');

function inspect(name, text, validate) {
  const { diagnostic, fixes } = project.fixes({ path, text });
  const checked = [];
  for (const fix of fixes) {
    assert.equal(fix.path, path);
    const lines = text.split('\n');
    const line = lines[fix.line - 1];
    lines[fix.line - 1] = line.slice(0, fix.column - 1) + fix.replacement + line.slice(fix.column - 1 + fix.length);
    const edited = lines.join('\n');
    if (project.fixes({ path, text: edited }).diagnostic) continue;
    validate?.(edited);
    checked.push(fix.title);
  }
  return { name, code: diagnostic?.code, compiled: !diagnostic, message: diagnostic?.message,
    suggestion: diagnostic?.context?.suggestion, offered: fixes.length, checked };
}

function counts(rows) {
  const count = test => rows.filter(test).length;
  return { count: rows.length, compiled: count(r => r.compiled), guided: count(r => r.suggestion),
    offered: count(r => r.offered), oneStep: count(r => r.checked.length), rows };
}

// Strip a complete fenced block only. Include the unclosed reply unchanged.
// Repeated second attempts do not count as independent scripts.
const bytes = readFileSync(join(repo, 'docs/release/agent-proof/pilot-1.json'));
assert.equal(sha(bytes), '4e5e86f2d8bd9e7902710a939d82fbb2d53da11ec5c30342f9b46f48df36efd3');
const archived = JSON.parse(bytes).cases.filter(c => c.mode === 'direct').map(({ task, seed, attempts }) => {
  const [first, retry] = attempts;
  assert.equal(first.text, retry.text);
  const fence = '```riffglass\n';
  const text = first.text.startsWith(fence) && first.text.endsWith('\n```') ? first.text.slice(fence.length, -4) : first.text;
  assert.equal(sha(text), first.check.source.sha256);
  assert.equal(sha(text), retry.check.source.sha256);
  return inspect(task + '-' + seed, text);
});
assert.equal(archived.length, 9);

const valid = `fn tile(span: Length) -> Mesh {
    let raw = box(width = span, height = 1m, depth = 0.2m)
    return raw.paint(hex = "#ecbe79")
}
const Panel = tile(span = 1.5m)
export Panel to "panel.glb"
video Spin { sequence [Panel.turntable(duration = 2s, yaw = 360deg)] }
export Spin to "spin.mp4" at 24fps`;

function validate(text) {
  assert.equal(text, valid);
  const p = loadProject(root, new Map(), { overlay: new Map([[path, text]]) });
  const mesh = p.plan(p.target('Panel')).value;
  const { value, fps } = p.plan(p.target('Spin'));
  const film = core.timeline(value);
  assert.equal(core.show(fps), '24');
  assert.equal(core.show(film.duration), '2');
  for (const frame of [0, 12, 24, 36]) {
    const [object] = film.sample(core.frameTime(frame, fps)).objects;
    assert.deepEqual(object.mesh, mesh);
    assert.ok(Math.abs(object.yaw - frame * 7.5) < 1e-6);
  }
}
validate(valid);
const defects = {
  local: ['let raw', 'const raw'],
  primitive: ['width = span, height = 1m, depth = ', 'width:span, height:1m, depth:'],
  paint: ['hex = ', 'hex:'],
  userFunction: ['span = ', 'span:'],
  turntable: ['duration = 2s, yaw = ', 'duration:2s, yaw:'],
};
const isolated = Object.entries(defects).map(([key, [from, to]]) => inspect(key, valid.replace(from, to), validate));
const withheld = ['span:Length = 1.5m', 'span:Time = 1.5m', 'spna:1.5m', 'span:2s', 'span:1.5m, span:1m']
  .map(input => inspect(input, valid.replace('span = 1.5m', input)));
assert.ok(withheld.every(row => row.code && !row.offered));
console.log(JSON.stringify({ archiveSha256: sha(bytes), archived: counts(archived), isolated: counts(isolated),
  withheld: counts(withheld) }, null, 2));
