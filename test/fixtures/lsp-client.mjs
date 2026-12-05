import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { createMessageConnection, StreamMessageReader, StreamMessageWriter } from 'vscode-jsonrpc/node';

const cli = fileURLToPath(new URL('../../bin/riffglass.mjs', import.meta.url));

export async function connect(t, directory) {
  const child = spawn(process.execPath, [cli, 'lsp', '--project', directory], { stdio: ['pipe', 'pipe', 'pipe'] });
  t.after(() => child.kill());
  const connection = createMessageConnection(new StreamMessageReader(child.stdout), new StreamMessageWriter(child.stdin));
  connection.listen();
  const diagnostics = [];
  const listeners = new Set();
  connection.onNotification('textDocument/publishDiagnostics', report => {
    diagnostics.push(report);
    for (const listener of listeners) listener(report);
  });
  const reply = await connection.sendRequest('initialize', {
    processId: process.pid,
    capabilities: { workspace: { workspaceEdit: { documentChanges: true } } },
  });
  await connection.sendNotification('initialized', {});
  return {
    reply,
    open(uri, text) {
      return connection.sendNotification('textDocument/didOpen', { textDocument: { uri, text, version: 1, languageId: 'riffglass' } });
    },
    change(uri, version, contentChanges) {
      return connection.sendNotification('textDocument/didChange', { textDocument: { uri, version }, contentChanges });
    },
    diagnostics(uri, version) {
      const seen = diagnostics.find(item => item.uri === uri && item.version === version);
      if (seen) return Promise.resolve(seen.diagnostics);
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          listeners.delete(notify);
          reject(new Error(`Missing diagnostic publication for version ${version}`));
        }, 3000);
        function notify(report) {
          if (report.uri !== uri || report.version !== version) return;
          listeners.delete(notify);
          clearTimeout(timer);
          resolve(report.diagnostics);
        }
        listeners.add(notify);
      });
    },
    request(method, uri, fields) {
      return connection.sendRequest('textDocument/' + method, { textDocument: { uri }, ...fields });
    },
    async close() {
      const exited = once(child, 'exit');
      await connection.sendRequest('shutdown');
      await connection.sendNotification('exit');
      const [code] = await exited;
      assert.equal(code, 0);
      connection.dispose();
    },
  };
}
