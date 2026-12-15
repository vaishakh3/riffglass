// Keep Workshop as the single editable library. Copy just these modules into
// a fresh project so imports remain local and the project can travel alone.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export function createZephyr(directory) {
  const root = resolve(directory);
  const files = new Map();
  const add = (name, source = name) => files.set(name, readFileSync(new URL(source, import.meta.url)));
  for (const module of ['fan', 'finishes', 'book', 'pencils', 'plant']) {
    add('lib/' + module + '.rg', '../workshop/lib/' + module + '.rg');
  }
  add('riffglass.lock.json', '../workshop/riffglass.lock.json');
  files.set('riffglass.json', JSON.stringify({ format: 1, language: '0.1', name: 'Zephyr', entry: 'main.rg' }, null, 2) + '\n');
  for (const path of ['glider.rg', 'room.rg', 'mail.rg', 'main.rg', 'flight.json']) add(path);
  mkdirSync(root);
  mkdirSync(resolve(root, 'lib'));
  for (const [path, body] of files) writeFileSync(resolve(root, path), body, { flag: 'wx' });
  return root;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.length !== 3) throw new Error('Supply the name of a new directory.');
  console.log(createZephyr(process.argv[2]));
}
