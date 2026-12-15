import { realpathSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  createConnection, TextDocuments, TextDocumentSyncKind, PositionEncodingKind,
  CompletionItemKind, SymbolKind, DiagnosticSeverity, DiagnosticTag, CodeActionKind, ResponseError, LSPErrorCodes,
} from 'vscode-languageserver/node';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { Diagnostic } from '../diagnostic.mjs';
import { removalFix, unusedNames } from '../lint.mjs';
import { builtins, soundStatements } from '../builtins.mjs';
import { parse } from '../parser.mjs';
import { loadProject, version } from '../project.mjs';
import { SymbolIndex, signature } from './symbols.mjs';
import { format } from '../format.mjs';
import { argumentFix, armFix, misspelled, nearby, syntaxFix, unitFix } from '../quick-fixes.mjs';

const keywords = [
  'asset', 'const', 'enum', 'event', 'export', 'fn', 'game', 'input', 'message', 'on', 'pub', 'record', 'rule',
  'sound', 'system', 'use', 'video', 'let', 'var', 'return', 'sequence', 'if', 'else', 'for', 'in', 'while',
  'match', 'emit', 'true', 'false', 'to', 'at',
];
const reserved = new Set([...keywords, '_']);
const limits = { sourceBudget: 4 * 1024 * 1024, fileBudget: 512 };
const sourceLimit = 256_000;
const kinds = {
  asset: SymbolKind.Function, fn: SymbolKind.Function, system: SymbolKind.Function, rule: SymbolKind.Function,
  on: SymbolKind.Function, event: SymbolKind.Event, enum: SymbolKind.Enum, const: SymbolKind.Constant,
  record: SymbolKind.Struct, video: SymbolKind.Object, game: SymbolKind.Object, input: SymbolKind.File, sound: SymbolKind.Constant,
};

function range(loc, document) {
  const start = { line: loc.line - 1, character: loc.column - 1 };
  const end = { ...start, character: start.character + loc.length };
  if (!document) return { start, end };
  // EOF diagnostics use the parser's synthetic token, which extends past the document.
  return { start, end: document.positionAt(document.offsetAt(end)) };
}

const begin = { line: 0, character: 0 };
const locationRange = (loc, document) => loc ? range(loc, document) : { start: begin, end: begin };
const textEdit = (loc, newText) => ({ range: range(loc), newText });

