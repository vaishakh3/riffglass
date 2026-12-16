// Quick, deterministic review pictures with geometry evidence. Keep contact
// sheet layout, framing and selection shared between the SDK, CLI and MCP.
import { Diagnostic } from './diagnostic.mjs';
import { core, hash } from './project.mjs';
import { graphics, png } from './artifacts.mjs';
import { turntableView } from './turntable.mjs';
import { previewScene } from './film-preview.mjs';
import { prepareTimeline } from './jobs.mjs';
import { focusPart, inspectCamera } from './framing.mjs';
import { positionRays } from './ray-poses.mjs';
import { selectFrames } from './inspect-frames.mjs';
import { partContacts, partLabel } from './part-contact.mjs';
import { partContrast } from './part-contrast.mjs';

const angles = {
  front: [0, 0], quarter: [40, 21], right: [90, 0], back: [180, 0],
  left: [-90, 0], high: [0, 80], low: [-28, -54], rear: [-140, 18],
};
export const inspectionViews = Object.keys(angles);
const rounded = n => Number(n.toFixed(6));
const vec = p => p.map(rounded);
const fail = message => { throw new Diagnostic('RG405', message); };
const band = 24;
const grid = [89, 89];

function setup(item, plan, options) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) fail('Give an inspection options object.');
  const video = item.type === 'Video';
  if (!video && item.type !== 'Mesh') throw new Diagnostic('RG404', 'Choose an exported mesh or video for inspection.');
  const fields = video ? ['count', 'frames', 'subject', 'part', 'shot', 'margin', 'eventFraction'] : ['views', 'contacts', 'part'];
  if (Object.keys(options).some(k => k !== 'size' && !fields.includes(k))) {
    fail(`For ${item.type} inspection use size and ${fields.join(', ')}.`);
  }
  const { size = video ? '256x144' : '240x240' } = options;
  if (typeof size !== 'string' || !/^\d{2,3}x\d{2,3}$/.test(size)) fail('Use tile size WIDTHxHEIGHT.');
  const [width, height] = size.split('x').map(Number);
  if (![width, height].every(n => n >= 64 && n <= 320 && n % 2 === 0)) {
    fail('Tile size needs two even dimensions from 64 to 320 pixels.');
  }
  const { subject, margin, frames, count, views } = options;
  if (subject !== undefined && (typeof subject !== 'string' || !subject.trim() || subject.length > 128)) {
    fail('Name the base scene object to inspect.');
  }
  if (margin !== undefined && (!subject || !(Number.isFinite(margin) && margin >= 0 && margin < 0.5))) {
    fail('Give a subject and margin between 0 and 0.5 (exclusive of 0.5).');
  }
  if (options.eventFraction !== undefined && (typeof options.eventFraction !== 'string' ||
    !/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/.test(options.eventFraction))) fail('Name a numeric event fraction field.');
  if (options.shot !== undefined && (typeof options.shot !== 'string' || !/^[a-z][a-z0-9-]{0,31}$/.test(options.shot))) {
    fail('Choose a named shot.');
  }
  if (frames !== undefined && count !== undefined) fail('Choose either explicit frames or automatic count.');
  if (count !== undefined && (!Number.isInteger(count) || count < 2 || count > 8)) fail('Choose 2 to 8 automatic tiles.');
  const list = video ? frames : views;
  if (list !== undefined && (!Array.isArray(list) || list.length < 1 || list.length > 8 || new Set(list).size !== list.length ||
    Array.from(list).some(value => video ? !Number.isSafeInteger(value) || value < 0 : !inspectionViews.includes(value)))) {
    fail(video ? 'Choose 1 to 8 distinct, nonnegative frame indices.' : `Choose 1 to 8 distinct views from ${inspectionViews.join(', ')}.`);
  }
  return { target: item.name, type: item.type, fingerprint: plan.fingerprint, tile: { width, height }, focus: focusPart(video ? subject : 'model', options.part) };
}

