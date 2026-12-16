import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, posix } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { checkPack, reviewedPaths } from '../scripts/check-pack.mjs';

const root = join(import.meta.dirname, '..');
const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));

test('the package boundary lists files directly and keeps startup and reference data', () => {
  const files = reviewedPaths(manifest.files);
  for (const path of files) assert.ok(statSync(join(root, path)).isFile(), path);
  for (const name of ['asset', 'game', 'motion', 'stage', 'rover-rally']) {
    for (const leaf of ['main.rg', 'riffglass.json', 'riffglass.lock.json']) assert.ok(files.has(`templates/${name}/${leaf}`));
  }
  for (const path of [
    'bin/riffglass.mjs', 'src/api.mjs', 'src/api.d.ts', 'docs/author.md', 'docs/install.md',
    'docs/examples/breeze/README.md', 'docs/examples/breeze/south-wind.jpg',
    'docs/examples/zephyr/README.md', 'docs/examples/zephyr/title.jpg',
    'docs/examples/workshop/lib/finishes.rg', 'docs/examples/tools/to-obj.mjs',
    'docs/solstice-campaign.md', 'docs/examples/solstice.rg', 'docs/examples/solstice-campaign/create.mjs',
    'docs/examples/three-scene.mjs', 'docs/examples/three-tangents.mjs', 'SECURITY.md', 'THIRD_PARTY_NOTICES.md',
  ]) assert.ok(files.has(path), path);
  for (const pattern of ['src/*', 'docs/examples/**', '../secret', 'src/{x,*.mjs}', 'docs/{..,secret}']) {
    assert.throws(() => reviewedPaths([pattern]), /package/);
  }
});

test('README and installation links resolve inside the package or at the published repository path', () => {
  const files = reviewedPaths(manifest.files);
  const github = 'https://github.com/vaishakh3/riffglass';
  const raw = 'https://raw.githubusercontent.com/vaishakh3/riffglass/main/';
  const prefixes = [raw, github + '/blob/main/', github + '/tree/main/'];
  for (const page of ['README.md', 'docs/install.md', 'docs/examples/breeze/README.md', 'docs/examples/zephyr/README.md']) {
    const text = readFileSync(join(root, page), 'utf8');
    const links = text.matchAll(/(?:\]\(|\bsrc(?:set)?=")([^"\s)]+)/g);
    for (const [, link] of links) {
      const [url, anchor] = link.split('#');
      const hosted = prefixes.find(prefix => url.startsWith(prefix));
      if (url === 'https://nodejs.org/' || url === github) continue;
      const path = hosted ? url.slice(hosted.length) : posix.join(posix.dirname(page), url);
      if (!hosted) {
        const bundled = path.endsWith('/') ? [...files].some(file => file.startsWith(path)) : files.has(path);
        assert.ok(bundled, page + ' links to an unbundled path ' + link);
      }
      const item = statSync(join(root, path));
      assert.equal(item.isDirectory(), path.endsWith('/') || hosted === github + '/tree/main/', link);
      if (anchor && path.endsWith('.md')) {
        const headings = readFileSync(join(root, path), 'utf8').matchAll(/^#+ (.+)$/gm);
        const ids = [...headings].map(([, title]) => title.toLowerCase().replaceAll(' ', '-'));
        assert.ok(ids.includes(anchor), link);
      }
    }
  }
});

test('shipping a source module also ships its literal relative imports', () => {
  const files = reviewedPaths(manifest.files);
  // Catch a new source file omitted from the list even when the full checkout
  // still builds. Computed paths and generated desktop bundles need smoke tests.
  const imports = [
    /^\s*(?:import|export)\s+(?:[^'"`;]*?\sfrom\s+)?['"](\.{1,2}\/[^'"]+)['"]/gm,
    /\bimport\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*\)/g,
    /new URL\(['"](\.{1,2}\/[^'"]+)['"],\s*import\.meta\.url\)/g,
  ];
  for (const file of files) {
    if (!file.endsWith('.mjs')) continue;
    const source = readFileSync(join(root, file), 'utf8');
    for (const pattern of imports) {
      for (const [, path] of source.matchAll(pattern)) {
        if (path.endsWith('/')) continue;
        const target = posix.join(posix.dirname(file), path);
        assert.ok(files.has(target), `${file} requires ${target}`);
      }
    }
  }
});

test('the packaged generators include every input needed to create Breeze and Zephyr', async t => {
  const temp = mkdtempSync(join(tmpdir(), 'riffglass example kits '));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  // Copy only reviewed paths. Running in the checkout would mask missing
  // computed imports such as the individual Workshop modules.
  for (const file of reviewedPaths(manifest.files)) {
    if (!/^docs\/examples\/(breeze|zephyr|workshop)\//.test(file) || !/\.(mjs|rg|json)$/.test(file)) continue;
    mkdirSync(dirname(join(temp, file)), { recursive: true });
    copyFileSync(join(root, file), join(temp, file));
  }
  for (const name of ['Breeze', 'Zephyr']) {
    const kit = join(temp, 'docs', 'examples', name.toLowerCase(), 'create.mjs');
    const create = (await import(pathToFileURL(kit).href))['create' + name];
    const project = create(join(temp, name));
    for (const path of ['main.rg', 'riffglass.json', 'riffglass.lock.json', 'lib/fan.rg']) {
      assert.ok(statSync(join(project, path)).isFile(), name + ' ' + path);
    }
    assert.throws(() => create(project), { code: 'EEXIST' });
  }
});

test('npm leaves local projects and recordings out of the archive even without Git', { timeout: 120_000 }, t => {
  const temp = mkdtempSync(join(tmpdir(), 'riffglass-pack-'));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  function put(path, text = 'fixture') {
    const file = join(temp, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
  // Tiny stand-ins exercise npm's real packlist without copying large images
  // or putting unreviewed local files into a test archive.
  for (const path of reviewedPaths(manifest.files)) put(path);
  put('package.json', JSON.stringify(manifest));
  for (const path of [
    'src/private.mjs', 'src/devnotes/private.md', 'docs/local.md', 'bin/local.mjs',
    'templates/stage/private.rg', 'templates/game/riffglass.backup.json',
    'docs/examples/breeze/build/breeze.mp4', 'docs/examples/breeze/options.json',
    'docs/examples/zephyr/takes/post.take', 'docs/examples/zephyr/my-flight.json',
    'docs/examples/workshop/lib/private.rg', 'docs/examples/tidemark/takes/objects/run.replay.json',
    'docs/examples/tidemark/takes/private.take', 'docs/examples/tidemark/build/play/tidemark.html',
    'docs/examples/tidemark/controls.json', 'docs/examples/tidemark/local.rgsave',
    'docs/examples/tidemark/private.png', 'docs/examples/tidemark/personal.rgta',
  ]) put(path);
  checkPack(temp);
  // npm implicitly ships a root README sibling, even with an explicit files list.
  put('README.local.md');
  rmSync(join(temp, 'src/api.mjs'));
  assert.throws(() => checkPack(temp), error => {
    assert.match(error.message, /Unreviewed package file README\.local\.md/);
    assert.match(error.message, /Missing package file src\/api\.mjs/);
    return true;
  });
});
