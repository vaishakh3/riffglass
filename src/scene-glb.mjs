// A static frame freezes deformers. An animated shot keeps local joint
// and morph channels. Both keep object poses in world space.
import { encodeGlbScene, graphics, linearColor } from './artifacts.mjs';
import { textureFromPixels } from './texture-assets.mjs';
import { freezeSurfaces } from './freeze-surface.mjs';
import { Diagnostic } from './diagnostic.mjs';
import { core } from './project.mjs';
import { jointChannels } from './skeleton.mjs';

const radians = Math.PI / 180;
const negate = axis => axis.map(n => -n);
const origin = [0, 0, 0];
const punctual = 'KHR_lights_punctual';

// glTF cameras and spots face -Z. Choose the largest component of the
// quaternion as divisor so that half turns and top views are well defined.
function orientation(view) {
  const { right: [a, d, g], up: [b, e, h], forward } = graphics.cameraBasis(view);
  const [c, f, i] = negate(forward);
  const trace = a + e + i;
  const q = trace > 0 ? [h - f, c - g, d - b, 1 + trace] :
    a > e && a > i ? [1 + a - e - i, b + d, c + g, h - f] :
      e > i ? [b + d, 1 - a + e - i, f + h, c - g] : [c + g, f + h, 1 - a - e + i, d - b];
  const length = Math.hypot(...q);
  return q.map(value => value / length);
}

function camera(view, aspectRatio) {
  const lens = { znear: 0.05, zfar: 50000 };
  if (view.mode === 'perspective') {
    return { type: view.mode, perspective: { yfov: view.size * radians, aspectRatio, ...lens } };
  }
  return { type: view.mode, orthographic: { xmag: view.size * aspectRatio / 2, ymag: view.size / 2, ...lens } };
}

function graphForGlb(scene, width, height, animated = false) {
  if (scene?.kind !== 'scene3d' || !scene.objects.length) {
    throw new Diagnostic('RG405', 'Choose one 3D shot or stage recording with visible objects and no picture layers for GLB.');
  }
  if (![width, height].every(side => Number.isInteger(side) && side >= 1 && side <= 8192)) {
    throw new Diagnostic('RG405', 'Choose a width and height from 1 to 8192 pixels.');
  }
  const { view, light } = scene;
  const models = [], nodes = [], lights = [];
  const shared = new Map(), actors = new Map(), rigs = new Map();
  const omitted = new Set(['background', 'sound']);
  let triangles = 0, storedTriangles = 0;
  for (const object of scene.objects) {
    if (animated && object.waved) throw new Diagnostic('RG405', 'Animated GLB cannot store a changing water grid. Use --frame to freeze the surface.');
    const mesh = object.instance?.mesh ?? object.mesh;
    if (animated && mesh.some(part => part.waves)) throw new Diagnostic('RG405', 'Animated GLB cannot store a changing water grid. Use --frame to freeze the surface.');
    const spatial = mesh.some(part => part.fields && !core.fieldTools.flat(part.fields));
    if (animated && (spatial || mesh.some(part => part.fields?.code.some(([op]) => op === 'time')))) {
      throw new Diagnostic('RG405', 'Animated GLB needs UV-only materials. Use --frame to freeze a time, world or camera-dependent field.');
    }
    // A surface that sees world space can differ between two instances.
    const identity = spatial ? object : mesh;
    const rotation = core.rotation(object.yaw, object.instance?.spin);
    const seen = object.playback ? actors : shared;
    const count = core.triangleCount(mesh);
    triangles += count;
    if (!seen.has(identity)) {
      storedTriangles += count;
      seen.set(identity, models.length);
      const shapes = animated && !object.playback ? [...new Set(mesh.flatMap(part => part.shapes?.map(shape => shape.name) ?? []))] : [];
      models.push({ name: object.id, mesh, shapes, rigged: Boolean(object.playback),
        ...(spatial && { rotation, position: object.position, scale: object.scale }) });
      if (mesh.some(part => part.noShadow)) omitted.add('shadow settings');
      if (mesh.some(part => part.mirror)) omitted.add('mirror and water shading');
    }
    const index = seen.get(identity);
    const { shapes } = models[index];
    const weights = shapes.length ? new Map(object.shaped?.amounts) : undefined;
    if (object.playback) rigs.set(nodes.length, jointChannels(mesh[0].skin, object.playback));
    nodes.push({
      name: object.id, mesh: index, translation: object.position, rotation, scale: [object.scale, object.scale, object.scale],
      ...(weights && { weights: shapes.map(name => weights.get(name) ?? 0) }),
    });
  }

  const names = new Set(nodes.map(node => node.name));
  function unique(base) {
    let value = base;
    for (let i = 2; names.has(value); i++) value = base + '-' + i;
    names.add(value);
    return value;
  }
  const name = unique('Camera');
  const cameras = [{ name, ...camera(view, width / height) }];
  nodes.push({ name, camera: 0, translation: view.eye, rotation: orientation(view) });

  function lamp(label, source, at, toward) {
    const name = unique(label);
    nodes.push({
      name, ...(at && { translation: at }),
      ...(toward && { rotation: orientation({ eye: origin, target: toward }) }),
      extensions: { [punctual]: { light: lights.length } },
    });
    lights.push({ name, ...source });
  }
  if (light?.sunStrength > 0) {
    lamp('Sun', { type: 'directional', color: linearColor(light.sun), intensity: light.sunStrength * Math.PI }, undefined, negate(light.toSun));
  }
  for (const { at, toward, strength, color, reach, angle, soft } of light?.lamps ?? []) {
    // glTF requires a strictly positive penumbra even for hard edges.
    const outerConeAngle = angle * radians;
    const spot = toward && { outerConeAngle, innerConeAngle: outerConeAngle * (1 - Math.max(soft, 1e-6)) };
    lamp(spot ? 'Spot' : 'Point', {
      type: spot ? 'spot' : 'point', color: linearColor(color), intensity: strength * Math.PI, range: reach,
      ...(spot && { spot }),
    }, at, toward);
  }
  if (!light) omitted.add('preview shading');
  if (light?.skyStrength || light?.ground || light?.image) omitted.add('environment lighting');
  if (light?.fog) omitted.add('fog');
  if (light?.water) omitted.add('underwater lighting');
  if (light?.panels) omitted.add('rectangular lights');
  if (light?.shadows || light?.lamps?.some(lamp => lamp.shadows)) omitted.add('shadow settings');
  if (light?.bloom || light?.tone || light?.exposure) omitted.add('display effects');
  if (view.lens) omitted.add('depth of field');
  if (scene.tracing) omitted.add('path tracing settings');
  if (scene.caption || scene.timedSubtitle) omitted.add('captions');
  const description = {
    units: 'meters', coordinates: 'right-handed-y-up', objects: scene.objects.length,
    meshes: models.length, triangles, storedTriangles, camera: name, lights: lights.length,
    omitted: [...omitted],
  };
  return { models, nodes, cameras, lights, rigs, description, background: scene.background, view, time: scene.fieldTime };
}

