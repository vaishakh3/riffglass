// Input binding shared by sampling, final assembly and independent replay.
// Only read the fixed presenter files. Model names in the record are data.
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const models = ['brows', 'eyes', 'face', 'hair', 'oral', 'outfit'];
const hash = b => createHash('sha256').update(b).digest('hex');

function regular(name, limit) {
  const stat = lstatSync(name);
  if (!stat.isFile() || stat.size > limit) throw Error('Expected a bounded regular file: ' + name);
  return readFileSync(name);
}

export function takeDigest(project) {
  const seal = createHash('sha256');
  const bytes = file => regular(join(project, file), 32 * 1024 * 1024);
  const metadata = bytes('performance.json');
  const take = JSON.parse(metadata);
  if (!take.models || Object.keys(take.models).sort().join(' ') !== models.join(' ')) {
    throw Error('Expected the six presenter models from build.py.');
  }
  for (const key of models) {
    const data = bytes(key + '.glb');
    const info = take.models[key];
    if (info?.bytes !== data.length || info.sha256 !== hash(data)) {
      throw Error('Changed model: ' + key + '.glb. Rebuild and capture again.');
    }
  }
  if (Object.hasOwn(take, 'nativeRoom')) {
    const set = bytes('seat.glb');
    if (!take.nativeWindow || take.nativeRoom?.bytes !== set.length || take.nativeRoom.sha256 !== hash(set)) {
      throw Error('Changed native set. Rebuild and capture again.');
    }
  }
  seal.update(metadata).update(bytes('main.rg')).update(bytes('guides.npz'));
  return seal.digest('hex');
}

export function renderRecord(project, folder, pictures) {
  const recipe = regular(join(folder, 'render.json'), 128 * 1024);
  const { version, shot, capture } = JSON.parse(recipe);
  if (version !== 1 || shot?.name !== 'Mira' || shot.width !== pictures.width || shot.height !== pictures.height ||
      shot.frames !== 120 || shot.fps !== 24 || shot.seconds !== 5 || !/^[0-9a-f]{64}$/.test(capture) ||
      shot.take !== takeDigest(project)) {
    throw Error('The Cycles render does not match this project or image format.');
  }
  const renderSha256 = hash(recipe);
  for (let i = 0; i < shot.frames; ++i) {
    const id = String(i).padStart(4, '0');
    const record = JSON.parse(regular(join(folder, '.frames', id + '.json'), 4096));
    if (record.render !== renderSha256 || record.files?.[id + '.png'] !== pictures.checksums[i]) {
      throw Error('Render receipt does not match this project or frame ' + id + '.png.');
    }
  }
  return { renderSha256, capture };
}
