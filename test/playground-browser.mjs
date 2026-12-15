import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { buildPlayground } from '../scripts/build-playground.mjs';

export async function servePlayground(out) {
  const types = { '.html': 'text/html', '.mjs': 'text/javascript', '.css': 'text/css' };
  const server = createServer((request, response) => {
    const path = new URL(request.url, 'http://localhost').pathname;
    try {
      const body = readFileSync(join(out, path === '/' ? 'index.html' : path));
      response.writeHead(200, { 'content-type': types[extname(path)] ?? 'text/html' });
      response.end(body);
    } catch {
      response.writeHead(404);
      response.end();
    }
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  return { home: `http://127.0.0.1:${server.address().port}/`, close: () => server.close() };
}

export async function launchPlayground(t, args = []) {
  const root = mkdtempSync(join(tmpdir(), 'riffglass-playground-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const { home, close } = await servePlayground(buildPlayground(join(root, 'site')));
  t.after(close);
  // RIFFGLASS_PLAYGROUND_BROWSER=firefox or webkit runs the same steps in Playwright's own build of that browser.
  const engine = process.env.RIFFGLASS_PLAYGROUND_BROWSER ?? 'chromium';
  const browser = await (await import('playwright'))[engine].launch(engine === 'chromium' ? { executablePath: process.env.RIFFGLASS_CHROME, headless: true, args } : { headless: true });
  t.after(() => browser.close());
  return { browser, home };
}
