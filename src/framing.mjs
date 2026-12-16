// Read the same posed triangles as the offline renderer, without lighting, materials,
// defocus or shutter sampling. Measure visibility against the subject's own silhouette,
// so a hole in the model or a wrist pivot outside it doesn't count as an obstruction.
import { graphics } from './artifacts.mjs';
import { Diagnostic } from './diagnostic.mjs';
import { core } from './project.mjs';
import { camera, dot } from './path-sampling.mjs';
import { positionRays } from './ray-poses.mjs';

const label = (id, part) => part ? id + '/' + part : id;
const rounded = value => Number(value.toFixed(6));
const ratio = (part, total) => rounded(part / total);

// Obstructions can hide an on-screen wingtip. A frame edge can cut it off
// entirely. Test every posed triangle for the latter, before occlusion.
// For positive depths a projected line segment stays between its endpoints.
// The ray index already holds the skinned positions as local A, B-A and C-A.
function extent({ axes, position, scale, mesh }, view, basis, span, aspect, margin) {
  const origin = position.map((p, i) => p - view.eye[i]);
  const projection = side => {
    const column = i => scale * (axes[i] * side[0] + axes[i + 1] * side[1] + axes[i + 2] * side[2]);
    const a = column(0), b = column(3), c = column(6), d = dot(origin, side);
    return (x, y, z) => x * a + y * b + z * c + d;
  };
  const across = projection(basis.right), up = projection(basis.up), depth = projection(basis.forward);
  const perspective = view.mode === 'perspective';
  const [dx, dy] = view.shift ?? [0, 0];
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  let near = Infinity, far = -Infinity;
  function point(x, y, z) {
    const d = depth(x, y, z);
    near = Math.min(near, d);
    far = Math.max(far, d);
    if (perspective && d <= 0) return;
    const distance = perspective ? d : 1;
    const u = 0.5 + (across(x, y, z) / distance + dx) / (span * aspect);
    const v = 0.5 - (up(x, y, z) / distance + dy) / span;
    left = Math.min(left, u);
    right = Math.max(right, u);
    top = Math.min(top, v);
    bottom = Math.max(bottom, v);
  }
  const { data } = mesh;
  for (let i = 0; i < data.length; i += 9) {
    const x = data[i], y = data[i + 1], z = data[i + 2];
    point(x, y, z);
    point(x + data[i + 3], y + data[i + 4], z + data[i + 5]);
    point(x + data[i + 6], y + data[i + 7], z + data[i + 8]);
  }
  const outside = [];
  // A point exactly on a plane fits. Compare before rounding the report.
  const epsilon = 1e-12;
  if (near < 0.05 - epsilon) outside.push('near');
  if (far > 50000 + epsilon) outside.push('far');
  const result = { depth: [rounded(near), rounded(far)], outside };
  // A triangle crossing a perspective eye plane has no finite screen bounds.
  if (!perspective || near > 0) {
    result.rect = [left, top, right, bottom].map(rounded);
    if (left < margin - epsilon) outside.push('left');
    if (top < margin - epsilon) outside.push('top');
    if (right > 1 - margin + epsilon) outside.push('right');
    if (bottom > 1 - margin + epsilon) outside.push('bottom');
  }
  return result;
}

// Filter faces before building the isolated ray index. The full scene still
// contains siblings of the requested part, including any in front of it.
export function focusPart(subject, part) {
  if (part === undefined) return;
  if (!subject || !core.validPartKey(part)) {
    throw new Diagnostic('RG405', 'Use an exact part key of up to 128 characters with slash-separated identifiers. For video also choose a subject.');
  }
  return { key: part, rays: positionRays(piece => piece.key === part ? graphics.faces(piece) : []) };
}

