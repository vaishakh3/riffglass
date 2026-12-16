// Presenter-specific transport for the native stage. The exporter receives evaluated
// scenes, never loads .rg source in the browser and never bakes a posed mesh.
const mapNames = ['texture', 'normalMap', 'surfaceMap', 'glowMap', 'shadeMap'];
const lanes = 12; // Three vec4s in a joint, morph offset or expression header.
const format = 'mira.web/1', moving = 'mira.web/2';
const point = p => Array.isArray(p) && p.length === 3 && p.every(Number.isFinite);
const cameraPose = v => point(v?.eye) && point(v.target);
const followsSmile = name => name === 'smile' || name === 'cheek';
function requireValue(condition, message) {
  if (!condition) throw Error(message);
}

export function compileTake(graphics, count, sample, { handheld = false } = {}) {
  const views = [];
  const images = [], textures = new Map(), actors = [], frames = [];
  const rest = [];
  let size = 0, targetCount = 0, view, light, background;
  function imageSlot(image) {
    if (!textures.has(image)) {
      textures.set(image, images.length);
      const { id, width, height } = image;
      images.push({ id, width, height, decoded: new Uint8Array(graphics.texturePixels(image)) });
    }
    return textures.get(image);
  }
  function asset(id, mesh, table, names) {
    // Keep only the metadata read by stage-gl's feature selection. The native
    // indexed buffers carry all corners, material factors and per-part ranges.
    const parts = mesh.map(({ material }) => {
      requireValue(!material?.anisotropy && !material?.iridescence, 'Unsupported material on ' + id);
      return { material };
    });
    const data = graphics.skinBuffers(mesh);
    const ranges = data.ranges.map(range => {
      requireValue(!range.fields && !range.mirror, 'Unsupported surface on ' + id);
      const copy = { ...range };
      for (const field of mapNames) if (range[field]) copy[field] = imageSlot(range[field]);
      return copy;
    });
    const offset = size;
    if (table) {
      size += table.length / lanes;
      requireValue(Number.isInteger(size) && size <= graphics.targets.limit, 'Combined morph table exceeds stage budget.');
      targetCount += names.length;
    }
    return { id, parts, data: { ...data, ranges }, offset, table, names };
  }

  for (let f = 0; f < count; f++) {
    const scene = sample(f);
    requireValue(scene.kind === 'scene3d' && !scene.tracing && !scene.view.lens &&
      !scene.caption && !scene.timedSubtitle && scene.light && !scene.light.spheres &&
      !scene.light.water && !scene.light.image && !scene.light.mist, 'Expected a lit portrait stage.');
    if (!f) ({ view, light, background } = scene);
    // A phone can move and re-aim. Keep the optics and lighting fixed.
    const fixed = handheld ? { ...scene.view, eye: view.eye, target: view.target } : scene.view;
    requireValue(scene.background === background && JSON.stringify(fixed) === JSON.stringify(view) &&
      JSON.stringify(scene.light) === JSON.stringify(light), 'This demo needs one camera and lighting setup.');
    if (handheld) {
      requireValue(view.mode === 'perspective' && cameraPose(scene.view), 'Expected a phone camera position and target.');
      views.push({ eye: scene.view.eye, target: scene.view.target });
    }
    const frame = scene.objects.map((object, index) => {
      const { id, position, yaw, scale, morph, actor } = object;
      requireValue(!object.instance && !object.waved && !actor?.mirror && (morph || actor), 'Unexpected actor ' + id);
      const source = morph?.rest ?? actor.rest;
      const prepared = morph && graphics.targets.frame([object]);
      requireValue(!morph || prepared?.actors === 1, 'Cannot stream targets for ' + id);
      const pose = prepared?.instances[0] ?? actor.drawPose;
      const geometry = pose.drawMesh ?? pose.geometry;
      if (!f) {
        const names = morph ? graphics.targets.layout(source).names : [];
        actors.push(asset(id, geometry, prepared?.tables[0], names));
        rest.push(source);
      }
      const actorData = actors[index];
      requireValue(actorData?.id === id && source === rest[index] &&
        prepared?.tables[0] === actorData.table, 'Changing rest geometry on ' + id);
      if (morph) {
        requireValue(morph.amounts.every(([name, value]) => actorData.names.includes(name) && Number.isFinite(value)),
          'Unknown or invalid shape weight on ' + id);
      }
      const row = { position, yaw, scale };
      if (object.spin) row.spin = object.spin;
      if (pose.rows) row.rows = Array.from(pose.rows);
      else requireValue(pose.rigid, 'Expected native joint motion on ' + id);
      if (pose.header) {
        row.header = pose.header.slice();
        row.header[8] = actorData.offset;
      }
      if (pose.rigid) row.volume = pose.volume;
      else row.boxes = pose.boxes ?? graphics.skinBoxes(geometry);
      // The slider scales the lips and optional cheeks together. Bounds at both
      // endpoints enclose the interpolated surface for every slider value.
      if (actorData.names.some(followsSmile)) {
        requireValue(!pose.rigid, 'Smile requires a jointed actor.');
        const amounts = morph.amounts.map(([name, amount]) => [name, followsSmile(name) ? 0 : amount]);
        const neutral = graphics.targets.frame([{ actor, morph: { rest: source, amounts } }]).instances[0];
        row.boxes = row.boxes.map((box, joint) => box.map((n, axis) =>
          (axis < 3 ? Math.min : Math.max)(n, neutral.boxes[joint][axis])));
      }
      return row;
    });
    requireValue(frame.length === actors.length, 'Changing cast in the portrait.');
    frames.push(frame);
  }
  const take = { format, actors, images, frames, view, light, background, size, targetCount };
  // Prevent a player that only knows fixed views from quietly freezing the phone.
  return handheld ? { ...take, format: moving, views } : take;
}

