const vscode = require('vscode');
const { LanguageClient } = require('vscode-languageclient/node');

const clients = new Map();
let pending = Promise.resolve();
let active = true;

async function refresh() {
  const configuration = vscode.workspace.getConfiguration('riffglass');
  const command = configuration.get('executable');
  const args = configuration.get('executableArgs');
  const executable = JSON.stringify([command, args]);
  const folders = new Map();
  for (const folder of vscode.workspace.workspaceFolders ?? []) {
    if (folder.uri.scheme !== 'file' || !vscode.workspace.isTrusted) continue;
    try {
      await vscode.workspace.fs.stat(vscode.Uri.joinPath(folder.uri, 'riffglass.json'));
      folders.set(folder.uri.toString(), folder);
    } catch (error) {
      if (!(error instanceof vscode.FileSystemError) || error.code !== 'FileNotFound') throw error;
    }
  }
  for (const [uri, entry] of clients) {
    if (folders.has(uri) && entry.executable === executable && active) continue;
    clients.delete(uri);
    await entry.client.dispose();
    for (const watcher of entry.watchers) watcher.dispose();
  }
  if (!active) return;
  for (const [uri, folder] of folders) {
    if (clients.has(uri)) continue;
    const sources = new vscode.RelativePattern(folder, '**/*.rg');
    const watchers = [
      vscode.workspace.createFileSystemWatcher(sources),
      vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(folder, 'riffglass{,.lock}.json')),
    ];
    const client = new LanguageClient('riffglass', `Riffglass (${folder.name})`, {
      command,
      args: [...args, 'lsp', '--project', folder.uri.fsPath],
      options: { cwd: folder.uri.fsPath },
    }, {
      workspaceFolder: folder,
      documentSelector: [{ scheme: 'file', language: 'riffglass', pattern: sources }],
      synchronize: { fileEvents: watchers },
    });
    clients.set(uri, { executable, client, watchers });
    try {
      await client.start();
    } catch (error) {
      clients.delete(uri);
      await client.dispose();
      for (const watcher of watchers) watcher.dispose();
      throw error;
    }
  }
}

function schedule() {
  pending = pending.then(refresh).catch(error => {
    console.error(error);
    vscode.window.showErrorMessage('Riffglass could not start. Check the executable in your user settings and the Riffglass output channel.');
  });
  return pending;
}

exports.activate = context => {
  const manifests = vscode.workspace.createFileSystemWatcher('**/riffglass.json');
  context.subscriptions.push(
    manifests,
    manifests.onDidCreate(schedule),
    manifests.onDidDelete(schedule),
    vscode.workspace.onDidChangeWorkspaceFolders(schedule),
    vscode.workspace.onDidGrantWorkspaceTrust(schedule),
    vscode.workspace.onDidChangeConfiguration(event => {
      if (event.affectsConfiguration('riffglass')) schedule();
    }),
  );
  return schedule();
};

exports.deactivate = () => {
  active = false;
  return schedule();
};