export function inspectCamera({ view, objects }, subject, clearance, grid, width, height, rays, margin, onHit, focus) {
  const [cols, rows] = grid;
  const flags = [];
  const model = subject === undefined ? undefined : objects.find(object => object.id === subject);
  const basis = graphics.cameraBasis(view);
  const ray = camera({ ...view, lens: undefined }, basis, width, height);
  const scene = rays(objects);
  const alone = model && (focus?.rays ?? rays)([model]);
  const front = {}, target = {};
  const blockers = new Map();
  let object, depth = Infinity, close = 0, potential = 0, visible = 0;
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
    // Odd grid with a sample exactly on the optical axis, at the requested aspect.
    const { origin, direction } = ray((x + 0.5) * width / cols - 0.5, (y + 0.5) * height / rows - 0.5, null, true);
    const scale = dot(direction, basis.forward);
    const near = 0.05 / scale, far = 50000 / scale;
    let d = scene.cast(origin, direction, 0, far, front);
    if (d >= far) continue;
    const z = d * scale;
    if (z < depth) {
      depth = z;
      object = front.instance.id;
    }
    if (z < clearance) close++;
    if (!alone && !onHit) continue;
    // A surface between the eye and the near plane threatens clearance but
    // cannot block the rendered subject. Repeat that ray with camera clipping.
    if (d < near) d = scene.cast(origin, direction, near, far, front);
    if (d >= far) continue;
    onHit?.(front);
    if (!alone) continue;
    const part = focus && front.instance.mesh.parts[front.triangle].key;
    if (front.instance.id === subject && (!focus || part === focus.key)) {
      visible++;
      potential++;
    } else if (alone.cast(origin, direction, near, far, target) < far) {
      potential++;
      const object = front.instance.id;
      const key = label(object, part);
      const prior = blockers.get(key);
      if (prior) prior.count++;
      else blockers.set(key, { object, ...(part && { part }), count: 1 });
    }
  }

  const row = { flags, close };
  if (depth < Infinity) row.nearest = { object, depth: rounded(depth) };
  if (close) flags.push('clearance');
  if (subject === undefined) return row;
  if (!model) {
    flags.push('missing');
    return row;
  }
  if (focus && !alone.instances.length) {
    flags.push('missing-part');
    return row;
  }
  const delta = model.position.map((v, i) => v - view.eye[i]);
  const distance = dot(delta, basis.forward);
  const perspective = view.mode === 'perspective';
  const span = perspective ? 2 * Math.tan(view.size * Math.PI / 360) : view.size;
  const axis = (side, i) => (dot(delta, side) / (perspective ? distance : 1) + (view.shift?.[i] ?? 0)) / span;
  // The origin is an aid to composition. Only triangle visibility sets a flag.
  const anchor = !perspective || distance > 0
    ? [rounded(0.5 + axis(basis.right, 0) * height / width), rounded(0.5 - axis(basis.up, 1))] : undefined;
  // With fewer than four probes, a single hit changes the visible fraction
  // by more than a quarter. Keep raw counts and blockers for review.
  const sparse = focus && potential > 0 && potential < 4;
  row.subject = {
    depth: rounded(distance), ...(anchor && { anchor }), visible, potential,
    coverage: ratio(visible, cols * rows), visibility: potential && !sparse ? ratio(visible, potential) : null,
    blockers: [...blockers.values()].sort((a, b) => b.count - a.count),
  };
  if (margin !== undefined && alone.instances.length) {
    row.subject.extent = extent(alone.instances[0], view, basis, span, width / height, margin);
    if (row.subject.extent.outside.length) flags.push('margin');
  }
  if (!potential) flags.push('unsampled');
  else if (sparse) flags.push('sparse');
  else if (!visible) flags.push('blocked');
  else if (2 * visible < potential) flags.push('mostly-blocked');
  return row;
}

export function framing({ details, timeline, fps, first, last, width, height }, { subject, part, stride = 1, clearance = 0.25, margin } = {}) {
  if (subject !== undefined && (typeof subject !== 'string' || !subject.trim())) {
    throw new Diagnostic('RG405', 'Name a scene object or recorded node as the framing subject.');
  }
  if (!Number.isSafeInteger(stride) || stride < 1) throw new Diagnostic('RG405', 'Choose a positive whole frame stride.');
  if (!Number.isFinite(clearance) || clearance < 0) throw new Diagnostic('RG405', 'Camera clearance must be a nonnegative distance in metres.');

  const focus = focusPart(subject, part);
  if (focus && margin === undefined) margin = 0;
  if (margin !== undefined && (subject === undefined || !Number.isFinite(margin) || margin < 0 || margin >= 0.5)) {
    throw new Diagnostic('RG405', 'Choose a framing subject and a margin from 0 to less than 0.5 of the picture width and height.');
  }

  const rays = positionRays(graphics.faces, Boolean(focus));
  const grid = width >= height ? [65, 37] : [37, 65];
  const samples = [];
  const shots = timeline.shots.map(({ name, start, end }) => ({
    name, start: Number(core.ceil(core.mul(start, fps))), end: Number(core.ceil(core.mul(end, fps))),
  }));
  let flagged = 0, next = 0;
  for (let frame = first; frame < last; frame += stride) {
    while (next < shots.length && frame >= shots[next].end) next++;
    const shot = next < shots.length && frame >= shots[next].start ? shots[next].name : undefined;
    const scene = timeline.sceneAt(core.frameTime(frame, fps));
    const row = scene ? inspectCamera(scene, subject, clearance, grid, width, height, rays, margin, undefined, focus) : { flags: ['no-camera'] };
    samples.push({ frame, ...(shot && { shot }), ...row });
    if (row.flags.length) flagged++;
  }
  return { target: details.target, width, height, range: [first, last], grid, stride, clearance,
    ...(subject !== undefined && { subject }), ...(focus && { part }), ...(margin !== undefined && { margin }), flagged, samples };
}

export function framingText({ target, width, height, subject, part, samples, flagged, stride }) {
  const lines = [`${target} · ${width}×${height} · ${samples.length} sampled · ${flagged} flagged${subject ? ' · ' + label(subject, part) : ''}`];
  let start, end, previous;
  function flush() {
    if (previous) lines.push(`${start === end ? 'frame ' + start : 'frames ' + start + '–' + end} · ${previous}`);
  }
  for (const row of samples) {
    if (!row.flags.length) continue;
    const blocker = row.subject?.blockers[0];
    const edges = row.subject?.extent?.outside.join('/');
    const line = [row.shot, ...row.flags, edges, row.close && 'near ' + row.nearest.object,
      blocker && 'behind ' + label(blocker.object, blocker.part)].filter(Boolean).join(' · ');
    if (previous !== line || end + stride !== row.frame) {
      flush();
      previous = line;
      start = row.frame;
    }
    end = row.frame;
  }
  flush();
  return lines.join('\n');
}
