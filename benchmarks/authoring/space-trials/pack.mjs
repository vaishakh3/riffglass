// Two author stages and two independent pins. Reopen the original model
// file before combining it with the independently written edit cases.
import assert from 'node:assert/strict';
import { lstatSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { bytes, json } from '../literal/records.mjs';
import { assets } from './assets.mjs';
import { read } from './cases.mjs';

function input(file, digest, limit) {
  assert.ok(lstatSync(file).size <= limit);
  return read(bytes(file), digest, limit);
}

if (import.meta.main) {
  const string = { type: 'string' };
  const { values: v } = parseArgs({ options: {
    models: string, 'models-sha256': string, requests: string, 'requests-sha256': string,
  } });
  const models = input(v.models, v['models-sha256'], 32768);
  const projects = await assets(models);
  if (v.requests === undefined) {
    assert.equal(v['requests-sha256'], undefined);
    const summary = [...projects.values()].map(p => ({ target: p.target, sha256: p.sha256,
      parts: p.rows.length, fields: p.fields.length, front: p.front, secondary: p.other, glbs: p.glbs }));
    process.stdout.write(json(summary));
  } else {
    const requests = input(v.requests, v['requests-sha256'], 24576);
    process.stdout.write(JSON.stringify({ models, requests }) + '\n');
  }
}