// Use a private graphics instance. Its stage still controls culling, palette
// uploads, geometry caching, material selection, lighting and the final draw.
// Replace only the expensive extraction of target tables from editable meshes.
export function openTake(graphics, take) {
  const { format: type, actors, images, frames, view, light, background, size, targetCount } = take;
  const { views } = take;
  requireValue(type === moving ? view.mode === 'perspective' && Array.isArray(views) &&
    views.length === frames.length && views.every(cameraPose) : type === format && !views, 'Unsupported portrait data.');
  const tables = actors.flatMap(({ table }) => table ? [table] : []);
  requireValue(tables.reduce((n, t) => n + t.length, 0) === size * lanes &&
    size <= graphics.targets.limit, 'Invalid target table size.');
  const meshes = actors.map(({ parts, data }) => {
    const ranges = data.ranges.map(range => {
      const result = { ...range };
      for (const field of mapNames) if (range[field] !== undefined) result[field] = images[range[field]];
      return result;
    });
    return Object.defineProperty(parts.slice(), 'skinBuffers', { value: { ...data, ranges } });
  });
  graphics.targets.frame = objects => ({
    tables, size, count: targetCount, actors: tables.length,
    instances: objects.map(object => object.morph),
  });
  return (index, smile = 1) => {
    requireValue(Number.isInteger(index) && frames[index] && smile >= 0 && smile <= 1, 'Invalid portrait sample.');
    const objects = frames[index].map((row, slot) => {
      const { position, yaw, scale, spin, rows, boxes, volume } = row;
      const { id, names } = actors[slot];
      const pose = { drawMesh: meshes[slot], rows, boxes, volume, rigid: !rows };
      if (row.header) {
        pose.header = row.header.slice();
        names.forEach((name, at) => {
          if (followsSmile(name)) pose.header[at] *= smile;
        });
      }
      return { id, position, yaw, scale, ...(spin && { spin }), ...(row.header ? { morph: pose } : { actor: { pose } }) };
    });
    const camera = views ? { ...view, eye: views[index].eye, target: views[index].target } : view;
    return { kind: 'scene3d', view: camera, light, background, objects };
  };
}

// A single gzip member contains a UTF-8 header and aligned little-endian
// typed arrays. Read back views without expanding per-vertex JSON objects.
const types = { Float32Array, Uint8Array, Uint16Array, Uint32Array, Int16Array };
export function serialize(take) {
  requireValue(new Uint8Array(new Uint16Array([1]).buffer)[0], 'A little-endian host is required.');
  const chunks = [];
  let length = 0;
  const json = JSON.stringify(take, (_, value) => {
    if (!ArrayBuffer.isView(value)) return value;
    const type = value.constructor.name;
    requireValue(Object.hasOwn(types, type), 'Unknown array ' + type);
    const at = length;
    chunks.push([at, new Uint8Array(value.buffer, value.byteOffset, value.byteLength)]);
    length += Math.ceil(value.byteLength / 4) * 4;
    return { arrayType: type, at, count: value.length };
  });
  const metadata = new TextEncoder().encode(json);
  const start = 4 + 4 * Math.ceil(metadata.length / 4);
  const bytes = new Uint8Array(start + length);
  new DataView(bytes.buffer).setUint32(0, metadata.length, true);
  bytes.set(metadata, 4);
  for (const [at, chunk] of chunks) bytes.set(chunk, start + at);
  return bytes;
}

export function deserialize(buffer) {
  requireValue(new Uint8Array(new Uint16Array([1]).buffer)[0], 'A little-endian host is required.');
  const length = new DataView(buffer).getUint32(0, true);
  const start = 4 + 4 * Math.ceil(length / 4);
  const json = new TextDecoder().decode(new Uint8Array(buffer, 4, length));
  return JSON.parse(json, (_, v) => v && Object.hasOwn(types, v.arrayType)
    ? new types[v.arrayType](buffer, start + v.at, v.count) : v);
}
