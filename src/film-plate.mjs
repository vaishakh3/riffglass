// Scene-linear plates go straight from the path sampler to OpenEXR.
// Captions, editorial backgrounds, display fog, tone, bloom and encoding
// belong to the display copy. A visible environment is itself a light.
import { objectMattes } from './cryptomatte.mjs';
import { Diagnostic } from './diagnostic.mjs';
import { encodeExr } from './openexr.mjs';
import { traceExposure } from './path-workers.mjs';

export const exrChannels = passes => passes ? 23 : 4;

function surfacePasses(names, width, height, spatial, paths) {
  const count = width * height;
  const matte = objectMattes(names, count, paths * spatial * spatial);
  const depth = new Float32Array(count);
  const samples = paths * spatial * spatial > 65535 ? new Uint32Array(count) : new Uint16Array(count);
  const normal = new Float32Array(count * 3);
  const albedo = new Float32Array(count * 3);
  const stride = width * spatial;
  return {
    strings: matte.strings,
    add(index, sample) {
      const i = spatial === 1 ? index :
        Math.floor(index / (stride * spatial)) * width + Math.floor((index % stride) / spatial);
      matte.add(i, sample.object);
      if (!depth[i] || sample.depth < depth[i]) depth[i] = sample.depth;
      samples[i]++;
      for (let c = 0; c < 3; c++) {
        normal[i * 3 + c] += sample.normal[c];
        albedo[i * 3 + c] += sample.albedo[c];
      }
    },
    channels() {
      const channels = { Z: i => depth[i], ...matte.channels() };
      for (let i = 0; i < count; i++) {
        if (!samples[i]) continue;
        const at = i * 3;
        const length = Math.hypot(normal[at], normal[at + 1], normal[at + 2]);
        for (let c = 0; c < 3; c++) {
          if (length > 1e-7) normal[at + c] /= length;
          albedo[at + c] /= samples[i];
        }
      }
      for (let c = 0; c < 3; c++) {
        channels['normal.' + 'XYZ'[c]] = i => normal[i * 3 + c];
        channels['albedo.' + 'RGB'[c]] = i => albedo[i * 3 + c];
      }
      return channels;
    },
  };
}

// RGB is the mean over hits in the path buffer. Associate it with alpha
// before resolving a 2x2 spatial grid. Compact in place in scanline order.
function beauty({ rgb, coverage }, width, height, spatial) {
  for (let i = 0; i < width * height; i++) {
    if (spatial === 1) {
      for (let c = 0; c < 3; c++) rgb[3 * i + c] *= coverage[i];
      continue;
    }
    const top = Math.floor(i / width) * 4 * width + (i % width) * 2;
    let r = 0, g = 0, b = 0, alpha = 0;
    for (const j of [top, top + 1, top + 2 * width, top + 2 * width + 1]) {
      r += rgb[3 * j] * coverage[j];
      g += rgb[3 * j + 1] * coverage[j];
      b += rgb[3 * j + 2] * coverage[j];
      alpha += coverage[j];
    }
    rgb[3 * i] = r / 4;
    rgb[3 * i + 1] = g / 4;
    rgb[3 * i + 2] = b / 4;
    coverage[i] = alpha / 4;
  }
  return { R: i => rgb[3 * i], G: i => rgb[3 * i + 1], B: i => rgb[3 * i + 2], A: i => coverage[i] };
}

export function plateExr(timeline, times, width, height, quality, frame, fps, passes, rayTools) {
  const { spatial, rasterSize: [w, h] } = quality;
  if (w * h > 9_000_000) throw new Diagnostic('RG405', 'An OpenEXR sample grid supports up to nine million raster pixels.');
  const scenes = times.map(time => {
    const scene = timeline.sample(time);
    if (scene.kind !== 'scene3d' || !scene.tracing) {
      throw new Diagnostic('RG405', 'OpenEXR needs a traced 3D shot without picture layers. Select a traced frame, shot or range.');
    }
    const { fog } = scene.light;
    const displayFog = fog?.space === 'display' || fog?.space === 'srgb';
    return { ...scene, light: displayFog ? { ...scene.light, fog: undefined } : scene.light,
      tracing: { ...scene.tracing, denoise: false } };
  });
  const paths = scenes[0].tracing.samples * times.length;
  const aux = passes ? surfacePasses(scenes.flatMap(scene => scene.objects.map(o => o.id)), width, height, spatial, paths) : undefined;
  const raw = traceExposure(scenes, w, h, rayTools, rayTools(scenes[0]), aux);
  const planes = { ...beauty(raw, width, height, spatial), ...aux?.channels() };
  const strings = {
    software: 'Riffglass', riffglassColorSpace: 'Linear sRGB (Rec.709 primaries, D65), associated alpha',
    ...aux?.strings,
  };
  return encodeExr(width, height, planes, strings, frame, fps);
}
