import { realpathSync } from 'node:fs';
import { posix } from 'node:path';
import { compile } from './compiler.mjs';
import { Diagnostic } from './diagnostic.mjs';
import { atomic, fileInside, hash, json, parseJson, readProjectFile, relativePath, version as toolchain } from './project.mjs';

const format = 'riffglass.package/1';
const packagePattern = /^[a-z][a-z\d-]{0,47}$/;
const release = /^(?:0|[1-9]\d{0,5})\.(?:0|[1-9]\d{0,5})\.(?:0|[1-9]\d{0,5})(?:-[a-zA-Z\d]+(?:[.-][a-zA-Z\d]+)*)?$/;
const licenseText = /^[A-Za-z0-9.+() -]{1,128}$/;
const digestPattern = /^[a-f\d]{64}$/;
const sourceLimit = 256_000;
const totalLimit = 4 * 1024 * 1024;
const fileLimit = 128;
const dependencyLimit = 64;
const object = value => Boolean(value && typeof value === 'object' && !Array.isArray(value));
const sourcePath = path => relativePath(path) && path.endsWith('.rg');
const archivePath = path => relativePath(path) && path.endsWith('.rgpack');
const objectDirectory = digest => `packages/objects/${digest}`;
const objectPath = digest => `${objectDirectory(digest)}/package.rgpack`;

function bad(message, location) {
  throw new Diagnostic('RG421', message, location);
}

function packageHeader(data) {
  return object(data) && typeof data.name === 'string' && packagePattern.test(data.name) &&
    typeof data.version === 'string' && data.version.length <= 64 && release.test(data.version) &&
    typeof data.license === 'string' && licenseText.test(data.license) &&
    sourcePath(data.entry);
}

function parseArchive(bytes, path, location) {
  const data = parseJson(bytes, path, location);
  if (data?.format !== format || !packageHeader(data) || !object(data.files) || !Object.hasOwn(data.files, data.entry)) {
    bad(`Invalid package archive ${path}.`, location);
  }
  const files = Object.entries(data.files);
  if (files.length > fileLimit || files.some(([file, source]) =>
    !sourcePath(file) || typeof source !== 'string' || Buffer.byteLength(source) > sourceLimit)) {
    bad(`Invalid package source table in ${path}.`, location);
  }
  // On macOS and Windows two names that differ only by case are one file, so one source would overwrite the other.
  const folded = new Set();
  for (const [file] of files) {
    const key = file.toLowerCase();
    if (folded.has(key)) bad(`Package ${path} has two sources named ${file} apart from case.`, location);
    folded.add(key);
  }
  return data;
}

function dependencies(manifest) {
  if (manifest.dependencies === undefined) return [];
  if (!object(manifest.dependencies)) bad('Manifest dependencies must map package names to local .rgpack paths.');
  const entries = Object.entries(manifest.dependencies).sort(([a], [b]) => a.localeCompare(b));
  if (entries.length > dependencyLimit || entries.some(([name, path]) => !packagePattern.test(name) || !archivePath(path))) {
    bad('Use up to 64 dependencies with lowercase package names and portable project-relative .rgpack paths.');
  }
  return entries;
}

function readSettings(root, path) {
  return parseJson(readProjectFile(root, path, 64_000), path);
}

function compileArchive(manifest, read) {
  return compile(manifest.entry, (file, imported) => {
    if (!sourcePath(file)) bad('Package source must use project-relative .rg paths.', imported?.loc);
    return read(file, imported);
  });
}

export function bundle(directory) {
  const root = realpathSync(directory);
  const manifest = readSettings(root, 'riffglass.package.json');
  if (manifest?.format !== 1 || !packageHeader(manifest)) {
    bad('riffglass.package.json needs format 1, a lowercase package name, numeric version, license, and entry .rg file.');
  }
  const sources = new Map();
  let size = 0;
  compileArchive(manifest, (file, imported) => {
    const bytes = readProjectFile(root, file, sourceLimit, imported?.loc);
    if ((size += bytes.length) > totalLimit || sources.size >= fileLimit) bad('Package source exceeds its size or module budget.', imported?.loc);
    const source = bytes.toString('utf8');
    sources.set(file, source);
    return source;
  });
  const { name, version, license, entry } = manifest;
  const files = Object.fromEntries([...sources].sort(([a], [b]) => a.localeCompare(b)));
  const bytes = json({ format, name, version, license, entry, files });
  if (Buffer.byteLength(bytes) > totalLimit) bad('The packaged archive exceeds 4 MiB.');
  parseArchive(bytes, 'riffglass.package.json');
  const output = `build/packages/${name}-${version}.rgpack`;
  atomic(fileInside(root, output, { write: true }), bytes);
  return { name, version, license, entry, output, sha256: hash(bytes), modules: sources.size };
}