function delivery(graph, animation) {
  const description = { ...graph.description, ...(animation && { animation: animation.summary }) };
  const { models, report } = freezeSurfaces(graph.models, core, textureFromPixels, graph);
  if (report) description.surfaceBake = report;
  const extras = { riffglass: { background: graph.background, ...description } };
  return { description, encode: copyright => encodeGlbScene({ ...graph, models, animation, extras }, copyright) };
}

export function stageForGlb(scene, width, height) {
  return delivery(graphForGlb(scene, width, height));
}

// Bare GLTFLoader plays node transforms and morph weights. A viewer with
// KHR_animation_pointer also gets animated lens and photometric quantities.
// Mark each pointer in the report so default-only viewers can be identified.
function channels(graph) {
  const tracks = [];
  for (const [node, value] of graph.nodes.entries()) {
    for (const path of ['translation', 'rotation', 'scale', 'weights']) {
      if (value[path]) tracks.push({ node, path, read: frame => frame.nodes[node][path] });
    }
    if (graph.rigs.has(node)) {
      for (const [index, { path, joint }] of graph.rigs.get(node).entries()) {
        tracks.push({ node, path, joint, read: frame => frame.rigs.get(node)[index].value });
      }
    }
  }
  const { type } = graph.cameras[0];
  for (const field of type === 'perspective' ? ['yfov'] : ['xmag', 'ymag']) {
    tracks.push({ pointer: `/cameras/0/${type}/${field}`, read: frame => [frame.cameras[0][type][field]] });
  }
  for (const [index, light] of graph.lights.entries()) {
    const prefix = `/extensions/${punctual}/lights/${index}/`;
    tracks.push({ pointer: prefix + 'color', read: frame => frame.lights[index].color });
    tracks.push({ pointer: prefix + 'intensity', read: frame => [frame.lights[index].intensity] });
    if (light.range) tracks.push({ pointer: prefix + 'range', read: frame => [frame.lights[index].range] });
    if (light.spot) for (const field of ['innerConeAngle', 'outerConeAngle']) {
      tracks.push({ pointer: prefix + 'spot/' + field, read: frame => [frame.lights[index].spot[field]] });
    }
  }
  return tracks;
}

