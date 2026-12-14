// Read the same posed triangles as the offline renderer, without lighting, materials,
// defocus or shutter sampling. Measure visibility against the subject's own silhouette,
// so a hole in the model or a wrist pivot outside it doesn't count as an obstruction.
import { graphics } from './artifacts.mjs';
import { Diagnostic } from './diagnostic.mjs';
import { core } from './project.mjs';
import { camera, dot } from './path-sampling.mjs';
import { positionRays } from './ray-poses.mjs';

const rounded = value => Number(value.toFixed(6));
const ratio = (part, total) => rounded(part / total);

function inspect({ view, objects }, subject, clearance, grid, width, height, rays) {
  const [cols, rows] = grid;
  const flags = [];
  const model = subject === undefined ? undefined : objects.find(object => object.id === subject);
  const basis = graphics.cameraBasis(view);
  const ray = camera({ ...view, lens: undefined }, basis, width, height);
  const scene = rays(objects);
  const alone = model && rays([model]);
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
    if (!alone) continue;
    // A surface between the eye and the near plane threatens clearance but
    // cannot block the rendered subject. Repeat that ray with camera clipping.
    if (d < near) d = scene.cast(origin, direction, near, far, front);
    if (d >= far) continue;
    if (front.instance.id === subject) {
      visible++;
      potential++;
    } else if (alone.cast(origin, direction, near, far, target) < far) {
      potential++;
      const id = front.instance.id;
      blockers.set(id, (blockers.get(id) ?? 0) + 1);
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
  const delta = model.position.map((v, i) => v - view.eye[i]);
  const distance = dot(delta, basis.forward);
  const perspective = view.mode === 'perspective';
  const span = perspective ? 2 * Math.tan(view.size * Math.PI / 360) : view.size;
  const axis = (side, i) => (dot(delta, side) / (perspective ? distance : 1) + (view.shift?.[i] ?? 0)) / span;
  // The origin is an aid to composition. Only triangle visibility sets a flag.
  const anchor = !perspective || distance > 0
    ? [rounded(0.5 + axis(basis.right, 0) * height / width), rounded(0.5 - axis(basis.up, 1))] : undefined;
  row.subject = {
    depth: rounded(distance), ...(anchor && { anchor }), visible, potential,
    coverage: ratio(visible, cols * rows), visibility: potential ? ratio(visible, potential) : null,
    blockers: Array.from(blockers, ([object, count]) => ({ object, count })).sort((a, b) => b.count - a.count),
  };
  if (!potential) flags.push('unsampled');
  else if (!visible) flags.push('blocked');
  else if (2 * visible < potential) flags.push('mostly-blocked');
  return row;
}

export function framing({ details, timeline, fps, first, last, width, height }, { subject, stride = 1, clearance = 0.25 } = {}) {
  if (subject !== undefined && (typeof subject !== 'string' || !subject.trim())) {
    throw new Diagnostic('RG405', 'Name a scene object or recorded node as the framing subject.');
  }
  if (!Number.isSafeInteger(stride) || stride < 1) throw new Diagnostic('RG405', 'Choose a positive whole frame stride.');
  if (!Number.isFinite(clearance) || clearance < 0) throw new Diagnostic('RG405', 'Camera clearance must be a nonnegative distance in metres.');

  const rays = positionRays(graphics.faces);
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
    const row = scene ? inspect(scene, subject, clearance, grid, width, height, rays) : { flags: ['no-camera'] };
    samples.push({ frame, ...(shot && { shot }), ...row });
    if (row.flags.length) flagged++;
  }
  return { target: details.target, width, height, range: [first, last], grid, stride, clearance,
    ...(subject !== undefined && { subject }), flagged, samples };
}

export function framingText({ target, width, height, subject, samples, flagged, stride }) {
  const lines = [`${target} · ${width}×${height} · ${samples.length} sampled · ${flagged} flagged${subject ? ' · ' + subject : ''}`];
  let start, end, previous;
  function flush() {
    if (previous) lines.push(`${start === end ? 'frame ' + start : 'frames ' + start + '–' + end} · ${previous}`);
  }
  for (const row of samples) {
    if (!row.flags.length) continue;
    const blocker = row.subject?.blockers[0]?.object;
    const line = [row.shot, ...row.flags, row.close && 'near ' + row.nearest.object, blocker && 'behind ' + blocker].filter(Boolean).join(' · ');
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
