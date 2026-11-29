const assert = require('node:assert/strict');
const { setTimeout: delay } = require('node:timers/promises');
const vscode = require('vscode');

async function eventually(action) {
  const deadline = Date.now() + 10_000;
  do {
    const result = await action();
    if (result) return result;
    await delay(100);
  } while (Date.now() < deadline);
  throw new Error('Riffglass editor provider did not respond.');
}

exports.run = async () => {
  const folder = vscode.workspace.workspaceFolders[0];
  assert.ok(vscode.workspace.isTrusted);
  const uri = vscode.Uri.joinPath(folder.uri, 'main.rg');
  const document = await vscode.workspace.openTextDocument(uri);
  const editor = await vscode.window.showTextDocument(document);
  assert.equal(document.languageId, 'riffglass');
  const source = document.getText();
  const field = document.positionAt(source.indexOf('state.done') + 'state.'.length);
  const definitions = await eventually(async () => {
    const result = await vscode.commands.executeCommand('vscode.executeDefinitionProvider', uri, field);
    return result?.length && result;
  });
  assert.equal(definitions[0].range.start.line, 0);
  const [hover] = await vscode.commands.executeCommand('vscode.executeHoverProvider', uri, field);
  assert.match(hover.contents[0].value, /field done: Bool/);
  const outline = await vscode.commands.executeCommand('vscode.executeDocumentSymbolProvider', uri);
  assert.ok(outline.some(symbol => symbol.name === 'Switchyard'));
  const completion = await vscode.commands.executeCommand('vscode.executeCompletionItemProvider', uri, field);
  assert.ok(completion.items.some(item => item.label === 'tile'));
  const rename = await vscode.commands.executeCommand('vscode.executeDocumentRenameProvider', uri, field, 'finished');
  assert.equal(rename.get(uri).length, 3);
  assert.ok(rename.get(uri).every(edit => edit.newText === 'finished'));

  const position = document.positionAt(source.indexOf('width = 11') + 'width = '.length);
  const width = new vscode.Range(position, position.translate(0, 2));
  await editor.edit(edit => edit.replace(width, '2m'));
  await eventually(() => vscode.languages.getDiagnostics(uri).find(diagnostic => diagnostic.code === 'RG204'));
  assert.equal(Buffer.from(await vscode.workspace.fs.readFile(uri)).toString(), source);
  await editor.edit(edit => edit.replace(width, '11'));
  await eventually(() => vscode.languages.getDiagnostics(uri).length === 0);
  const marker = process.env.RIFFGLASS_EDITOR_TEST_RESULT;
  if (marker) await vscode.workspace.fs.writeFile(vscode.Uri.file(marker), Buffer.from('passed\n'));
  console.log('Riffglass VS Code conformance passed');
};
