#!/usr/bin/env node
// Builds every template from a fresh directory many times and reports whether each output file has the same
// bytes every time. Usage: node scripts/clean-builds.mjs [--runs 30] [--output report.json] [--films]
// With --films each template's take is captured and its film exports are rendered too, which needs FFmpeg.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { arch, platform, tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const cli = join(root, 'bin/riffglass.mjs');
const { values } = parseArgs({ options: { runs: { type: 'string' }, output: { type: 'string' }, films: { type: 'boolean' } } });
const runs = Number(values.runs ?? 30);
if (!Number.isSafeInteger(runs) || runs < 2) throw new Error('Set --runs to a whole number of at least 2.');
const templates = ['asset', 'game', 'stage', 'motion', 'rover-rally'];
const run = (directory, ...args) => execFileSync(process.execPath, [cli, ...args], { cwd: directory, stdio: ['ignore', 'pipe', 'pipe'] });

function files(directory, base = directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? files(path, base) : [relative(base, path).split('\\').join('/')];
  });
}

// One clean build of every template: a map from "template/file" to the SHA-256 of its bytes.
function build() {
  const directory = mkdtempSync(join(tmpdir(), 'riffglass-clean-'));
  try {
    const digests = {};
    for (const template of templates) {
      const project = join(directory, template);
      run(directory, 'init', template, '--template', template);
      const authored = new Set(files(project));
      run(project, 'build');
      if (values.films) {
        const source = readFileSync(join(project, 'main.rg'), 'utf8');
        const exported = extension => [...source.matchAll(new RegExp(`^export\\s+(\\w+)\\s+to\\s+"[^"]+\\.${extension}"`, 'gm'))].map(match => match[1]);
        // Films cut from play need a take first: the template's solving input where it ships one, the built-in run otherwise.
        if (source.includes('takeFile(')) run(project, 'capture', /^game\s+(\w+)/m.exec(source)[1], ...(authored.has('solve.json') ? ['--input', 'solve.json'] : []));
        for (const name of exported('mp4')) run(project, 'render', name);
      }
      for (const file of files(project).sort()) {
        if (authored.has(file) && !file.startsWith('build/')) continue;
        digests[`${template}/${file}`] = createHash('sha256').update(readFileSync(join(project, file))).digest('hex');
      }
    }
    return digests;
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

const first = build();
const differing = new Map();
for (let index = 1; index < runs; index++) {
  const next = build();
  for (const file of new Set([...Object.keys(first), ...Object.keys(next)])) {
    if (first[file] !== next[file]) differing.set(file, (differing.get(file) ?? 0) + 1);
  }
}
const version = text => text.toString().split('\n')[0].trim();
const report = {
  runs, films: Boolean(values.films), templates,
  host: { platform: platform(), arch: arch(), node: process.version,
    ...(values.films ? { ffmpeg: version(execFileSync(process.env.RIFFGLASS_FFMPEG ?? 'ffmpeg', ['-version'])) } : {}) },
  toolchain: JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version,
  files: Object.keys(first).length,
  differing: Object.fromEntries([...differing].sort()),
  // Cached frame pictures are compared like every other file and left out of the list to keep it readable.
  cachedFrameFiles: Object.keys(first).filter(file => file.includes('/_frames/')).length,
  digests: Object.fromEntries(Object.entries(first).filter(([file]) => !file.includes('/_frames/'))),
};
if (values.output) writeFileSync(values.output, `${JSON.stringify(report, null, 2)}\n`);
console.log(`${runs} clean builds of ${templates.length} templates, ${report.files} files each: ${differing.size === 0 ? 'every file identical' : `${differing.size} files differed`}`);
for (const [file, count] of differing) console.log(`  ${file} differed in ${count} of ${runs - 1} later builds`);
process.exitCode = differing.size === 0 ? 0 : 1;
