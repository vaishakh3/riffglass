// Source addresses come from the parser. Offsets are UTF-16 like the rest of
// the compiler. Replacements splice the exact string, including existing CRLF.
import { Diagnostic } from '../diagnostic.mjs';
import { parse } from '../parser.mjs';
import { hash, parseJson } from '../project.mjs';
import { composeModel } from '../model-plan.mjs';

function offsets(text) {
  const starts = [0];
  for (let at = text.indexOf('\n'); at !== -1; at = text.indexOf('\n', at + 1)) starts.push(at + 1);
  return starts;
}

function declarations(path, text) {
  const starts = offsets(text), spans = [];
  const index = loc => starts[loc.line - 1] + loc.column - 1;
  parse(path, text, (decl, first, last) => {
    spans.push({ kind: decl.kind, name: decl.name ?? decl.path, line: first.line, endLine: last.line,
      start: index(first), end: index(last) + last.length });
  });
  return spans;
}

function scope(path, text, declaration, spans = declarations(path, text)) {
  const [one, two] = spans.filter(item =>
    item.kind !== 'export' && item.kind !== 'use' && item.name === declaration);
  if (!one || two) throw new Diagnostic('RG447', `Expected one declaration named ${declaration} in ${path}.`,
    undefined, ['Read the outline or use an exact, unique source fragment.']);
  return one;
}

export function readSection(source, { declaration, outline, fromLine, lines, offset }) {
  const { text, ...metadata } = source;
  if (outline) {
    if (declaration || fromLine || lines) throw new Diagnostic('RG447', 'Read the outline separately from source lines.');
    const all = declarations(source.path, text);
    const skip = offset ?? 0;
    const items = all.slice(skip, skip + 48).map(({ start, end, ...span }) => span);
    return { ...metadata, declarations: items, total: all.length, ...(skip + items.length < all.length && { nextOffset: skip + items.length }) };
  }
  if (offset !== undefined) throw new Diagnostic('RG447', 'Use offset only to page an outline.');
  if (declaration) {
    if (fromLine || lines) throw new Diagnostic('RG447', 'Choose either a declaration or a line range.');
    const { line, endLine, start, end } = scope(source.path, text, declaration);
    return { ...metadata, declaration, line, endLine, text: text.slice(start, end) };
  }
  if (fromLine || lines) {
    const starts = offsets(text);
    const line = fromLine ?? 1, endLine = Math.min(starts.length, line - 1 + (lines ?? 40));
    if (line > endLine) throw new Diagnostic('RG447', `This file has ${starts.length} lines.`);
    return { ...metadata, line, endLine, text: text.slice(starts[line - 1], starts[endLine]),
      ...(endLine < starts.length && { nextLine: endLine + 1 }) };
  }
  return source;
}

// Only a small, bounded excerpt can accompany a conflict. It cannot authorize
// a write. The caller must re-read and explicitly propose a new revision.
export function revisionError(path, current, declaration) {
  const sha = current?.sha256;
  const context = { kind: 'revision', path, currentSha256: sha ?? '', suggestion: 'Read the latest source and recheck your change.' };
  if (current && declaration) {
    try {
      const { text, line } = readSection(current, { declaration });
      Object.assign(context, { declaration, line: String(line), excerpt: text.slice(0, 300) });
    } catch { /* The author may have renamed it or saved incomplete syntax. */ }
  }
  return new Diagnostic('RG411', 'The source revision changed. Read the source again before proposing an edit.', undefined,
    [`Current SHA-256: ${sha ?? 'file missing'}.`, 'Use the current file revision as expectedSha256, or null to create a missing file.'], context);
}

// "file" is explicit. A missing or ambiguous anchor must never silently fall
// back to replacing a module. Resolve each replacement on the original bytes
// so none can accidentally change what another one finds.
export function spliceSource(source, { mode, path, text, find, declaration, also }) {
  if (!text.isWellFormed()) throw new Diagnostic('RG447', 'Use well-formed Unicode source.');
  const prior = source?.text ?? '';
  if (source && hash(prior) !== source.sha256) throw new Diagnostic('RG447', 'Save valid UTF-8 before editing this module.');
  if (mode !== 'replace' && (find !== undefined || declaration !== undefined || also !== undefined)) {
    throw new Diagnostic('RG447', 'Use find, declaration or also only with replace.');
  }
  if (mode === 'file') return text;
  if (mode === 'plan') {
    if (Buffer.byteLength(text) > 32_768) throw new Diagnostic('RG446', 'Limit model plan JSON to 32768 bytes.');
    return composeModel(parseJson(text, 'model plan'));
  }
  if (!source) throw new Diagnostic('RG447', 'Use file or plan with expectedSha256 null to create a module.');
  if (mode === 'append') return prior + text;
  if (mode !== 'replace' || !find || !find.isWellFormed()) throw new Diagnostic('RG447', 'Use replace with a nonempty literal find string.');
  if (also !== undefined && (!Array.isArray(also) || !also.length || also.length > 15)) {
    throw new Diagnostic('RG447', 'Add 1 to 15 more replacements in also.');
  }
  let spans, size = Buffer.byteLength(prior);
  const edits = [{ find, text, declaration }, ...(also ?? [])].map(({ find, text, declaration }, i) => {
    if (!find || !find.isWellFormed() || !text.isWellFormed()) throw new Diagnostic('RG447', 'Use nonempty find and well-formed Unicode.');
    const { start, end } = declaration ? scope(path, prior, declaration, spans ??= declarations(path, prior)) :
      { start: 0, end: prior.length };
    const slice = prior.slice(start, end);
    const at = slice.indexOf(find);
    if (at < 0 || slice.indexOf(find, at + 1) >= 0) {
      throw new Diagnostic('RG447', 'The exact source fragment must occur once in the selected scope.', undefined,
        [`Check replacement ${i + 1} in ${declaration ?? path} against the original source.`,
          'Read the relevant declaration and choose a longer unique fragment.']);
    }
    size += Buffer.byteLength(text) - Buffer.byteLength(find);
    return { start: start + at, end: start + at + find.length, text };
  });
  edits.sort((a, b) => a.start - b.start);
  const chunks = [];
  let cursor = 0;
  for (const edit of edits) {
    if (edit.start < cursor) throw new Diagnostic('RG447', 'Replacements overlap. Combine them into one unique source fragment.');
    chunks.push(prior.slice(cursor, edit.start), edit.text);
    cursor = edit.end;
  }
  if (size > 256_000) throw new Diagnostic('RG401', 'Source exceeds the per-file byte limit.');
  chunks.push(prior.slice(cursor));
  return chunks.join('');
}
