import { constants, copyFileSync, lstatSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { Diagnostic } from './diagnostic.mjs';

const base = new URL('../templates/', import.meta.url);
export const templateNames = ['rover-rally', 'asset', 'motion', 'game', 'stage'];
const sharedFiles = ['riffglass.json', 'riffglass.lock.json', 'main.rg'];

export function templateDirectory(name) {
  if (!templateNames.includes(name)) throw new Diagnostic('RG000', `Choose a template from ${templateNames.join(', ')}.`);
  return new URL(`${name}/`, base);
}

export function initializeProject(directory, name = 'rover-rally') {
  const template = templateDirectory(name);
  const root = resolve(directory);
  const extra = { 'rover-rally': ['kit.rg', 'drive.json'], motion: ['variants.json'], game: ['solve.json'], stage: ['solve.json', 'variants.json'] };
  const files = [...sharedFiles, ...(extra[name] ?? [])];
  const sources = files.map(path => {
    const destination = resolve(root, path);
    try {
      lstatSync(destination);
      throw new Diagnostic('RG401', `Refusing to replace existing ${path}.`);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    const from = new URL(path, template);
    return { from, destination, contents: readFileSync(from) };
  });

  mkdirSync(root, { recursive: true });
  const published = [];
  try {
    for (const file of sources) {
      copyFileSync(file.from, file.destination, constants.COPYFILE_EXCL);
      published.push(file);
    }
  } catch (error) {
    for (const file of published.toReversed()) {
      try {
        if (lstatSync(file.destination).isFile() && readFileSync(file.destination).equals(file.contents)) {
          rmSync(file.destination);
        }
      } catch { /* A concurrent editor can move or replace a file during rollback. */ }
    }
    throw error;
  }
  return { output: root, template: name };
}
