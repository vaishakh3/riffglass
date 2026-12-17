import { createGraphics } from '/src/graphics.mjs';
import { createCore } from '/src/core.mjs';
import { openGameAssets } from '/models.mjs';
import { createStageRenderer } from '/src/stage-gl.mjs';
import { threePlayer } from './shoal-three.mjs';

const layout = await fetch('/layout.json').then(r => r.json());
const [asset, bytes] = await Promise.all([
  fetch('/rig.json').then(r => r.text()), fetch(layout.morph ? '/moth.glb' : '/manta.glb').then(r => r.arrayBuffer()),
]);
const { width, height, gpu } = layout;
const surface = () => Object.assign(document.createElement('canvas'), { width, height });
const options = { alpha: false, antialias: true, preserveDrawingBuffer: true };
const graphics = createGraphics(), core = createCore();
async function riffglassPlayer(canvas) {
  let renderer;
  if (gpu) {
    const { createGPUStage } = await import('/src/stage-gpu.mjs');
    const { stageWGSL } = await import('/src/stage-wgsl.mjs');
    renderer = await createGPUStage(canvas, graphics, stageWGSL, options);
    if (!renderer) throw new Error('No WebGPU adapter.');
  } else renderer = createStageRenderer(canvas, graphics, { ...options, exclusiveContext: true });
  const begin = performance.now();
  const { program, assets, textures, id } = JSON.parse(asset);
  const decodedAssets = assets && await openGameAssets(assets, core.mapNames);
  const bank = new Map(decodedAssets?.textures ?? textures);
  const models = new Map(decodedAssets?.models);
  const evaluator = core.createEvaluator(program, { bakeTexture: key => bank.get(key), readMesh: key => models.get(key) });
  const mesh = evaluator.evaluate(id);
  const decoded = performance.now();
  const flight = layout.morph && mesh[0].shapeClips.find(clip => clip.name === 'flight');
  const period = flight && Math.max(...flight.tracks.map(track => track.keys.at(-1).time));
  if (flight && (!flight.loop || period !== 0.25)) throw new Error('Expected a quarter-second wingbeat.');
  const nodes = layout.instances.map(({ phase, ...pose }, i) => ({
    id: 'copy-' + i, mesh, pose, ...(flight ? {
      shaping: flight.tracks, shapingFrom: core.decimal(-phase), shapePeriod: period,
    } : { play: { clip: 'cruise', from: core.decimal(-phase) } }),
  }));
  const { view, background, light } = layout;
  const world = { kind: 'scene3d', nodes, view, background, light };
  const end = performance.now();
  return {
    canvas, gl: renderer.gl, profile: renderer.profile, ready: renderer.ready,
    setup: { modelMs: decoded - begin, copiesMs: end - decoded },
    draw(tick) {
      const frame = core.sampleScene(world, core.fraction(BigInt(tick), 60n));
      renderer.render(frame);
      return frame;
    },
    stats() {
      const { draws, calls, resolvePasses = 0, triangles, culled, jointPoses, joints, jointBytes, geometryBytes,
        morphActors, morphPoses, morphTargets, morphMeshes, morphBytes } = gpu ? renderer.stats : renderer.stats();
      if (culled || jointPoses !== nodes.length) throw new Error('Culled an actor or shared a phase.');
      if (flight && (joints || morphActors !== nodes.length || morphPoses !== nodes.length || morphTargets !== 4 || morphMeshes !== 1)) {
        throw new Error('The shared morph draw is missing an instance, a phase or a target.');
      }
      return { draws: (draws ?? calls) + resolvePasses, extra: resolvePasses, triangles, jointPoses, joints, jointBytes, geometryBytes,
        ...(flight && { morphActors, morphPoses, morphTargets, morphMeshes, morphBytes }) };
    },
  };
}
function profile(player) {
  if (gpu) return player.profile;
  const { gl } = player, ext = gl.getExtension('WEBGL_debug_renderer_info');
  return { adapter: gl.getParameter(ext?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER),
    samples: gl.getParameter(gl.SAMPLES), version: gl.getParameter(gl.VERSION), attributes: gl.getContextAttributes() };
}
const pixels = new Uint8Array(width * height * 4);
async function completed(player, tick, capture = false) {
  const start = performance.now();
  const frame = player.draw(tick);
  const submitted = performance.now();
  let copy;
  if (gpu) {
    if (capture) {
      copy = surface();
      copy.getContext('2d').drawImage(player.canvas, 0, 0);
    }
    await player.ready();
  } else {
    const { gl } = player;
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
  }
  const end = performance.now();
  if (!gpu && (player.gl.getError() || player.gl.isContextLost())) throw new Error('WebGL failure.');
  const png = capture && (copy ?? player.canvas).toDataURL().split(',')[1];
  return { submit: submitted - start, complete: end - start, stats: player.stats(), png, frame };
}

const players = {};
const first = {};
for (const name of layout.start) {
  const player = players[name] = await (name === 'three' ? threePlayer(surface(), options, bytes, layout) : riffglassPlayer(surface()));
  const { submit, complete, stats } = await completed(player, 0);
  first[name] = { ...player.setup, submit, complete, stats };
}
const geometry = mesh => {
  const { vertices, stride, indices } = graphics.stageGeometry(mesh);
  const positions = new Float32Array(vertices.length / stride * 3);
  for (let i = 0, j = 0; i < vertices.length; i += stride, j += 3) positions.set(vertices.subarray(i, i + 3), j);
  return { positions, indices };
};
window.shoal = {
  first,
  profile: { riffglass: profile(players.riffglass), three: profile(players.three), revision: players.three.revision,
    isolated: crossOriginIsolated, dpr: devicePixelRatio },
  async compare(tick) {
    const { frame, ...riffglass } = await completed(players.riffglass, tick, true);
    const { frame: _, ...three } = await completed(players.three, tick, true);
    const check = players.three.checkVertices(frame, geometry, Math.ceil(layout.instances.length / 8));
    return { riffglass, three, ...check };
  },
  async measure(name, indices) {
    const player = players[name];
    await completed(player, indices.at(-1));
    const results = [];
    for (const tick of indices) {
      const { submit, complete, stats } = await completed(player, tick);
      if (stats.morphBytes) throw new Error('Repeated upload of the target table.');
      results.push([submit, complete, stats.triangles, stats.draws, stats.jointBytes ?? null, stats.geometryBytes ?? null]);
    }
    return results;
  },
};
