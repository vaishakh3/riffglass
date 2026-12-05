import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { openProject } from 'riffglass';
import { initializeProject } from '../src/templates.mjs';

const cli = fileURLToPath(new URL('../bin/riffglass.mjs', import.meta.url));
const run = (root, ...args) => spawnSync(process.execPath, [cli, ...args, '--project', root], { encoding: 'utf8' });
const glbJson = path => {
  const bytes = readFileSync(path);
  return JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)));
};

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-credits-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'asset');
  const project = openProject(root);
  const first = project.targets()[0];
  project.build(first.name);
  // A model from elsewhere: here, the template's own export under another name.
  copyFileSync(join(root, 'build', first.path), join(root, 'borrowed.glb'));
  writeFileSync(join(root, 'main.rg'), 'input borrowed: Mesh = meshFile("borrowed.glb")\nconst Own = box(1m, 1m, 1m)\nexport borrowed to "kit.glb"\nexport Own to "own.glb"\n');
  const manifest = JSON.parse(readFileSync(join(root, 'riffglass.json'), 'utf8'));
  const write = extra => writeFileSync(join(root, 'riffglass.json'), JSON.stringify({ ...manifest, ...extra }));
  write({});
  return { root, write };
}

test('credits lists outside files, and --check fails until each has a credit', t => {
  const { root, write } = fixture(t);
  let listed = run(root, 'credits', '--check');
  assert.equal(listed.status, 1, listed.stderr);
  assert.match(listed.stdout, /borrowed\.glb {2}\(borrowed\)\n {2}no credit/);
  assert.match(listed.stdout, /1 file\(s\) without a credit, 0 credit\(s\) for files not used\./);
  assert.equal(run(root, 'credits').status, 0);

  const credit = { title: 'Kit', author: 'B. Lender', license: 'CC-BY-4.0', source: 'https://example.org/kit' };
  write({ license: 'MIT', author: 'Asha Rao', credits: { 'borrowed.glb': credit, 'old.glb': { license: 'CC0-1.0' } } });
  listed = run(root, 'credits', '--check', '--json');
  assert.equal(listed.status, 1);
  const report = JSON.parse(listed.stdout);
  assert.deepEqual(report.files, [{ path: 'borrowed.glb', targets: ['borrowed'], credit }]);
  assert.deepEqual([report.license, report.author, report.uncredited, report.unused], ['MIT', 'Asha Rao', [], ['old.glb']]);

  write({ license: 'MIT', author: 'Asha Rao', credits: { 'borrowed.glb': credit } });
  listed = run(root, 'credits', '--check');
  assert.equal(listed.status, 0, listed.stdout);
  assert.match(listed.stdout, /Every outside file \(1\) has a credit\./);
});

test('a build writes the license and credits into its manifest and the GLB, and rebuilds when they change', t => {
  const { root, write } = fixture(t);
  assert.equal(openProject(root).build('borrowed').cached, false);
  assert.equal(glbJson(join(root, 'build/kit.glb')).asset.copyright, undefined);
  assert.equal(JSON.parse(readFileSync(join(root, 'build/kit.mesh.manifest.json'), 'utf8')).legal, undefined);

  const credit = { title: 'Kit', author: 'B. Lender', license: 'CC-BY-4.0' };
  write({ license: 'MIT', author: 'Asha Rao', credits: { 'borrowed.glb': credit } });
  const project = openProject(root);
  assert.equal(project.build('borrowed').cached, false);
  assert.equal(project.build('borrowed').cached, true);
  assert.equal(glbJson(join(root, 'build/kit.glb')).asset.copyright, 'Asha Rao, MIT. Uses Kit by B. Lender (CC-BY-4.0)');
  assert.deepEqual(JSON.parse(readFileSync(join(root, 'build/kit.mesh.manifest.json'), 'utf8')).legal,
    { license: 'MIT', author: 'Asha Rao', credits: [{ path: 'borrowed.glb', ...credit }] });
  // A target that does not use the file names only the project's own terms.
  project.build('Own');
  assert.equal(glbJson(join(root, 'build/own.glb')).asset.copyright, 'Asha Rao, MIT');
});

test('riffglass.json refuses a credit that is not one', t => {
  const { root, write } = fixture(t);
  for (const bad of [
    { license: 'MIT\nAll rights' }, { author: '' }, { author: 7 }, { credits: [] },
    { credits: { '../outside.glb': { license: 'MIT' } } }, { credits: { 'borrowed.glb': { title: 'Kit' } } },
    { credits: { 'borrowed.glb': { license: 'MIT', note: 'x' } } }, { credits: { 'borrowed.glb': { license: 'MIT', author: 'a\u0007b' } } },
  ]) {
    write(bad);
    assert.throws(() => openProject(root), error => error.code === 'RG403', JSON.stringify(bad));
  }
});

