import { randomBytes, timingSafeEqual } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { toNodeHandler } from '@modelcontextprotocol/node';
import { createMcpHandler } from '@modelcontextprotocol/server';
import { Diagnostic } from '../diagnostic.mjs';
import { createAgent } from './server.mjs';

const loopback = '127.0.0.1';
const maxRequestBodySize = 2 * 1024 * 1024;

function reject(response, status, message, headers = {}) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...headers });
  response.end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32600, message } }));
}

export async function serveAgentHttp(directory, { port = 0, token, ...permissions } = {}) {
  if (token !== undefined && !/^[A-Za-z0-9_-]{43,128}$/.test(token)) {
    throw new Diagnostic('RG422', 'RIFFGLASS_MCP_TOKEN needs 43–128 base64url characters. Generate a fresh token with 32 random bytes.');
  }
  const generatedToken = token ?? randomBytes(32).toString('base64url');
  const expectedToken = Buffer.from(generatedToken);
  const agent = createAgent(directory, permissions);
  const handler = createMcpHandler(agent.factory, {
    legacy: 'stateless', maxSubscriptions: 16, maxRequestBodySize,
  });
  const handle = toNodeHandler(handler, { maxRequestBodySize });
  let endpoint;
  const server = createServer({ headersTimeout: 5000, requestTimeout: 15_000, keepAliveTimeout: 2000 }, (request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('X-Accel-Buffering', 'no');
    const origin = request.headers.origin;
    if (request.headers.host !== endpoint.host || (origin !== undefined && origin !== endpoint.origin)) {
      reject(response, 403, 'This request does not originate from the configured loopback endpoint.');
      return;
    }
    if (request.url !== endpoint.pathname) {
      reject(response, 404, 'Use the configured MCP endpoint.');
      return;
    }
    const supplied = /^Bearer ([A-Za-z0-9_-]+)$/i.exec(request.headers.authorization ?? '')?.[1];
    const received = Buffer.from(supplied ?? '');
    if (received.length !== expectedToken.length || !timingSafeEqual(received, expectedToken)) {
      reject(response, 401, 'A valid Riffglass bearer token is required.', { 'WWW-Authenticate': 'Bearer realm="Riffglass"' });
      return;
    }
    // Answering before an oversized body has arrived can reset the connection under the client, which then never sees
    // the 413. Bodies up to a fixed bound are read and discarded first; larger ones are left to the immediate refusal.
    const length = Number(request.headers['content-length']);
    if (length > maxRequestBodySize && length <= 16 * maxRequestBodySize) {
      request.on('end', () => reject(response, 413, 'The request body is larger than this endpoint accepts.', { Connection: 'close' }));
      request.resume();
      return;
    }
    void handle(request, response);
  });
  server.maxConnections = 32;
  server.setTimeout(30_000);
  try {
    server.listen(port, loopback);
    await once(server, 'listening');
  } catch (error) {
    await handler.close();
    await agent.close();
    throw error;
  }
  endpoint = new URL(`http://${loopback}:${server.address().port}/mcp`);
  let shutdown;
  function close() {
    shutdown ??= (async () => {
      const jobs = agent.close();
      const closed = once(server, 'close');
      server.close();
      server.closeAllConnections();
      await Promise.all([handler.close(), closed, jobs]);
    })();
    return shutdown;
  }
  return {
    url: endpoint.href,
    ...(token === undefined ? { headers: { Authorization: 'Bearer ' + generatedToken } } : { tokenEnv: 'RIFFGLASS_MCP_TOKEN' }),
    close,
  };
}