// Orient the camera around the *bounds* center. A model exported in world
// coordinates may have its pivot far outside its visible silhouette.
function modelCamera(mesh, bounds, width, height) {
  const pivot = bounds.map(([lo, hi]) => (lo + hi) / 2);
  const local = mesh.map(part => ({ ...part, center: part.center.map((v, i) => v - pivot[i]) }));
  const unit = Math.sqrt(22);
  return name => {
    const [angle, elevation] = angles[name];
    const fit = turntableView(local, elevation, width / height, 0.075, fail);
    const azimuth = angle * Math.PI / 180;
    const s = Math.sin(azimuth), c = Math.cos(azimuth);
    const rotate = (x, y, z) => [c * x + s * z, y, c * z - s * x];
    const point = p => rotate(p.x, p.y, p.z).map((v, i) => v + pivot[i]);
    return {
      kind: 'scene3d', background: '#162133',
      view: { mode: fit.mode, size: fit.size, eye: point(fit.eye), target: point(fit.target) },
      light: { toSun: rotate(-2 / unit, 3 / unit, 3 / unit), sun: '#fff1db', sunStrength: 1.15, sky: '#d4e6ff', skyStrength: 0.54 },
      objects: [{ id: 'model', mesh, position: [0, 0, 0], yaw: 0, scale: 1 }],
    };
  };
}

function pose({ position, yaw, scale, instance }) {
  return { position: vec(position), yaw: rounded(yaw), scale: rounded(scale), ...(instance?.spin && { spin: vec(instance.spin) }) };
}

function camera({ mode, eye, target, size, roll, shift }) {
  return { mode, eye: vec(eye), target: vec(target), size: rounded(size),
    ...(roll !== undefined && { roll: rounded(roll) }), ...(shift && { shift: vec(shift) }) };
}

function limited(list, limit, output, key) {
  if (list.length > limit) output[key + 'Total'] = list.length;
  output[key] = list.slice(0, limit);
}

function sceneFacts(scene, data, rays, options, parts) {
  const composite = scene.kind === 'layered', base = composite ? scene.base : scene;
  if (base.kind !== 'scene3d') return { kind: base.kind, ...(composite && { composite }), flags: ['no-camera'] };
  const { width, height } = data.tile;
  const model = data.type === 'Mesh';
  const subject = model ? 'model' : options.subject;
  const found = new Set();
  const sampled = new Map();
  const report = inspectCamera(base, subject, 0, data.grid, width, height, rays,
    subject ? (options.margin ?? 0) : undefined, hit => {
      found.add(hit.instance.id);
      if (hit.instance.id !== subject) return;
      const part = hit.instance.mesh.parts?.[hit.triangle];
      const id = model ? parts.get(part) : part?.key;
      if (id !== undefined) sampled.set(id, 1 + (sampled.get(id) ?? 0));
    }, data.focus);
  const facts = { kind: base.kind, ...(composite && { composite }), flags: report.flags };
  if (model) {
    // Keep the whole silhouette and visible part list when the second
    // ray query isolates just one part, even if its key is missing.
    let hits = 0;
    for (const [id, count] of sampled) {
      data.seen.add(id);
      hits += count;
    }
    limited([...sampled.keys()].sort((a, b) => a - b), 64, facts, 'partIndices');
    facts.coverage = data.focus ? rounded(hits / (data.grid[0] * data.grid[1])) : report.subject?.coverage;
    if (data.focus && report.subject) facts.subject = report.subject;
  } else {
    facts.camera = camera(base.view);
    const ids = base.objects.map(o => o.id);
    facts.objectCount = ids.length;
    limited(ids.filter(id => found.has(id)), 16, facts, 'visible');
    if (found.size < ids.length) limited(ids.filter(id => !found.has(id)), 16, facts, 'unsampled');
    if (subject) {
      facts.subject = report.subject;
      const actor = base.objects.find(o => o.id === subject);
      if (actor) {
        facts.pose = pose(actor);
        for (const { key } of actor.mesh) if (key) data.keys.add(key);
        for (const id of sampled.keys()) data.seen.add(id);
      }
    }
  }
  if (facts.subject) limited(facts.subject.blockers, 8, facts.subject, 'blockers');
  return facts;
}

