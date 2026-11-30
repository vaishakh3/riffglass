import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { arch, cpus, platform, release } from 'node:os';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import validator from 'gltf-validator';
import { encodeGlb, linearColor, meshBuffers } from '../src/artifacts.mjs';
import { json, loadProject } from '../src/project.mjs';

const { values } = parseArgs({ options: { output: { type: 'string' }, bridges: { type: 'boolean' } } });
const project = loadProject(fileURLToPath(new URL(values.bridges ? '../templates/asset/' : '../templates/rover-rally/', import.meta.url)));
const exporter = new GLTFExporter();
const reader = new GLTFLoader();
const warmup = 64;
const samplesPerRun = 64;
const engines = ['riffglass', 'three', 'three', 'riffglass'];

// The stock Three exporter uses FileReader to assemble the GLB Blob.
// This adapter exposes Node's equivalent Blob read without changing the exporter.
globalThis.FileReader ??= class FileReader {
  readAsArrayBuffer(blob) {
    blob.arrayBuffer().then(result => {
      this.result = result;
      this.onloadend?.();
    });
  }
};

function threeMesh({ positions, normals, groups }, name) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  const Index = groups[0].indices.constructor;
  const indices = new Index(groups.reduce((sum, group) => sum + group.indices.length, 0));
  const materials = [];
  let offset = 0;
  for (const { color, key, indices: group } of groups) {
    indices.set(group, offset);
    geometry.addGroup(offset, group.length, materials.length);
    materials.push(new THREE.MeshStandardMaterial({
      name: key ?? color, color: new THREE.Color(...linearColor(color)), metalness: 0, roughness: .8,
      ...(key && { userData: { riffglassPart: key } }),
    }));
    offset += group.length;
  }
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  const mesh = new THREE.Mesh(geometry, materials);
  mesh.name = name;
  return mesh;
}

async function inspect(bytes, name) {
  const report = await validator.validateBytes(bytes, { uri: `${name}.glb` });
  const { numErrors, numWarnings } = report.issues;
  assert.equal(numErrors, 0, JSON.stringify(report.issues.messages));
  assert.equal(numWarnings, 0, JSON.stringify(report.issues.messages));
  const gltf = await reader.parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), '');
  const hashes = new Map();
  gltf.scene.traverse(object => {
    if (!object.isMesh) return;
    const { material, geometry } = object;
    const index = geometry.index;
    const position = geometry.getAttribute('position');
    const normal = geometry.getAttribute('normal');
    const bytes = Buffer.allocUnsafe(24);
    const digest = createHash('sha256');
    for (let i = 0; i < index.count; i++) {
      const vertex = index.getX(i);
      [position.getX(vertex), position.getY(vertex), position.getZ(vertex),
        normal.getX(vertex), normal.getY(vertex), normal.getZ(vertex)]
        .forEach((value, axis) => bytes.writeFloatLE(value, axis * 4));
      digest.update(bytes);
    }
    const part = material.userData.riffglassPart;
    const materialKey = part ? `${part} · #${material.color.getHexString()}` : material.name;
    assert.ok(!hashes.has(materialKey), `Duplicate material group ${materialKey}`);
    hashes.set(materialKey, { triangles: index.count / 3, geometry: digest.digest('hex'), ...(part && { part }),
      color: material.color.toArray(), metalness: material.metalness, roughness: material.roughness });
  });
  return { bytes: bytes.length, errors: numErrors, warnings: numWarnings,
    triangles: report.info.totalTriangleCount, shape: Object.fromEntries([...hashes].sort(([a], [b]) => a.localeCompare(b))) };
}

function percentiles(samples) {
  const ordered = samples.toSorted((a, b) => a - b);
  const rank = fraction => ordered[Math.ceil(ordered.length * fraction) - 1];
  return { p50: rank(.5), p95: rank(.95) };
}

const names = values.bridges ? ['CreekCrossing', 'CanalCrossing'] : ['Gate', 'ScoutGame', 'Scout'];
const figures = names.map(name => [name, project.plan(project.target(name)).value]);
if (!values.bridges) {
  const rover = figures.at(-1)[1];
  const fleet = Array.from({ length: 24 }, (_, index) => rover.map(part => ({
    ...part, center: part.center.map((value, axis) => value + (axis === 0 ? index % 6 * 3 : axis === 2 ? Math.floor(index / 6) * 4 : 0)),
  }))).flat();
  figures.push(['ScoutFleet', fleet]);
}
const results = [];
for (const [name, parts] of figures) {
  const mesh = meshBuffers(parts);
  const model = threeMesh(mesh, name);
  const exportThree = async () => Buffer.from(await exporter.parseAsync(model, { binary: true }));
  const riffglass = () => encodeGlb(mesh, name);
  for (let i = 0; i < warmup; i++) {
    riffglass();
    await exportThree();
  }
  const runs = [];
  for (const engine of engines) {
    const durations = [];
    for (let i = 0; i < samplesPerRun; i++) {
      const start = performance.now();
      if (engine === 'riffglass') riffglass();
      else await exportThree();
      durations.push(performance.now() - start);
    }
    runs.push({ engine, durations });
  }
  const [a, b] = await Promise.all([inspect(riffglass(), name), exportThree().then(bytes => inspect(bytes, name))]);
  assert.equal(a.triangles, b.triangles);
  assert.deepEqual(a.shape, b.shape, `${name} loaded differently through GLTFLoader`);
  const reports = Object.fromEntries(['riffglass', 'three'].map((engine, index) => {
    const { shape: _, ...validation } = index === 0 ? a : b;
    const elapsed = runs.filter(run => run.engine === engine).flatMap(run => run.durations);
    return [engine, { ...validation, timeMs: percentiles(elapsed) }];
  }));
  results.push({ name, vertices: mesh.positions.length / 3, ...reports, matchingMaterials: a.shape, runs });
  model.geometry.dispose();
  for (const material of model.material) material.dispose();
}

const report = {
  ...(values.bridges && { fixture: 'named-bridge-variants' }),
  three: `r${THREE.REVISION}`, validator: validator.version(), node: process.versions.node,
  host: { platform: platform(), arch: arch(), release: release(), cpu: cpus()[0]?.model },
  warmup, samplesPerRun, engines, results,
};
if (values.output) writeFileSync(values.output, json(report));
console.log(json(results.map(({ runs: _, matchingMaterials: geometry, ...result }) => result)));
