import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Read the complete kit before creating the destination. Refuse existing paths.
export function createBreeze(directory) {
  const root = resolve(directory);
  const files = new Map();
  const add = (name, source = name) => files.set(name, readFileSync(new URL(source, import.meta.url)));
  for (const name of ['fan', 'finishes', 'plant']) add('lib/' + name + '.rg', '../workshop/lib/' + name + '.rg');
  add('riffglass.lock.json', '../workshop/riffglass.lock.json');
  add('main.rg');
  add('brief.rg');
  files.set('riffglass.json', JSON.stringify({ format: 1, language: '0.1', name: 'Breeze', entry: 'main.rg' }, null, 2) + '\n');
  mkdirSync(root);
  mkdirSync(resolve(root, 'lib'));
  for (const [name, body] of files) writeFileSync(resolve(root, name), body, { flag: 'wx' });
  return root;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.length !== 3) throw new Error('Supply a new directory for Breeze.');
  console.log(createBreeze(process.argv[2]));
}
