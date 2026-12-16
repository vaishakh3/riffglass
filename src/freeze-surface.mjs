// Portable material snapshots for GLB. Ordinary UV graphs share one set
// of textures. Fields that see a position, normal, view direction or a
// second texture layout need a chart of their actual surface points.
import { coverUvTriangle } from './bake.mjs';
import { Diagnostic } from './diagnostic.mjs';
import { createGraphics } from './graphics.mjs';
import { unwrap } from './unwrap.mjs';

const channels = [0, 1, 2];
const rgb = (source, factor = 1) => source.map(value => value * factor);
const unit = v => rgb(v, 1 / (Math.hypot(...v) || 1));
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
let graphics;

function atlasEntries(items, loc) {
  const faces = items.map(({ part }) => graphics.faces(part));
  const layout = unwrap(faces.map(list => list.map(face => face.points)));
  if (!layout) throw new Diagnostic('RG405', 'The surface charts do not fit an atlas. Use a UV field with bakeSurface().', loc);
  for (const [i, item] of items.entries()) {
    item.faces = faces[i];
    item.layout = layout.uvs[i];
  }
}

// The unmodified normal image keeps its own exact coordinates. Flatten
// only transforms, preserving tangent handedness and repeat sampling.
function normalLayout(part, faces) {
  if (!part.normalMap) return {};
  const placement = part.placements?.normalMap;
  const wrap = Boolean(placement?.wrap || part.repeat && placement?.set !== 1);
  const uvs1 = faces.map(face => face.channels?.normalMap ?? (!part.repeat ? face.uvs :
    face.uvs.map(pair => pair.map((x, axis) => x * part.repeat[axis]))));
  return { uvs1, placements: { normalMap: { set: 1, shift: [0, 0, 0, 1, 1], wrap } } };
}

function shadeTriangle({ part, model, sample, faces, layout }, index, k, pose, image, thin) {
  const { size, seen, write } = image;
  const { core, view, toward, time } = pose;
  const face = faces[index];
  const uv = layout[index];
  const world = vector => model.rotation ? core.rotated(model.rotation, vector) : vector;
  const original = face.normals ?? [face.normal];
  const pixel = [0, 0, 0];
  const read = (name, interpolate) => {
    const [u, v] = interpolate(face.channels?.[name] ?? face.uvs);
    graphics.sampleMap(pixel, part[name], u, v, part, name);
    return pixel;
  };
  coverUvTriangle([uv[0], uv[k], uv[k + 1]], size, thin, seen, (a, b, c, row, column) => {
    const interpolate = values => values[0].map((x, i) => a * x + b * values[k][i] + c * values[k + 1][i]);
    const [u, v] = interpolate(face.uvs);
    const local = world(interpolate(face.points));
    const point = model.position ? local.map((x, i) => x * model.scale + model.position[i]) : local;
    const normal = world(original.length === 1 ? original[0] : unit(interpolate(original)));
    const eye = !view ? normal : toward ?? unit(view.eye.map((x, i) => x - point[i]));
    const value = sample(u, v, time, point, normal, dot(normal, eye));
    const modulate = (factor, name) => {
      const color = read(name, interpolate);
      return factor.map((x, i) => x * graphics.toLinear(color[i]));
    };
    if (part.texture) value.color = modulate(value.color, 'texture');
    if (part.surfaceMap) {
      const [, green, blue] = read('surfaceMap', interpolate);
      value.roughness = (value.roughness ?? 1) * green / 255;
      value.metallic = (value.metallic ?? 1) * blue / 255;
    }
    if (part.glowMap) value.emission = modulate(value.emission ?? graphics.emitted(part.material), 'glowMap');
    if (part.shadeMap) value.occlusion = read('shadeMap', interpolate)[0];
    write(row * size + column, value);
  });
}

// Grow the nearest valid texels into the margin. A bilinear lookup near
// a chart boundary must never interpolate toward an empty black texel.
function extend(size, seen, maps) {
  for (let pass = 0; pass < 2; pass++) {
    const before = seen.slice();
    for (let i = 0; i < before.length; i++) {
      if (before[i] >= 0) continue;
      const x = i % size;
      const other = [i - size, i + size, x > 0 ? i - 1 : -1, x + 1 < size ? i + 1 : -1]
        .find(j => before[j] >= 0);
      if (other === undefined) continue;
      seen[i] = 1;
      for (const pixels of maps) pixels.copyWithin(i * 4, other * 4, other * 4 + 4);
    }
  }
}

