// Compare npm's actual shipping paths with the names reviewed in package.json.
// npm can add root README/license siblings or match a name with different case.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

// Allow a literal name or a single brace group of names in the same folder.
// A wildcard would make the expected set depend on the contents of the machine.
export function reviewedPaths(files) {
  const approved = new Set(['README.md', 'package.json']);
  for (const entry of files) {
    const parts = entry.match(/^((?:[\w-]+\/)*)(?:([\w.-]+)|\{([\w.-]+(?:,[\w.-]+)+)\}([\w.-]*))$/);
    if (!parts) throw new Error(`List individual files in package.json, found ${entry}`);
    const [, dir, literal, names, suffix = ''] = parts;
    for (const name of (literal ?? names).split(',')) {
      const path = dir + name + suffix;
      if (name === '.' || name === '..' || approved.has(path)) throw new Error(`Invalid or duplicate package path ${path}`);
      approved.add(path);
    }
  }
  return approved;
}

export function checkPack(directory) {
  const manifest = JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8'));
  const approved = reviewedPaths(manifest.files);
  const args = ['pack', '--offline', '--dry-run', '--ignore-scripts', '--json'];
  const windows = process.platform === 'win32';
  const report = execFileSync(windows ? 'npm.cmd' : 'npm', args, { cwd: directory, encoding: 'utf8', shell: windows });
  const [pack, ...others] = JSON.parse(report);
  if (!pack || others.length || pack.name !== manifest.name || pack.version !== manifest.version) {
    throw new Error(`Expected a single npm archive for ${manifest.name}@${manifest.version}`);
  }
  const unexpected = [];
  for (const { path } of pack.files) if (!approved.delete(path)) unexpected.push(path);
  if (unexpected.length || approved.size) {
    const problems = [
      ...unexpected.map(path => `Unreviewed package file ${path}`),
      ...[...approved].map(path => `Missing package file ${path}`),
    ];
    throw new Error(problems.join('\n'));
  }
  return pack;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const pack = checkPack(join(import.meta.dirname, '..'));
    console.log(`Verified ${pack.files.length} files for ${pack.name}@${pack.version} (${pack.size} bytes).`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