export function installPackages(directory) {
  const root = realpathSync(directory);
  const manifest = readSettings(root, 'riffglass.json');
  if (manifest?.format !== 1 || !sourcePath(manifest.entry)) bad('riffglass.json requires format 1 and an entry .rg file.');
  let bytesInstalled = 0;
  const packages = dependencies(manifest).map(([name, source]) => {
    const bytes = readProjectFile(root, source, totalLimit);
    if ((bytesInstalled += bytes.length) > 16 * 1024 * 1024) bad('Installed package archives exceed 16 MiB.');
    const data = parseArchive(bytes, source);
    if (data.name !== name) bad(`Dependency ${name} points to package ${data.name}.`);
    compileArchive(data, (file, imported) => {
      if (!Object.hasOwn(data.files, file)) bad(`Package ${name} is missing module ${file}.`, imported?.loc);
      return data.files[file];
    });
    const sha256 = hash(bytes);
    return { bytes, data, lock: { name, source, version: data.version, license: data.license, sha256 } };
  });
  for (const { bytes, data, lock } of packages) {
    atomic(fileInside(root, objectPath(lock.sha256), { write: true }), bytes);
    for (const [file, source] of Object.entries(data.files)) {
      atomic(fileInside(root, `${objectDirectory(lock.sha256)}/sources/${file}`, { write: true }), source);
    }
  }
  const resolved = packages.map(item => item.lock);
  const output = 'riffglass.lock.json';
  atomic(fileInside(root, output, { write: true }), json({ format: 1, toolchain, dependencies: resolved }));
  return { output, dependencies: resolved };
}

export function lockedPackages(root, manifest, lock, observeRead) {
  const expected = dependencies(manifest);
  if (lock?.format !== 1 || lock.toolchain !== toolchain ||
      !Array.isArray(lock.dependencies) || lock.dependencies.length !== expected.length ||
      expected.some(([name, source], index) => {
        const item = lock.dependencies[index];
        return item?.name !== name || item.source !== source ||
          typeof item.version !== 'string' || !release.test(item.version) || item.version.length > 64 ||
          typeof item.license !== 'string' || !licenseText.test(item.license) ||
          typeof item.sha256 !== 'string' || !digestPattern.test(item.sha256);
      })) {
    throw new Diagnostic('RG403', `riffglass.lock.json must pin toolchain ${toolchain} and the manifest dependencies. Run riffglass deps.`);
  }

  const entries = new Map(lock.dependencies.map(item => [item.name, item]));
  const cache = new Map();
  let archiveBytes = 0;
  const entryFor = file => entries.get(file.split('/', 1)[0].slice(1));
  function open(entry, location) {
    if (cache.has(entry.name)) return cache.get(entry.name);
    const path = objectPath(entry.sha256);
    let bytes;
    try {
      bytes = readProjectFile(root, path, totalLimit, location);
    } catch (error) {
      if (error.code !== 'RG402') throw error;
      bad(`Locked package ${entry.name} is missing. Run riffglass deps or restore its pinned archive.`, location);
    }
    observeRead?.(path, bytes);
    if ((archiveBytes += bytes.length) > 16 * 1024 * 1024) bad('Loaded package archives exceed 16 MiB.', location);
    if (hash(bytes) !== entry.sha256) bad(`Package ${entry.name} does not match the locked digest. Run riffglass deps.`, location);
    const actual = parseArchive(bytes, path, location);
    if (actual.name !== entry.name || actual.version !== entry.version || actual.license !== entry.license) {
      bad(`Package ${entry.name} does not match the lockfile metadata.`, location);
    }
    cache.set(entry.name, actual);
    return actual;
  }

  return {
    resolve(specifier, location) {
      const name = specifier.slice(1);
      if (!packagePattern.test(name) || !entries.has(name)) {
        bad(`Unknown package ${specifier}. Declare a local archive in riffglass.json and run riffglass deps.`, location);
      }
      const data = open(entries.get(name), location);
      return `@${name}/${data.entry}`;
    },
    source(file, location) {
      if (typeof file !== 'string' || !file.startsWith('@')) bad('Choose a locked package source.', location);
      const dependency = entryFor(file);
      const path = file.slice(file.indexOf('/') + 1);
      if (!dependency || !sourcePath(path)) bad(`Unknown locked source ${file}.`, location);
      const data = open(dependency, location);
      if (!Object.hasOwn(data.files, path)) bad(`Package ${dependency.name} has no module ${path}.`, location);
      return { text: data.files[path], mirror: posix.join(objectDirectory(dependency.sha256), 'sources', path) };
    },
    used(files) {
      const names = new Set(files.filter(file => file.startsWith('@')).map(file => entryFor(file)?.name));
      return [...entries.values()].filter(item => names.has(item.name)).map(({ source, ...item }) =>
        ({ ...item, archive: objectPath(item.sha256) }));
    },
    list: [...entries.values()].map(({ name, version, license, sha256 }) => ({ name, version, license, sha256 })),
  };
}
