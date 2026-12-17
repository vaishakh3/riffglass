// Called only by screening.py on a new, private staging directory.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync, gzipSync } from 'node:zlib';
import { deserialize, serialize } from '../stream.mjs';
import { assemble, schema, separate } from './shared.mjs';

const hash = data => createHash('sha256').update(data).digest('hex');
const gzip = raw => gzipSync(raw, { level: 4 });
const decode = data => deserialize(data.buffer.slice(data.byteOffset, data.byteOffset + data.length));

export function share(players) {
  if (players.length !== 2 || players[0].config.line === players[1].config.line) throw Error('Expected two portrait players.');
  let identity, packed, sha256;
  const playersOut = players.map(({ bytes, config }, index) => {
    const { portraitId, takeSha256: sourceSha256, count, fps, line } = config;
    if (typeof portraitId !== 'string' || !portraitId || config.shared !== undefined || hash(bytes) !== sourceSha256) {
      throw Error('Expected an unchanged, standalone portrait player.');
    }
    const raw = gunzipSync(bytes, { maxOutputLength: 128 << 20 });
    const take = decode(raw);
    if (!['mira.web/1', 'mira.web/2'].includes(take.format) || take.line !== line ||
        !Array.isArray(take.frames) || take.frames.length !== count || take.fps !== fps ||
        !Array.isArray(take.images) || !Array.isArray(take.actors) || !take.actors.length ||
        !(take.voice instanceof Int16Array) || take.sampleRate !== 48000 || take.voice.length !== count * 4000) {
      throw Error('The serialized take differs from the reading.');
    }
    const { identity: model, motion } = separate(take);
    const encoded = serialize({ portraitId, ...model });
    if (!index) {
      identity = encoded;
      packed = gzip(identity);
      sha256 = hash(packed);
    } else if (!Buffer.from(identity.buffer).equals(encoded)) {
      throw Error('The two readings have different portrait geometry or materials.');
    }
    const track = serialize({ identitySha256: sha256, sourceSha256, ...motion });
    // The same functions run in the browser. Prove both joins against the
    // complete source, including the typed array order and padding.
    if (!raw.equals(serialize(assemble(deserialize(identity.buffer), deserialize(track.buffer))))) {
      throw Error('The shared portrait changed the original take.');
    }
    const data = gzip(track);
    const shared = { schema, src: index ? '../identity.bin' : './identity.bin', sha256, sourceSha256 };
    return { bytes: data, config: { ...config, takeSha256: hash(data), shared } };
  });
  return { identity: packed, players: playersOut };
}

function main(root, a, b) {
  if (!root || !a || !b || process.argv.length !== 5) throw Error('Expected screening stage and two take files.');
  const sites = [root, join(root, 'b')];
  const configs = JSON.parse(readFileSync(0, 'utf8'));
  const result = share([a, b].map((src, i) => ({ bytes: readFileSync(src), config: configs[i] })));
  writeFileSync(join(root, 'identity.bin'), result.identity, { flag: 'wx' });
  for (const [i, site] of sites.entries()) {
    const { config, bytes } = result.players[i];
    writeFileSync(join(site, 'take.bin'), bytes, { flag: 'wx' });
    writeFileSync(join(site, 'config.json'), JSON.stringify(config), { flag: 'wx' });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main(...process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