export function serveLanguage(directory) {
  const launchPath = resolve(directory);
  const root = realpathSync(launchPath);
  const connection = createConnection(process.stdin, process.stdout);
  const documents = new TextDocuments(TextDocument);
  const published = new Set();
  let usesDocumentChanges = false;
  let lastIndex;
  let timer;

  function sourcePath(uri) {
    try {
      const filename = fileURLToPath(uri);
      const within = base => {
        const path = relative(base, filename).split(sep).join('/');
        return path.length < 500 && !path.startsWith('packages/objects/') &&
          path.split('/').every(part => /^[A-Za-z0-9_-][A-Za-z0-9_.-]*$/.test(part) && !part.endsWith('.')) &&
          path.endsWith('.rg') ? path : undefined;
      };
      const path = within(root) ?? within(launchPath);
      if (!path) return undefined;
      let ancestor = filename;
      while (true) {
        try {
          const canonical = relative(root, realpathSync(ancestor));
          if (canonical === '..' || canonical.startsWith('..' + sep) || isAbsolute(canonical)) return undefined;
          return path;
        } catch (error) {
          if (error.code !== 'ENOENT') return undefined;
          ancestor = dirname(ancestor);
        }
      }
    } catch {
      return undefined;
    }
  }

  const uriFor = file => pathToFileURL(resolve(launchPath, file)).href;
  const openSources = () => new Map(documents.all().flatMap(document => {
    const file = sourcePath(document.uri);
    return file ? [[file, document]] : [];
  }));

  function analyze(open, replacements) {
    const sources = new Map();
    const packagePaths = new Map();
    const index = new SymbolIndex();
    const overlay = new Map([...open].map(([file, document]) => [file, document.getText()]));
    for (const [file, source] of replacements ?? []) overlay.set(file, source);
    try {
      loadProject(root, sources, { ...limits, overlay, semantic: index, packagePaths });
      if (!replacements) lastIndex = index;
      return { index, sources, packagePaths };
    } catch (error) {
      if (error instanceof Diagnostic) return { error, sources, partialIndex: index, packagePaths };
      console.error(error);
      return { error: new Diagnostic('RG999', 'The compiler could not analyze this project.'), sources };
    }
  }

  function diagnostics() {
    timer = undefined;
    const open = openSources();
    if (!open.size && !published.size) return;
    const { error, sources, packagePaths, index } = analyze(open);
    const current = new Map();
    const add = (file, diagnostic) => {
      const uri = open.get(file)?.uri ?? uriFor(packagePaths?.get(file) ?? file);
      const document = open.get(file) ??
        (sources.has(file) && TextDocument.create(uri, 'riffglass', 0, sources.get(file)));
      current.set(uri, [{
        range: locationRange(diagnostic.location, document), severity: DiagnosticSeverity.Error,
        source: 'riffglass', code: diagnostic.code, ...(diagnostic.context && { data: diagnostic.context }),
        message: [diagnostic.message, ...diagnostic.notes].join('\n'),
      }]);
    };
    if (error) add(error.location?.file ?? 'riffglass.json', error);
    // Unused names are reported only for a project that compiles, and only in files open in the editor.
    for (const { code, message, location } of index ? unusedNames(index, packagePaths) : []) {
      const document = open.get(location.file);
      if (!document) continue;
      current.set(document.uri, [...current.get(document.uri) ?? [], {
        range: locationRange(location, document), severity: DiagnosticSeverity.Warning,
        source: 'riffglass', code, message, tags: [DiagnosticTag.Unnecessary],
      }]);
    }
    for (const [file, document] of open) {
      if (sources.has(file)) continue;
      try {
        const source = document.getText();
        if (Buffer.byteLength(source) > sourceLimit) throw new Diagnostic('RG401', 'Project source exceeds the compilation byte limit.');
        parse(file, source);
      } catch (failure) {
        add(file, failure instanceof Diagnostic ? failure : new Diagnostic('RG999', 'The compiler could not parse this source.'));
      }
    }
    for (const uri of new Set([...current.keys(), ...published])) {
      const document = documents.get(uri);
      connection.sendDiagnostics({ uri, version: document?.version, diagnostics: current.get(uri) ?? [] });
    }
    published.clear();
    for (const uri of current.keys()) published.add(uri);
  }

  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(diagnostics, 75);
  }

  function context(params, handler) {
    const file = sourcePath(params.textDocument.uri);
    if (!file) return null;
    const open = openSources();
    return handler(file, open, analyze(open));
  }

  const link = (loc, open, packagePaths) => ({
    uri: open.get(loc.file)?.uri ?? uriFor(packagePaths?.get(loc.file) ?? loc.file), range: range(loc),
  });
  const describe = symbol => signature(symbol.kind, symbol.name, { ...symbol.node, type: symbol.type ?? symbol.node.type });

  function workspaceEdit(groups, open) {
    const changes = [...groups].map(([file, edits]) => {
      const document = open.get(file);
      return { textDocument: { uri: document?.uri ?? uriFor(file), version: document?.version ?? null }, edits };
    });
    if (usesDocumentChanges) return { documentChanges: changes };
    return { changes: Object.fromEntries(changes.map(change => [change.textDocument.uri, change.edits])) };
  }

  connection.onInitialize(({ capabilities }) => {
    usesDocumentChanges = Boolean(capabilities.workspace?.workspaceEdit?.documentChanges);
    return {
      capabilities: {
        positionEncoding: PositionEncodingKind.UTF16,
        textDocumentSync: { openClose: true, change: TextDocumentSyncKind.Incremental, save: true },
        hoverProvider: true, completionProvider: {}, definitionProvider: true,
        referencesProvider: true, renameProvider: { prepareProvider: true },
        documentSymbolProvider: true, codeActionProvider: { codeActionKinds: [CodeActionKind.QuickFix] },
        documentFormattingProvider: true,
      },
      serverInfo: { name: 'Riffglass', version },
    };
  });
  connection.onInitialized(() => schedule());
  connection.onDidChangeWatchedFiles(() => schedule());
  connection.onShutdown(() => clearTimeout(timer));
  documents.onDidChangeContent(() => schedule());
  documents.onDidSave(() => schedule());
  documents.onDidClose(() => schedule());

  connection.onHover(params => context(params, (file, _, { index }) => {
    const item = index?.at(file, params.position);
    if (!item) return null;
    return { contents: { language: 'riffglass', value: item.symbol ? describe(item.type ? { ...item.symbol, type: item.type } : item.symbol) : item.detail }, range: range(item.loc) };
  }));
  connection.onCompletion(params => context(params, (file, _, { index, partialIndex }) => [
    ...(index?.modules.get(file) ?? partialIndex?.modules.get(file) ?? lastIndex?.modules.get(file) ?? []).map(symbol => ({
      label: symbol.name, detail: describe(symbol), kind: CompletionItemKind.Reference, sortText: '1' + symbol.name,
    })),
    ...Object.entries({ ...builtins, ...soundStatements }).map(([name, descriptor]) => ({
      label: name, detail: signature('builtin', name, descriptor), kind: CompletionItemKind.Function, sortText: '2' + name,
    })),
    ...keywords.map(label => ({ label, kind: CompletionItemKind.Keyword, sortText: '3' + label })),
  ]));
  connection.onDefinition(params => context(params, (file, open, { index, packagePaths }) => {
    const definition = index?.at(file, params.position)?.symbol?.definition;
    return definition ? link(definition, open, packagePaths) : null;
  }));
  connection.onReferences(params => context(params, (file, open, { index, packagePaths }) => {
    const symbol = index?.at(file, params.position)?.symbol;
    if (!symbol) return [];
    const refs = params.context.includeDeclaration ? [symbol.definition, ...symbol.references] : symbol.references;
    return refs.map(loc => link(loc, open, packagePaths));
  }));
  connection.onDocumentSymbol(params => context(params, (file, open, { index }) =>
    (index?.modules.get(file) ?? []).filter(symbol => symbol.definition.file === file).map(symbol => ({
      name: symbol.name, kind: kinds[symbol.kind], location: link(symbol.definition, open),
    }))));
  connection.onPrepareRename(params => context(params, (file, _, { index }) => {
    const token = index?.at(file, params.position);
    return token?.symbol && !token.symbol.definition.file.startsWith('@') ?
      { range: range(token.loc), placeholder: token.symbol.name } : null;
  }));
  connection.onRenameRequest(params => context(params, (file, open, { index, sources }) => {
    const symbol = index?.at(file, params.position)?.symbol;
    if (!symbol || symbol.name === params.newName) return null;
    const refuse = message => { throw new ResponseError(LSPErrorCodes.RequestFailed, message); };
    if (symbol.definition.file.startsWith('@')) refuse('Use the package authoring project to rename locked symbols.');
    if (!/^[A-Za-z_]\w*$/.test(params.newName) || reserved.has(params.newName) || params.newName.length > 128) {
      refuse('Choose a valid Riffglass identifier.');
    }
    const groups = new Map();
    for (const loc of [symbol.definition, ...symbol.references]) {
      if (!groups.has(loc.file)) groups.set(loc.file, []);
      groups.get(loc.file).push(textEdit(loc, params.newName));
    }
    const replacements = new Map([...groups].map(([path, edits]) => {
      const document = TextDocument.create(uriFor(path), 'riffglass', 0, sources.get(path));
      return [path, TextDocument.applyEdits(document, edits)];
    }));
    const result = analyze(open, replacements);
    if (result.error) refuse(result.error.message);
    const before = index.bindings();
    const after = result.index.bindings();
    if (before.length !== after.length || before.some(({ symbol: old, target }, i) =>
      after[i].target !== target || after[i].symbol.name !== (old === symbol ? params.newName : old.name))) {
      refuse('The rename would change which declarations some references resolve to.');
    }
    return workspaceEdit(groups, open);
  }));
  connection.onCodeAction(params => context(params, (file, open, { error, sources, partialIndex, index, packagePaths }) => {
    if (index) {
      const document = open.get(file);
      if (!document) return [];
      return unusedNames(index, packagePaths).flatMap(warning => {
        const marked = params.context.diagnostics.filter(({ code, range }) => code === warning.code && warning.location.file === file &&
          range.start.line === warning.location.line - 1 && range.start.character === warning.location.column - 1);
        const fix = marked.length && removalFix(warning, document.getText());
        if (!fix) return [];
        const edits = [{ range: fix.range, newText: '' }];
        if (analyze(open, new Map([[file, TextDocument.applyEdits(document, edits)]])).error) return [];
        return [{ title: fix.title, kind: CodeActionKind.QuickFix, diagnostics: marked, edit: workspaceEdit(new Map([[file, edits]]), open) }];
      });
    }
    if (!['RG101', 'RG204', 'RG205', 'RG206', 'RG207', 'RG209'].includes(error?.code) || error.location?.file !== file ||
        !params.context.diagnostics.some(diagnostic => diagnostic.code === error.code &&
          diagnostic.range.start.line === error.location.line - 1 &&
          diagnostic.range.start.character === error.location.column - 1)) return [];
    const written = (open.get(file) ?? TextDocument.create(uriFor(file), 'riffglass', 0, sources.get(file))).getText();
    const edit = syntaxFix(error, written) ?? unitFix(error, written);
    if (edit) {
      const edits = [textEdit(edit, edit.replacement)];
      const document = open.get(file) ?? TextDocument.create(uriFor(file), 'riffglass', 0, written);
      if (analyze(open, new Map([[file, TextDocument.applyEdits(document, edits)]])).error) return [];
      return [{ title: edit.title, kind: CodeActionKind.QuickFix,
        diagnostics: params.context.diagnostics.filter(diagnostic => diagnostic.code === error.code),
        edit: workspaceEdit(new Map([[file, edits]]), open) }];
    }
    const arm = armFix(error, written) ?? argumentFix(error, written);
    if (arm) {
      // New arms are empty and a new argument holds a placeholder: both are there for the author to fill in.
      return [{ title: arm.title, kind: CodeActionKind.QuickFix,
        diagnostics: params.context.diagnostics.filter(diagnostic => diagnostic.code === error.code),
        edit: workspaceEdit(new Map([[file, [textEdit(arm, arm.replacement)]]]), open) }];
    }
    const { typo, known } = misspelled(error) ?? {};
    if (!typo || typo.length !== error.location.length) return [];
    const names = known ?? (partialIndex?.modules.get(file) ?? lastIndex?.modules.get(file) ?? []).map(symbol => symbol.name);
    const document = open.get(file) ?? TextDocument.create(uriFor(file), 'riffglass', 0, sources.get(file));
    const { line, column, length } = error.location;
    if (document.getText({ start: { line: line - 1, character: column - 1 }, end: { line: line - 1, character: column - 1 + length } }) !== typo) return [];
    const actions = [];
    for (const name of names.filter(name => name !== typo && nearby(typo, name)).sort().slice(0, 5)) {
      const edits = [textEdit(error.location, name)];
      const result = analyze(open, new Map([[file, TextDocument.applyEdits(document, edits)]]));
      if (!result.error) actions.push({
        title: `Replace ${typo} with ${name}`, kind: CodeActionKind.QuickFix,
        diagnostics: params.context.diagnostics.filter(diagnostic => diagnostic.code === error.code),
        edit: workspaceEdit(new Map([[file, edits]]), open),
      });
    }
    return actions;
  }));
  connection.onDocumentFormatting(params => {
    const file = sourcePath(params.textDocument.uri);
    const document = documents.get(params.textDocument.uri);
    if (!file || !document) return [];
    const source = document.getText();
    if (!source.trim() || Buffer.byteLength(source) > sourceLimit) return [];
    try {
      const newText = format(file, source, params.options);
      return newText === source ? [] : [{ range: { start: begin, end: document.positionAt(source.length) }, newText }];
    } catch (error) {
      if (error instanceof Diagnostic) return [];
      throw error;
    }
  });

  documents.listen(connection);
  connection.listen();
}
