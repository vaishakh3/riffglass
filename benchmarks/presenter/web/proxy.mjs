// Attach the exact verified movie from a trusted render-proxy.mjs delivery.
import { randomUUID } from 'node:crypto';
import { constants, copyFileSync, existsSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fileMetadata } from '../../../src/file-metadata.mjs';
import { verifyProxy } from './render-proxy.mjs';
import { portrait } from './profile.mjs';

export async function attach(root, file) {
  const path = resolve(root, 'config.json');
  const original = readFileSync(path, 'utf8');
  const config = JSON.parse(original);
  const proxy = 'native.mp4';
  const destination = resolve(root, proxy);
  if (config.proxy || existsSync(destination)) throw Error('A rendered proxy is already attached.');
  if (Object.entries(portrait).some(([name, value]) => config[name] !== value) ||
      ![config.fingerprint, config.wavSha256, config.takeSha256].every(x => typeof x === 'string' && /^[a-f0-9]{64}$/.test(x))) {
    throw Error('Repack this site with pack.mjs to record the performance and soundtrack checksums.');
  }
  if (fileMetadata(resolve(root, 'take.bin'))?.sha256 !== config.takeSha256) {
    throw Error('The packed live performance does not match config.json.');
  }
  const directory = dirname(dirname(resolve(file)));
  if (resolve(file) !== resolve(directory, 'build', proxy)) {
    throw Error('Pass the build/native.mp4 file from render-proxy.mjs with its manifest and WAV master.');
  }
  const { output, verification } = await verifyProxy(directory, undefined, {
    fingerprint: config.fingerprint, wavSha256: config.wavSha256,
  });
  const proxySha256 = verification.sha256;
  const temporary = resolve(root, '.config-' + randomUUID() + '.tmp');
  let copied = false;
  try {
    copyFileSync(output, destination, constants.COPYFILE_EXCL);
    copied = true;
    if (fileMetadata(destination)?.sha256 !== proxySha256) throw Error('The copied MP4 checksum differs from its manifest.');
    if (readFileSync(path, 'utf8') !== original) throw Error('The site changed during verification.');
    writeFileSync(temporary, JSON.stringify({ ...config, proxy, proxySha256 }), { flag: 'wx' });
    renameSync(temporary, path);
  } catch (error) {
    if (copied) rmSync(destination, { force: true });
    throw error;
  } finally {
    rmSync(temporary, { force: true });
  }
  return { count: config.count, fps: config.fps, proxySha256 };
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [root, file] = process.argv.slice(2);
  if (!root || !file || process.argv.length !== 4) throw Error('Pass the generated site and the matching delivery’s build/native.mp4.');
  const result = await attach(root, file);
  console.log('Attached ' + result.count + ' native frames at ' + result.fps + ' fps. SHA-256 ' + result.proxySha256);
}
