import { coreTools } from '../src/core.mjs';

// The benchmark browser can only import files on the local route list.
// Include static dependencies even when this scene never calls them.
export function shoalModules(gpu) {
  return ['core.mjs', 'collision3d.mjs', 'graphics.mjs', 'morph-stream.mjs', 'audio-mix.mjs', 'web-audio.mjs',
    'stage-gl.mjs', ...Object.keys(coreTools), ...gpu ? ['stage-gpu.mjs', 'stage-wgsl.mjs'] : []];
}