// Avoid multiplying already large working sets by a multi-frame request.
// This is an extra limit specific to sheets. Keep full single-frame previews
// and delivery unaffected.
function draw(scene, width, height, selection) {
  let triangles = 0;
  function measure(layer) {
    if (layer.kind === 'layered') {
      measure(layer.base);
      for (const child of layer.layers) measure(child.scene);
    }
    if (layer.kind !== 'scene3d') return;
    for (const object of layer.objects) {
      triangles += core.triangleCount(object.instance?.mesh ?? object.mesh);
      if (triangles > 400_000) throw new Diagnostic('RG410', 'Sheet preview exceeds 400,000 triangles per frame. Preview one frame instead.');
    }
  }
  measure(scene);
  const tile = graphics.raster(width, height);
  graphics.draw(tile, scene, false, selection);
  return tile;
}

// These images choose which moments to inspect. They are never emitted as
// tiles. A full-resolution sun cascade costs just as much on a 64 px probe
// as it does on a full frame. Keep the same levels and lighting here and
// restore the ordinary layout preview for every selected frame.
function probeScene(scene, data) {
  if (scene.kind === 'layered') return {
    ...scene, base: probeScene(scene.base, data),
    layers: scene.layers.map(layer => ({ ...layer, scene: probeScene(layer.scene, data) })),
  };
  const { light } = scene;
  const limit = 256;
  if (scene.kind !== 'scene3d' || !light?.shadows || (light.shadowMaps?.size ?? 2048) <= limit) return scene;
  data.probeShadowLimit = limit;
  return { ...scene, light: { ...light, shadowMaps: { ...light.shadowMaps, size: limit } } };
}

// Shaping has a minimum legible size. A safe area that fails on a small
// private probe can still fit the requested tile. Reduce the painted tile
// to the same grid as every other probe, preserving captions and layers.
function probePixels(scene, data) {
  const { width, height } = data.tile;
  const w = Math.round(width / 4), h = Math.round(height / 4);
  try {
    return draw(scene, w, h).pixels;
  } catch (error) {
    if (error.code !== 'RG438' || error.context?.kind !== 'text-overflow') throw error;
  }
  const { pixels } = draw(scene, width, height);
  const output = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const left = Math.round(x * width / w), right = Math.round((x + 1) * width / w);
    const top = Math.round(y * height / h), bottom = Math.round((y + 1) * height / h);
    const size = (bottom - top) * (right - left);
    for (let channel = 0; channel < 4; channel++) {
      let sum = 0;
      for (let j = top; j < bottom; j++) for (let i = left; i < right; i++) {
        sum += pixels[(j * width + i) * 4 + channel];
      }
      output[(y * w + x) * 4 + channel] = sum / size;
    }
  }
  data.textProbes = (data.textProbes ?? 0) + 1;
  return output;
}

// The owner indices belong to the same sample as the tile. Compare its
// final colors before sheet captions are added. Never treat unavailable
// ownership as evidence that the part is hidden.
function selectPart(scene, data) {
  if (scene.kind !== 'scene3d' || !scene.light || scene.view.lens || scene.tracing ||
      scene.caption || scene.timedSubtitle) return;
  return {
    subject: data.subject ?? 'model',
    read(owner, records, start, end) {
      const mask = new Uint8Array(owner.length);
      for (let i = 0; i < owner.length; i++) {
        const face = owner[i];
        if (face >= start && face < end && records[face].part.key === data.focus.key) mask[i] = 1;
      }
      this.mask = mask;
    },
  };
}