function pictures(group, size, makeTexture, pose) {
  const { items, flat } = group;
  const count = size * size;
  const seen = new Int8Array(count).fill(-1);
  const color = new Uint8Array(count * 4).fill(255);
  const surface = items.some(({ part }) => part.surfaceMap || part.fields.out[3] >= 0 || part.fields.out[4] >= 0)
    && new Uint8Array(count * 4).fill(255);
  const glow = items.some(({ part }) => part.glowMap || part.fields.out[5] >= 0) && new Float32Array(count * 3);
  const shade = !flat && items.some(({ part }) => part.shadeMap) && new Uint8Array(count * 4).fill(255);
  const code = value => Math.round(graphics.srgb(Math.max(0, Math.min(1, value))));
  let peak = 1;
  function write(i, value) {
    seen[i] = 1;
    for (const c of channels) color[i * 4 + c] = code(value.color[c]);
    if (surface) {
      surface[i * 4 + 1] = Math.round(255 * (value.roughness ?? 1));
      surface[i * 4 + 2] = Math.round(255 * (value.metallic ?? 1));
    }
    if (glow && value.emission) {
      glow.set(value.emission, i * 3);
      peak = Math.max(peak, ...value.emission);
    }
    if (shade) shade[i * 4] = Math.round(value.occlusion ?? 255);
  }
  if (flat) {
    const { sample } = items[0];
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      write(y * size + x, sample((x + 0.5) / size, (y + 0.5) / size, pose.time));
    }
  } else {
    atlasEntries(items, pose.loc);
    const image = { size, seen, write };
    for (const thin of [false, true]) for (const item of items) {
      for (let index = 0; index < item.faces.length; index++) {
        for (let k = 1; k + 1 < item.faces[index].points.length; k++) shadeTriangle(item, index, k, pose, image, thin);
      }
    }
  }
  const light = glow && new Uint8Array(count * 4).fill(255);
  if (glow) for (let i = 0; i < count; i++) for (const c of channels) light[i * 4 + c] = code(glow[i * 3 + c] / peak);
  if (!flat) extend(size, seen, [color, surface, light, shade].filter(Boolean));
  const image = bytes => bytes && makeTexture(size, size, bytes);
  return { texture: image(color), surfaceMap: image(surface), glowMap: image(light), shadeMap: image(shade), peak };
}

function frozen({ part, layout, faces }, maps) {
  const { fields: { out }, ...rest } = part;
  if (faces) {
    // Charted maps now live on UV0. Keep UV1 only for the original relief.
    for (const name of ['uvs1', 'repeat', 'placements', 'wrapped']) delete rest[name];
    Object.assign(rest, { uvs: layout }, normalLayout(part, faces));
    if (part.shadeMap) rest.shadeMap = maps.shadeMap;
  }
  rest.texture = maps.texture;
  if (!part.normalMap && !part.shadeMap) rest.soft = true;
  const material = { ...part.material };
  if (part.surfaceMap || out[3] >= 0 || out[4] >= 0) {
    rest.surfaceMap = maps.surfaceMap;
    if (out[3] >= 0) material.metallic = 1;
    if (out[4] >= 0) material.roughness = 1;
  }
  if (part.glowMap || out[5] >= 0) {
    rest.glowMap = maps.glowMap;
    material.emissive = '#ffffff';
    if (maps.peak > 1) material.emissiveStrength = maps.peak;
    else delete material.emissiveStrength;
  }
  return { ...rest, material };
}

const inSquare = face => face.uvs.every(pair => pair.every(x => x >= 0 && x <= 1));

// Bake only at the output boundary. A model shared by a game and an
// export keeps its live program in the game. A frame uses the exact pose
// and camera that produced it. The program itself never enters the GLB.
export function freezeSurfaces(models, core, makeTexture, { time = 0, view, loc, budget = 8 * 1024 * 1024, textureSlots = 256 } = {}) {
  if (!models.some(model => model.mesh.some(part => part.fields))) return { models };
  graphics ??= createGraphics();
  const fields = core.fieldTools;
  const groups = new Map();
  const output = models.map(model => {
    const mesh = model.mesh.slice();
    for (const [index, part] of model.mesh.entries()) {
      if (!part.fields) continue;
      const sample = fields.forPart(part);
      if (!view && part.fields.code.some(([op]) => op === 'facing')) {
        throw new Diagnostic('RG405', 'A facing field needs a camera. Export one film or game frame as GLB.', loc);
      }
      const flat = fields.flat(part.fields) && !part.texture && !part.surfaceMap && !part.glowMap &&
        !part.repeat && !part.placements && graphics.faces(part).every(inSquare);
      const key = flat ? JSON.stringify(part.fields) : model;
      if (!groups.has(key)) groups.set(key, { flat, items: [] });
      groups.get(key).items.push({ part, model, mesh, index, sample });
    }
    return { ...model, mesh };
  });
  const toward = view?.mode === 'orthographic' ? rgb(graphics.cameraBasis(view).forward, -1) : undefined;
  const pose = { core, view, toward, loc, time };
  const report = { time, patterns: 0, atlases: 0, textures: 0, bytes: 0 };
  const images = new Map();
  function store(width, height, bytes) {
    const texture = makeTexture(width, height, bytes);
    if (!images.has(texture.id)) {
      report.textures++;
      report.bytes += width * height * 4;
      if (report.bytes > budget || report.textures > textureSlots) {
        throw new Diagnostic('RG435', 'Baked field images exceed the texture budget. Share UV surfaces or use smaller explicit bakeSurface() textures.', loc);
      }
      images.set(texture.id, texture);
    }
    return images.get(texture.id);
  }
  for (const group of groups.values()) {
    const maps = pictures(group, group.flat ? 256 : 512, store, pose);
    if (group.flat) report.patterns++;
    else report.atlases++;
    for (const item of group.items) item.mesh[item.index] = frozen(item, maps);
  }
  return { models: output, report };
}
