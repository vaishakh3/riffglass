// A calibration project with four tone bursts and two morphing boxes.
// Exercise the editor without installing a synthesizer or building a face.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { version } from '../../../../src/project.mjs';

export function example(folder) {
  mkdirSync(folder);
  mkdirSync(join(folder, 'media/objects'), { recursive: true });
  const put = (name, data) => writeFileSync(join(folder, name), data, { flag: 'wx' });
  const save = (name, data) => put(name, JSON.stringify(data) + '\n');
  const hash = bytes => createHash('sha256').update(bytes).digest('hex');
  const pcm = Buffer.alloc(4 * 240000);
  const words = ['One', 'two', 'One', 'more'].map((word, n) => {
    const startSample = [24000, 48000, 96000, 117600][n];
    const endSample = startSample + 16800;
    for (let i = startSample; i < endSample; ++i) {
      const edge = Math.min(1, (i - startSample) / 500, (endSample - i) / 500);
      const sample = Math.round(edge * 3700 * Math.sin(2 * Math.PI * i * (280 + n * 65) / 48000));
      pcm.writeInt16LE(sample, 4 * i);
      pcm.writeInt16LE(sample, 4 * i + 2);
    }
    return { word, startSample, endSample };
  });
  const source = hash(pcm);
  const metadata = { format: 'riffglass.media/1', kind: 'audio', source, width: 0, height: 0, frames: 0, samples: 240000 };
  const media = Buffer.concat([Buffer.from(JSON.stringify(metadata) + '\n'), pcm]);
  const voice = 'media/objects/' + hash(media) + '.rgmedia';
  put(voice, media);
  save('riffglass.json', { format: 1, entry: 'main.rg' });
  save('riffglass.lock.json', { format: 1, toolchain: version, dependencies: [] });
  save('speech.json', { line: 'One two. One more?', sampleRate: 48000, samples: 240000, sha256: source,
    words });
  put('main.rg', `// Four calibration tones. The two boxes follow the same gesture.
input audio: Media = mediaFile("${voice}")
const gesture = [shapeKey(0s, 0.1), shapeKey(900ms, 0.35), shapeKey(2500ms, 0.3), shapeKey(5s, 0.12)]
const block = box(0.3m, 0.1m, 0.1m).withShape("brow", box(0.3m, 0.3m, 0.1m))
const leftBlock = block.withShapeClip("read", "brow", gesture)
const rightBlock = block.withShapeClip("read", "brow", gesture)
const left = object3d("left", leftBlock, point3(-0.25m, 0m, 0m)).playing("read")
const right = object3d("right", rightBlock, point3(0.25m, 0m, 0m)).playing("read")
const lens = perspective(point3(0m, 0m, 4m), point3(0m, 0m, 0m), 28deg)
const shot = scene3d([left, right], lens, "#345461")
video Practice { sequence [sceneShot(shot, 5s).narrate(audio, at = 0s)] }
export Practice to "practice.mp4" at 24fps
`);
}

if (process.argv[1] && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.length !== 3) throw Error('Pass a new project directory.');
  example(process.argv[2]);
}
