import { lstatSync, realpathSync } from 'node:fs';
import { localImportPath } from './compiler.mjs';
import { Diagnostic } from './diagnostic.mjs';
import { parse, tokenize } from './parser.mjs';
import { atomic, fileInside, json, language, parseJson, readProjectFile, relativePath, version as toolchain } from './project.mjs';

// Each rule upgrades source written for an earlier language version. `rename` replaces a called function's name.
// Riffglass 0.1 is the first language version, so no rule ships yet.
export const sourceRules = [];

const maxSource = 256_000;

export function unifiedDiff(path, before, after) {
  const split = text => text.endsWith('\n') ? text.slice(0, -1).split('\n') : text.split('\n');
  const a = split(before);
  const b = split(after);
  const lcs = Array.from({ length: a.length + 1 }, () => new Uint32Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) lcs[i][j] = a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
  }
  const lines = [];
  for (let i = 0, j = 0; i < a.length || j < b.length;) {
    if (i < a.length && j < b.length && a[i] === b[j]) lines.push({ mark: ' ', text: a[i], a: i++, b: j++ });
    else if (j < b.length && (i === a.length || lcs[i][j + 1] > lcs[i + 1][j])) lines.push({ mark: '+', text: b[j], a: i, b: j++ });
    else lines.push({ mark: '-', text: a[i], a: i++, b: j });
  }
  const output = [`--- a/${path}`, `+++ b/${path}`];
  const context = 3;
  for (let start = 0; start < lines.length;) {
    if (lines[start].mark === ' ') { start++; continue; }
    let end = start;
    for (let next = start; next < lines.length && next <= end + context * 2 + 1; next++) if (lines[next].mark !== ' ') end = next;
    const from = Math.max(0, start - context);
    const to = Math.min(lines.length, end + context + 1);
    const hunk = lines.slice(from, to);
    const removed = hunk.filter(line => line.mark !== '+').length;
    const added = hunk.filter(line => line.mark !== '-').length;
    output.push(`@@ -${lines[from].a + 1},${removed} +${lines[from].b + 1},${added} @@`, ...hunk.map(line => line.mark + line.text));
    start = to;
  }
  return output.join('\n') + '\n';
}

export function migrateSource(file, source, rules = sourceRules) {
  const renames = new Map(rules.filter(rule => rule.rename).map(rule => [rule.rename, rule]));
  const findings = [];
  if (!renames.size) return { text: source, findings };
  const tokens = tokenize(file, source);
  const starts = [0];
  for (let index = source.indexOf('\n'); index !== -1; index = source.indexOf('\n', index + 1)) starts.push(index + 1);
  let text = '';
  let copied = 0;
  for (const [index, token] of tokens.entries()) {
    const rule = token.kind === 'name' && renames.get(token.value);
    // A call of the old name, not a field, method or named argument that happens to share it.
    if (!rule || tokens[index + 1]?.kind !== '(' || tokens[index - 1]?.kind === '.' ||
        ['fn', 'asset', 'system', 'rule', 'on', 'record', 'event'].includes(tokens[index - 1]?.value)) continue;
    const offset = starts[token.loc.line - 1] + token.loc.column - 1;
    text += source.slice(copied, offset) + rule.to;
    copied = offset + token.value.length;
    findings.push({ file, line: token.loc.line, column: token.loc.column, rule: rule.id,
      message: `${token.value} was replaced by ${rule.to} in language ${rule.since}.` });
  }
  return { text: text + source.slice(copied), findings };
}

export function migrateProject(directory, { dryRun = false, rules = sourceRules } = {}) {
  const root = realpathSync(directory);
  const manifestBytes = readProjectFile(root, 'riffglass.json', 64_000);
  const manifest = parseJson(manifestBytes, 'riffglass.json');
  if (manifest?.format !== 1 || !relativePath(manifest?.entry) || !manifest.entry.endsWith('.rg')) {
    throw new Diagnostic('RG403', 'riffglass.json requires format 1 and an entry .rg file.');
  }
  const findings = [];
  const edits = [];
  const propose = (file, before, after) => { if (before !== after) edits.push({ file, before, after }); };
  const lineOf = (text, key) => Math.max(1, text.split('\n').findIndex(line => line.includes(`"${key}"`)) + 1);

  const manifestText = manifestBytes.toString('utf8');
  if (manifest.language === undefined) {
    findings.push({ file: 'riffglass.json', line: 1, column: 1, rule: 'manifest-language',
      message: `The project does not record its language version. It is read as ${language}.` });
    const { format, ...rest } = manifest;
    propose('riffglass.json', manifestText, json({ format, language, ...rest }));
  } else if (manifest.language !== language) {
    throw new Diagnostic('RG403', `This project uses language ${JSON.stringify(manifest.language)}. Riffglass ${toolchain} reads language ${language} and cannot migrate from a later version.`,
      { file: 'riffglass.json', line: lineOf(manifestText, 'language'), column: 1, length: 1 });
  }

  const lockText = readProjectFile(root, 'riffglass.lock.json', 64_000).toString('utf8');
  const lock = parseJson(Buffer.from(lockText), 'riffglass.lock.json');
  if (lock?.format !== 1 || !Array.isArray(lock.dependencies)) {
    throw new Diagnostic('RG403', 'riffglass.lock.json requires format 1. Run riffglass deps.');
  }
  if (lock.toolchain !== toolchain) {
    findings.push({ file: 'riffglass.lock.json', line: lineOf(lockText, 'toolchain'), column: 1, rule: 'lock-toolchain',
      message: `The lock pins toolchain ${lock.toolchain}. This toolchain is ${toolchain}.` });
    propose('riffglass.lock.json', lockText, json({ ...lock, toolchain }));
  }

  const pending = new Map([[manifest.entry, undefined]]);
  for (const [path, location] of pending) {
    if (!relativePath(path) || !path.endsWith('.rg') || path.startsWith('packages/objects/')) {
      throw new Diagnostic('RG401', 'Use a portable project-relative .rg path outside installed package objects.', location);
    }
    const source = readProjectFile(root, path, maxSource, location).toString('utf8');
    const result = migrateSource(path, source, rules);
    findings.push(...result.findings);
    propose(path, source, result.text);
    for (const node of parse(path, result.text).filter(node => node.kind === 'use')) {
      if (node.path.startsWith('@')) continue;
      const dependency = localImportPath(path, node);
      if (!pending.has(dependency)) pending.set(dependency, node.loc);
    }
  }

  const changes = edits.map(({ file, before, after }) => ({ file, diff: unifiedDiff(file, before, after) }));
  if (!dryRun) {
    const targets = edits.map(edit => {
      const filename = fileInside(root, edit.file);
      return { ...edit, filename, mode: lstatSync(filename).mode & 0o777 };
    });
    for (const { file, filename, before } of targets) {
      if (readProjectFile(root, file, maxSource).toString('utf8') !== before || realpathSync(filename) !== filename) {
        throw new Diagnostic('RG424', `${file} changed while migrating. Run the command again.`);
      }
    }
    for (const { filename, after, mode } of targets) atomic(filename, after, mode);
  }
  return { language, toolchain, dryRun, compatible: !findings.length, findings, changes, files: [...pending.keys()] };
}
