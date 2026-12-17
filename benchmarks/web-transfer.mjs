// node --expose-gc benchmarks/web-transfer.mjs BASE_CHECKOUT NEW_CHECKOUT [Aphelion ...]
// Trusted local checkouts only. Compile the same games as jobs.build without
// writing build outputs. Measure one game at a time from each SDK.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';

const games = ['Aphelion', 'Carillon', 'Tidemark', 'Tidelands', 'Pelagic', 'Rimepost', 'Zephyr'];
const controls = ['DockingBay', 'DockingBayLit', 'Switchyard'];
const bytes = Buffer.byteLength;
const sha = data => createHash('sha256').update(data).digest('hex');
const literal = value => JSON.stringify(value).replaceAll('<', '\\u003c');
function between(source, prefix, suffix) {
  const from = source.indexOf(prefix), start = from + prefix.length, end = source.indexOf(suffix, start);
  assert.ok(from >= 0 && end > start, 'Unrecognized standalone page layout. Update byte accounting.');
  return source.slice(start, end);
}

// Read the shipped payload, including maps embedded only in models. Check
// the bytes a renderer uploads as well as all rest, animation and seam data.
async function assets(script, plan, core, { openGameAssets, openImages }) {
  const meshes = (plan.player ?? plan).meshes;
  let packed = { images: [], named: [], data: { models: [] } }, wire = 0, models = 0;
  if (meshes.size) {
    const text = between(script, 'await (' + openGameAssets + ')(', ', ' + literal(core.mapNames) + ');');
    packed = JSON.parse(text);
    assert.equal(literal(packed), text);
    wire = bytes(text);
    models = bytes(literal(packed.data));
  } else if (plan.textures.size) {
    const text = between(script, 'const images = await openImages(', ');\n  const textures = ');
    const names = between(script, ');\n  const textures = ', '.map(([key, slot])');
    packed.images = JSON.parse(text);
    packed.named = JSON.parse(names);
    wire = bytes(text) + bytes(names);
  }
  const images = packed.images.length ? bytes(literal(packed.images)) : 0;
  if (images) assert.ok(script.includes('const openImages = ' + openImages + ';'));
  const opened = await openGameAssets(packed, core.mapNames);
  assert.equal(opened.models.length, meshes.size);
  assert.equal(opened.textures.length, plan.textures.size);
  const maps = new Map(), geometry = createHash('sha256'), gpu = createHash('sha256');
  function image(texture) {
    if (!maps.has(texture)) {
      const { rgba, rgbe, ...metadata } = texture;
      const data = Buffer.from(rgba ?? rgbe, 'base64');
      assert.equal(data.length, texture.width * texture.height * 4);
      if (texture.decoded) assert.ok(data.equals(texture.decoded));
      maps.set(texture, [metadata, rgba === undefined ? 'rgbe' : 'rgba', sha(data)]);
    }
    return maps.get(texture);
  }
  const named = opened.textures.map(([key, value]) => [key, image(value)]);
  const serialize = value => JSON.stringify(value, (key, v) => v && core.mapNames.includes(key) && (v.rgba !== undefined || v.rgbe !== undefined) ? image(v) : v);
  for (const [key, mesh] of opened.models) {
    geometry.update(serialize([key, mesh.length]));
    for (const part of mesh) geometry.update(serialize(part));
    if (mesh.drawMesh) {
      const { vertices, indices, ...layout } = mesh.drawMesh.skinBuffers;
      gpu.update(serialize([key, layout]));
      for (const array of [vertices, indices]) {
        gpu.update(serialize([array.constructor.name, array.length])).update(array);
      }
    }
  }
  assert.equal(maps.size, packed.images.length);
  return {
    sizes: { images, models, assetIndex: wire - images - models },
    parity: { images: maps.size, models: meshes.size, textures: sha(JSON.stringify([named, [...maps.values()]])),
      geometry: geometry.digest('hex'), gpu: gpu.digest('hex') },
  };
}

async function measure(root, name) {
  const get = file => import(pathToFileURL(resolve(root, file)));
  const { loadProject, core, engineDigest } = await get('src/project.mjs');
  const { webPackage } = await get('src/web.mjs'), { copyrightLine } = await get('src/credits.mjs');
  const lit = name === 'DockingBayLit', game = lit ? 'DockingBay' : name;
  let dir = resolve(root, controls.includes(name) ? 'templates/' + (game === 'Switchyard' ? 'game' : 'stage') :
    'docs/examples/' + name.toLowerCase());
  let temp;
  try {
    if (game === 'Zephyr') {
      temp = mkdtempSync(join(tmpdir(), 'riffglass-transfer-'));
      dir = (await get('docs/examples/zephyr/create.mjs')).createZephyr(join(temp, 'zephyr'));
    }
    const overlay = new Map();
    if (lit) {
      const source = readFileSync(join(dir, 'main.rg'), 'utf8');
      const line = 'return scene3d(nodes, bayView, background = "#171121")';
      assert.ok(source.includes(line + '\n'));
      overlay.set('main.rg', source.replace(line, line + '.lit(point3(-3m, 6m, 4m), sunStrength = 2).withShadows()'));
    }
    const plan = loadProject(dir, new Map(), { overlay }).game(game);
    const page = webPackage(plan, copyrightLine(plan.legal)), script = between(page, '<script>', '</script>');
    const sounds = literal(plan.sounds.map(([id, sound]) => [id, plan.soundRecipes?.get(id) ?? sound]));
    const program = between(script, ')(' + literal(plan.value.id) + ', ' + literal(plan.value.version) + ', ',
      ', ' + sounds + ', runtime, ');
    const { sizes, parity } = await assets(script, plan, core, await get('src/web-package.mjs'));
    const raw = bytes(page), parts = { shell: raw - bytes(script), program: bytes(program), sounds: bytes(sounds), ...sizes };
    parts.runtime = raw - Object.values(parts).reduce((sum, value) => sum + value);
    assert.ok(parts.runtime > 0);
    return { engine: engineDigest('Game'), raw, gzip9: gzipSync(page, { level: 9 }).length, parts,
      parity: { ...parity, inputs: sha(JSON.stringify([plan.language, plan.inputs, plan.legal, sounds])) } };
  } finally {
    if (temp) rmSync(temp, { recursive: true, force: true });
  }
}

const [before, after, ...selected] = process.argv.slice(2);
const all = [...games, ...controls], names = selected.length ? selected : all;
assert.ok(after && new Set(names).size === names.length && names.every(name => all.includes(name)),
  'Supply two checkout paths followed by optional distinct names from ' + all.join(', '));
const pages = {}, totals = {}, engines = {};
for (const name of names) {
  const group = games.includes(name) ? 'games' : 'controls';
  const counts = totals[group] ??= { pages: 0 };
  counts.pages++;
  const page = pages[name] = {};
  for (const [key, root] of Object.entries({ before, after })) {
    const { engine, parity, ...size } = await measure(root, name);
    globalThis.gc?.();
    engines[key] ??= engine;
    assert.equal(engine, engines[key], 'SDK changed during measurement');
    page.parity ??= parity;
    assert.deepEqual(parity, page.parity, name + ' inputs or decoded assets changed');
    page[key] = size;
    const sum = counts[key] ??= { raw: 0, gzip9: 0 };
    sum.raw += size.raw;
    sum.gzip9 += size.gzip9;
  }
}
console.log(JSON.stringify({ node: process.version, zlib: process.versions.zlib, engines, totals, pages }, null, 2));