function sameCast(graph, frame, index) {
  const reject = message => {
    throw new Diagnostic('RG405', `Frame ${index} changes ${message}. Use a shorter range or freeze one frame for GLB.`);
  };
  if (graph.nodes.length !== frame.nodes.length || graph.lights.length !== frame.lights.length) reject('the set of nodes');
  if (graph.cameras[0].type !== frame.cameras[0].type) reject('the camera projection');
  if (graph.lights.some((light, i) => light.type !== frame.lights[i].type)) reject('a light type');
  if (graph.rigs.size !== frame.rigs.size) reject('the set of skeletons');
  for (let node = 0; node < graph.description.objects; node++) {
    const a = graph.nodes[node], b = frame.nodes[node];
    if (a.name !== b.name) reject('the objects or their order');
    if (graph.models[a.mesh].mesh !== frame.models[b.mesh].mesh) reject(`the mesh of ${a.name}`);
    if (graph.rigs.has(node) !== frame.rigs.has(node)) reject(`the skeleton of ${a.name}`);
  }
}

function record(track, frame, at, count) {
  const values = track.read(frame);
  if (at === 0) {
    track.first = values.map(Math.fround);
    track.previous = track.first;
    return;
  }
  // q and -q represent the same rotation. Write one continuous hemisphere
  // so readers doing component interpolation never cross the zero vector.
  let sign = 1;
  if (track.path === 'rotation') {
    const q = track.previous;
    if (values[0] * q[0] + values[1] * q[1] + values[2] * q[2] + values[3] * q[3] < 0) sign = -1;
  }
  const width = values.length;
  if (!track.data) {
    if (track.first.every((v, i) => v === Math.fround(sign * values[i]))) return;
    track.data = new Float32Array((count + 1) * width);
    for (let i = 0; i < at; i++) track.data.set(track.first, i * width);
  }
  for (let i = 0; i < width; i++) track.data[at * width + i] = sign * values[i];
  if (track.path === 'rotation') track.previous = track.data.subarray(at * width, at * width + width);
}

export function motionForGlb(timeline, fps, first, last, width, height, name) {
  const total = Number(core.ceil(core.mul(timeline.duration, fps)));
  const count = last - first;
  if (!Number.isSafeInteger(first) || !Number.isSafeInteger(last) || first < 0 || count < 1 || last > total) {
    throw new Diagnostic('RG405', `Choose a non-empty GLB animation range within 0:${total}.`);
  }
  // A join must never become a pan to the next camera or a jump between
  // unrelated sets that happen to share object names.
  const start = core.frameTime(first, fps);
  const finish = core.frameTime(last - 1, fps);
  if (!timeline.segments.some(segment => core.compare(segment.start, start) <= 0 && core.compare(segment.end, finish) > 0)) {
    throw new Diagnostic('RG405', 'Animated GLB needs a single shot. Select a --shot, a --range within one clip or a single --frame.');
  }
  const at = index => graphForGlb(timeline.sample(core.frameTime(index, fps), { animated: true }), width, height, true);
  const graph = at(first);
  const possible = channels(graph);
  for (const track of possible) record(track, graph, 0, count);
  if ((count + 1) * possible.reduce((sum, track) => sum + track.first.length, 0) > 16_777_216) {
    throw new Diagnostic('RG405', 'The animated GLB channel grid exceeds 64 MiB. Choose a shorter range.');
  }
  const times = new Float32Array(count + 1);
  const omitted = new Set(graph.description.omitted);
  for (let i = 1; i < count; i++) {
    const frame = at(first + i);
    sameCast(graph, frame, first + i);
    for (const track of possible) record(track, frame, i, count);
    for (const entry of frame.description.omitted) omitted.add(entry);
    times[i] = core.asNumber(core.frameTime(i, fps));
  }
  graph.description.omitted = [...omitted];
  // The last pose is visible for its full frame, even if the source ends
  // partway through the last frame. All channels share one clock.
  times[count] = core.asNumber(core.frameTime(count, fps));
  const tracks = possible.filter(track => track.data);
  for (const track of tracks) {
    const width = track.first.length;
    track.data.copyWithin(count * width, (count - 1) * width, count * width);
  }
  const pointers = tracks.filter(track => track.pointer).map(track => track.pointer);
  const summary = { name, range: [first, last], fps: core.show(fps), seconds: core.asNumber(core.frameTime(count, fps)),
    channels: tracks.length, skeletons: graph.rigs.size, ...(pointers.length && { pointers }) };
  return delivery(graph, { summary, times, tracks });
}
