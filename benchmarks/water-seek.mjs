// Measure the actual numerical grid work, independent of machine load or graphics adapter.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { waveMesh } from '../src/waves.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
export function waterStudy(plain = false) {
  const pool = { width: 12, depth: 9, cells: 96, speed: 3, fade: 3.2, ...(plain && { plain }) };
  const waves = [{ pool },
    { x: -2.1, z: 1, start: 0, amplitude: 0.28, reach: 1.8 },
    { x: 2.5, z: -1, start: 0.43, push: 1.4, press: 0.11, reach: 0.85 },
    { x: -4.5, z: -3, toX: 3.9, toZ: 2.5, start: 0.2, lasts: 4.1, reach: 0.57, amplitude: 0.14 },
  ];
  const polygons = Array.from({ length: 12 * 9 }, (_, i) => {
    const x = i % 12 - 6, z = Math.floor(i / 12) - 4.5;
    return [[x, 0, z], [x, 0, z + 1], [x + 1, 0, z + 1], [x + 1, 0, z]];
  });
  return { waves, center: [0, 0, 0], polygons };
}

export function seekStudy({ plain = false, solver = waveMesh } = {}) {
  const part = waterStudy(plain);
  const ordered = Array.from({ length: 49 }, (_, i) => i / 8);
  const shuffled = ordered.map((_, i) => ordered[(i * 23 + 48) % ordered.length]);
  const run = (times, checkpointBytes) => {
    const context = { checkpointBytes, stats: {} };
    const pictures = new Map();
    for (const t of times) {
      const { polygons, center, normals } = solver(part, t, context);
      pictures.set(t, sha(JSON.stringify([center, polygons, normals])));
    }
    const hash = sha(ordered.map(t => pictures.get(t)).join(''));
    return { hash, ...context.stats };
  };
  const result = { rule: plain ? 'plain' : 'even', pool: part.waves[0].pool, times: ordered, shuffled,
    sequential: run(ordered), fromStart: run(shuffled, 0), withCheckpoints: run(shuffled) };
  if (new Set([result.sequential.hash, result.fromStart.hash, result.withCheckpoints.hash]).size !== 1) {
    throw new Error('Seeking changed the simulated surface.');
  }
  return result;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const report = { node: process.version, solver: sha(readFileSync(new URL('../src/waves.mjs', import.meta.url))),
    trials: [seekStudy(), seekStudy({ plain: true })] };
  if (process.argv[2]) {
    mkdirSync(dirname(process.argv[2]), { recursive: true });
    writeFileSync(process.argv[2], JSON.stringify(report, null, 2) + '\n');
  } else console.log(JSON.stringify(report, null, 2));
}
