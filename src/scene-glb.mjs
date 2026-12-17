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

function orientation(view) {
  return core.basisTurn(graphics.cameraBasis(view));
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
      const shapes = animated ? [...new Set(mesh.flatMap(part => part.shapes?.map(shape => shape.name) ?? []))] : [];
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
  if (light?.mist) omitted.add('volumetric mist');
  if (light?.panels) omitted.add('rectangular lights');
  if (light?.shadows || light?.spheres || light?.lamps?.some(lamp => lamp.shadows)) omitted.add('shadow settings');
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

// Instance tables replace per-object nodes only on request. Keep transparent
// draws independently sortable, and never combine distinct mesh identities.
function groupInstances(graph) {
  const groups = new Map();
  for (const node of graph.nodes) {
    if (node.mesh === undefined) continue;
    if (!groups.has(node.mesh)) groups.set(node.mesh, []);
    groups.get(node.mesh).push(node);
  }
  let batches = 0, placements = 0;
  for (const [index, members] of groups) {
    if (members.length < 2 ||
        graph.models[index].mesh.some(part => part.opacity || part.material?.glass)) {
      groups.delete(index);
      continue;
    }
    batches++;
    placements += members.length;
  }
  const nodes = [];
  for (const node of graph.nodes) {
    const group = groups.get(node.mesh);
    if (!group) nodes.push(node);
    else if (group[0] === node) nodes.push({ name: node.name, mesh: node.mesh, instances: group });
  }
  graph.nodes = nodes;
  graph.description.instancing = { batches, placements, individual: graph.description.objects - placements };
}

export function stageForGlb(scene, width, height, options = {}) {
  if (!options || typeof options !== 'object' || ![Object.prototype, null].includes(Object.getPrototypeOf(options)) ||
      Reflect.ownKeys(options).some(key => key !== 'instancing') ||
      (options.instancing !== undefined && typeof options.instancing !== 'boolean')) {
    throw new Diagnostic('RG405', 'Frame GLB options accept only a boolean instancing flag.');
  }
  const graph = graphForGlb(scene, width, height);
  if (options.instancing) groupInstances(graph);
  return delivery(graph);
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

function record(track, values, at, count) {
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

// Count actual timeline evaluations for preflight and export. An ordinary
// clip holds the last displayed pose. A loop samples the last interval too.
// Both reuse an existing pose at the duration key.
export function glbSamples(count, subdivisions = 1, loop = false) {
  if (!Number.isInteger(subdivisions) || subdivisions < 1 || subdivisions > 8) {
    throw new Diagnostic('RG405', 'Choose an integer from 1 to 8 for GLB subdivisions.');
  }
  if (typeof loop !== 'boolean') throw new Diagnostic('RG405', 'Choose true or false for GLB loop.');
  if (loop && count < 2) throw new Diagnostic('RG405', 'A GLB loop needs at least two frames.');
  return loop ? count * subdivisions : (count - 1) * subdivisions + 1;
}

// Turn authored source keys into offsets from the selected first frame.
// Keep only the extra offsets. A long ordinary grid stays implicit.
function motionOffsets(segment, start, finish, rate, budget) {
  const { clip } = segment;
  if (clip?.kind !== 'scene3d') throw new Diagnostic('RG405', 'Motion keys need an authored 3D shot.');
  const origin = core.add(clip.start, core.mul(core.sub(start, segment.start), clip.speed));
  const span = core.sub(finish, start);
  const extra = new Map();
  let visited = 0;
  function add(keys, from = core.zero) {
    if ((visited += keys.length) > 65_536) throw new Diagnostic('RG405', 'Motion keys can inspect up to 65,536 authored keys.');
    for (const { time } of keys) {
      const numeric = typeof time === 'number';
      if (numeric && !Number.isFinite(time)) throw new Diagnostic('RG405', 'Motion keys need finite times.');
      const local = core.add(from, numeric ? core.decimal(time) : time);
      const offset = core.div(core.sub(local, origin), clip.speed);
      if (offset.n <= 0n || core.compare(offset, span) >= 0) continue;
      const step = core.mul(offset, rate);
      if (step.d === 1n) continue;
      // Shape and joint keys store binary64 seconds. A rational frame
      // such as 1/24 can represent precisely the same source key.
      if (numeric) {
        const nearest = core.frameTime((step.n + step.d / 2n) / step.d, rate);
        const stamp = core.add(origin, core.mul(nearest, clip.speed));
        if (core.asNumber(core.sub(stamp, from)) === time) continue;
      }
      // Pose keys retain fractions. Prefer one over the same joint or
      // morph time in binary64, even when it falls between frames.
      const seconds = core.asNumber(offset);
      if (!numeric || !extra.has(seconds)) extra.set(seconds, { offset, before: Number(core.ceil(step)) });
      if (extra.size > budget) throw new Diagnostic('RG405', 'Motion keys allow up to 4,096 extra samples within the eight-subdivision budget.');
    }
  }
  function shapes(tracks, from) {
    for (const track of tracks ?? []) {
      if (track.easing !== 'linear') throw new Diagnostic('RG405', 'Motion keys need linear shape tracks.');
      add(track.keys, from);
    }
  }
  for (const node of clip.scene.nodes) {
    if (node.keys) add(node.keys);
    if (node.shapePeriod) throw new Diagnostic('RG405', 'Motion keys need non-looping shape clips.');
    shapes(node.shaping, node.shapingFrom);
    if (!node.play) continue;
    const { from, clip: name, blend } = node.play;
    const { skin, shapeClips } = node.mesh[0];
    const action = skin.clips.find(entry => entry.name === name);
    if (!action.keys || action.loop || blend) throw new Diagnostic('RG405', 'Motion keys need unblended, non-looping authored joint clips.');
    add(action.keys, from);
    shapes(shapeClips?.find(entry => entry.name === name)?.tracks, from);
  }
  return [...extra.values()].sort((a, b) => core.compare(a.offset, b.offset));
}

export function motionForGlb(timeline, fps, first, last, width, height, name, subdivisions = 1, loop = false, motionKeys = false) {
  const total = Number(core.ceil(core.mul(timeline.duration, fps)));
  if (!Number.isSafeInteger(first) || !Number.isSafeInteger(last) || first < 0 || first >= last || last > total) {
    throw new Diagnostic('RG405', `Choose a non-empty GLB animation range within 0:${total}.`);
  }
  const count = last - first;
  const regular = glbSamples(count, subdivisions, loop);
  if (typeof motionKeys !== 'boolean') throw new Diagnostic('RG405', 'Choose true or false for GLB motionKeys.');
  const limit = 16_777_216; // 64 MiB in Float32 elements
  const tooLarge = () => new Diagnostic('RG405', 'The animated GLB channel grid exceeds 64 MiB. Choose a shorter range or fewer subdivisions.');
  if (regular + 1 > limit) throw tooLarge();
  // A join must never become a pan to the next camera or a jump between
  // unrelated sets that happen to share object names.
  const start = core.frameTime(first, fps);
  const finish = core.frameTime(loop ? last : last - 1, fps);
  const contains = segment => {
    const end = core.compare(segment.end, finish);
    return core.compare(segment.start, start) <= 0 && (loop ? end >= 0 : end > 0);
  };
  const segment = timeline.segments.find(contains);
  if (!segment) {
    if (loop) throw new Diagnostic('RG405', 'A GLB loop needs complete frames within a single shot. End the range before a cut or partial final frame.');
    throw new Diagnostic('RG405', 'Animated GLB needs a single shot. Select a --shot, a --range within one clip or a single --frame.');
  }
  if (loop && timeline.overlays?.some(layer => layer.opacity &&
      core.compare(layer.start, finish) < 0 && core.compare(layer.end, start) > 0)) {
    throw new Diagnostic('RG405', 'A GLB loop needs one 3D shot without picture layers across the entire range.');
  }
  const at = time => graphForGlb(timeline.sample(time, { animated: true }), width, height, true);
  const rate = core.mul(fps, core.fraction(BigInt(subdivisions)));
  const extra = motionKeys
    ? motionOffsets(segment, start, finish, rate, Math.min(4096, glbSamples(count, 8, loop) - regular)) : [];
  const samples = regular + extra.length;
  if (samples + 1 > limit) throw tooLarge();
  const graph = at(start);
  const possible = channels(graph);
  for (const track of possible) record(track, track.read(graph), 0, samples);
  // Count every possible channel, even if it only changes late in the shot.
  // Keep the existing 64 MiB channel budget. With at least one object
  // and a camera the shared time array is much smaller than the channels.
  const stride = possible.reduce((sum, track) => sum + track.first.length, 0);
  if ((samples + 1) * stride > limit) throw tooLarge();
  const times = new Float32Array(samples + 1);
  const duration = core.frameTime(count, fps);
  const omitted = new Set(graph.description.omitted);
  for (let i = 1, j = 0; i <= samples; i++) {
    const step = i - j;
    const offset = i === samples ? duration : extra[j]?.before === step ? extra[j++].offset : core.frameTime(step, rate);
    times[i] = core.asNumber(offset);
    if (!Number.isFinite(times[i]) || times[i] <= times[i - 1]) {
      throw new Diagnostic('RG405', 'Animation times must increase in GLB precision. Choose a shorter range or fewer subdivisions.');
    }
    if (i === samples) break;
    const frame = at(core.add(start, offset));
    sameCast(graph, frame, first + (motionKeys ? core.asNumber(core.mul(offset, fps)) : i / subdivisions));
    for (const track of possible) record(track, track.read(frame), i, samples);
    for (const entry of frame.description.omitted) omitted.add(entry);
  }
  graph.description.omitted = [...omitted];
  const tracks = possible.filter(track => track.data);
  for (const track of tracks) {
    if (loop) {
      // Close on the exact starting pose, including morph, joint and
      // pointer tracks. Keep the quaternion sign nearest the last key.
      record(track, track.first, samples, samples);
    } else {
      const width = track.first.length;
      track.data.copyWithin(samples * width, (samples - 1) * width, samples * width);
    }
  }
  const pointers = tracks.filter(track => track.pointer).map(track => track.pointer);
  const summary = { name, range: [first, last], fps: core.show(fps), seconds: core.asNumber(duration),
    ...(subdivisions > 1 && { subdivisions }), ...(loop && { loop }),
    ...(motionKeys && { motionKeys, addedKeys: extra.length }),
    channels: tracks.length, skeletons: graph.rigs.size, ...(pointers.length && { pointers }) };
  return delivery(graph, { summary, times, tracks });
}