function pack(data, entries, sceneFor, options, parts, observeTile) {
  const { width, height } = data.tile;
  const columns = Math.min(entries.length, entries.length <= 4 ? 2 : entries.length <= 6 ? 3 : 4);
  const rows = Math.ceil(entries.length / columns);
  const sheet = graphics.raster(columns * width, rows * (height + band));
  sheet.rect(0, 0, sheet.width, sheet.height, '#0d1421');
  const rays = positionRays(graphics.faces, Boolean(options.subject || data.focus));
  const frames = new Set();
  const tiles = entries.map((entry, i) => {
    const x = i % columns * width, y = Math.floor(i / columns) * (height + band);
    const scene = sceneFor(entry);
    const selection = data.focus && selectPart(scene, data);
    const tile = draw(scene, width, height, selection);
    observeTile?.(tile.pixels, i);
    const facts = sceneFacts(scene, data, rays, options, parts);
    if (data.focus) {
      facts.contrast = selection?.mask ? partContrast(tile.pixels, width, height, selection.mask) :
        { reason: selection ? 'transparent' : 'requires-single-lit-view' };
    }
    const digest = hash(tile.pixels);
    frames.add(digest);
    for (let row = 0; row < height; row++) {
      sheet.pixels.set(tile.pixels.subarray(row * width * 4, (row + 1) * width * 4), ((y + row) * sheet.width + x) * 4);
    }
    const label = entry.view ?? `F${entry.frame}`;
    const scale = label.length * 12 + 12 <= width ? 2 : 1;
    sheet.text(label, x + 6, y + height + 7, scale, facts.flags.length ? '#ffad78' : '#99e7e2');
    return { ...entry, x, y, ...facts };
  });
  const bytes = png(sheet);
  if (bytes.length > 1_000_000) throw new Diagnostic('RG410', 'Sheet exceeds 1 MB. Use smaller tiles or fewer views.');
  const { seen, keys, focus, ...report } = data;
  if (focus) report.part = focus.key;
  const unique = key => new Set(tiles.filter(t => t[key]).map(t => JSON.stringify(t[key]))).size;
  if (data.type === 'Video') report.cameraStates = unique('camera');
  if (data.subject) report.subjectPoses = unique('pose');
  if (keys) {
    limited([...keys].filter(k => seen.has(k)), 48, report, 'visibleKeys');
    limited([...keys].filter(k => !seen.has(k)), 48, report, 'unsampledKeys');
  }
  if (parts) {
    const missed = [];
    for (const index of new Set(parts.values())) if (!seen.has(index)) missed.push(index);
    limited(missed, 64, report, 'unsampledParts');
  }
  return { png: bytes, report: { ...report, width: sheet.width, height: sheet.height, columns, tiles,
    distinctImages: frames.size, flagged: tiles.filter(t => t.flags.length).length, sha256: hash(bytes) } };
}

export function inspectTarget(project, item, options = {}, checkedPlan, observeTile) {
  const plan = checkedPlan ?? project.plan(item);
  const data = setup(item, plan, options);
  const { width, height } = data.tile;
  if (item.type === 'Mesh') {
    const mesh = plan.value;
    const parts = new Map(), ids = new Map(), labels = [];
    for (const [i, part] of mesh.entries()) {
      const key = partLabel(part, i);
      if (!ids.has(key)) { ids.set(key, labels.length); labels.push(key); }
      parts.set(part, ids.get(key));
    }
    data.grid = grid.slice();
    data.seen = new Set();
    data.triangles = core.triangleCount(mesh);
    if (data.triangles > 400_000) throw new Diagnostic('RG410', 'Sheet preview exceeds 400,000 triangles. Inspect a lower-detail model.');
    data.bounds = graphics.bounds(mesh);
    data.pieces = mesh.length;
    limited(labels, 128, data, 'parts');
    if (options.contacts !== undefined) data.contacts = partContacts(mesh, options.contacts);
    data.quality = 'studio';
    const views = options.views ?? inspectionViews.slice(0, 6);
    const scene = modelCamera(mesh, data.bounds, width, height);
    return pack(data, views.map(view => ({ view })), e => scene(e.view), options, parts, observeTile);
  }

  const prepared = prepareTimeline(project, item, { size: width + 'x' + height, shot: options.shot }, plan);
  const { first, last, timeline, fps } = prepared;
  if (options.frames?.some(frame => frame < first || frame >= last)) fail(`Select frames in [${first}, ${last}).`);
  const at = index => previewScene(timeline.sample(core.frameTime(index, fps)), 'layout');
  const { selection, ...notes } = selectFrames(prepared, options, index => {
    const scene = at(index);
    const base = scene.kind === 'layered' ? scene.base : scene;
    const position = options.subject && base.kind === 'scene3d'
      ? base.objects.find(o => o.id === options.subject)?.position : undefined;
    const pixels = probePixels(probeScene(scene, data), data);
    return { pixels, position };
  });
  Object.assign(data, notes, { quality: 'layout', grid: width >= height ? [65, 37] : [37, 65],
    fps: core.show(fps), frames: Number(core.ceil(core.mul(timeline.duration, fps))), duration: core.show(timeline.duration) });
  if (options.subject) {
    data.subject = options.subject;
    data.margin = options.margin ?? 0;
    data.seen = new Set();
    data.keys = new Set();
  }
  return pack(data, selection, entry => at(entry.frame), options, undefined, observeTile);
}