test('a film delivery names the project license in its manifest', t => {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-credits-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'motion');
  const path = join(root, 'riffglass.json');
  const film = () => { const project = openProject(root); return project.film(project.targets().find(target => target.kind === 'film').name); };
  assert.equal(film().deliver({ audioOnly: true }).reusedDelivery, false);
  writeFileSync(path, JSON.stringify({ ...JSON.parse(readFileSync(path, 'utf8')), license: 'CC-BY-SA-4.0' }));
  const delivered = film().deliver({ audioOnly: true });
  assert.equal(delivered.reusedDelivery, false);
  assert.deepEqual(JSON.parse(readFileSync(join(root, delivered.manifest), 'utf8')).legal, { license: 'CC-BY-SA-4.0' });
  assert.equal(film().deliver({ audioOnly: true }).reusedDelivery, true);
});

test('a delivered MP4 carries the copyright line', { skip: !process.env.RIFFGLASS_MEDIA_TEST && 'set RIFFGLASS_MEDIA_TEST' }, t => {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-credits-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'motion');
  const path = join(root, 'riffglass.json');
  writeFileSync(path, JSON.stringify({ ...JSON.parse(readFileSync(path, 'utf8')), license: 'CC-BY-4.0', author: 'Asha "Ash" Rao; = x' }));
  const project = openProject(root);
  const delivered = project.film(project.targets().find(target => target.kind === 'film').name).deliver({ size: '160x90' });
  const probe = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format_tags=copyright', '-of', 'json', join(root, delivered.output)], { encoding: 'utf8' });
  assert.equal(JSON.parse(probe.stdout).format.tags.copyright, 'Asha "Ash" Rao; = x, CC-BY-4.0');
});

test('a built game page names its credit in its head and rebuilds when the credit changes', t => {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-credits-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'game');
  const path = join(root, 'riffglass.json');
  const built = () => { const project = openProject(root); return project.build(project.targets().find(target => target.kind === 'game').name); };
  const first = built();
  assert.doesNotMatch(readFileSync(join(root, first.output), 'utf8'), /<meta name="copyright"|<details id="credits"/);
  writeFileSync(path, JSON.stringify({ ...JSON.parse(readFileSync(path, 'utf8')), license: 'MIT', author: 'A "<b>" & Co' }));
  const second = built();
  assert.equal(second.cached, false);
  assert.match(readFileSync(join(root, second.output), 'utf8'), /<meta name="copyright" content="A &#34;&#60;b&#62;&#34; &#38; Co, MIT">\n<title>/);
  // A player sees the same credit under the game.
  assert.match(readFileSync(join(root, second.output), 'utf8'), /<summary[^>]*>Credits<\/summary><ul[^>]*><li>A &#34;&#60;b&#62;&#34; &#38; Co, MIT<\/li><\/ul><\/details>\n<\/main>/);
  assert.equal(built().cached, true);
});

test('a delivered WAV carries the copyright line after its samples, which are unchanged', t => {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-credits-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initializeProject(root, 'motion');
  const path = join(root, 'riffglass.json');
  const manifest = JSON.parse(readFileSync(path, 'utf8'));
  const film = () => { const project = openProject(root); return project.film(project.targets().find(target => target.kind === 'film').name); };
  const plain = readFileSync(join(root, film().deliver({ audioOnly: true }).output));
  for (const author of ['Asha Rao', 'Åsha Rao']) {
    writeFileSync(path, JSON.stringify({ ...manifest, license: 'MIT', author }));
    const delivered = film().deliver({ audioOnly: true });
    assert.equal(delivered.reusedDelivery, false);
    const wav = readFileSync(join(root, delivered.output));
    assert.equal(wav.readUInt32LE(4), wav.length - 8);
    assert.equal(wav.length % 2, 0);
    const samples = wav.readUInt32LE(40);
    assert.deepEqual(wav.subarray(8, 44 + samples), plain.subarray(8));
    const list = wav.subarray(44 + samples);
    assert.equal(list.toString('latin1', 0, 4) + list.toString('latin1', 8, 16), 'LISTINFOICOP');
    assert.equal(list.readUInt32LE(4), list.length - 8);
    const text = list.subarray(20, 20 + list.readUInt32LE(16));
    assert.equal(text.toString('utf8'), `${author}, MIT\0`);
    if (process.env.RIFFGLASS_MEDIA_TEST) {
      const probe = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format_tags=copyright:format=duration', '-of', 'json', join(root, delivered.output)], { encoding: 'utf8' });
      assert.equal(JSON.parse(probe.stdout).format.tags.copyright, `${author}, MIT`);
    }
  }
});
