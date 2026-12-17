// A film delivery still owns a complete, independently verifiable PNG
// sequence. This optional index can save drawing when only one cut changes.
import { lstatSync } from 'node:fs';
import { resolve } from 'node:path';
import { encodeProgram, reachable } from './compiler.mjs';
import { core, engineDigest, fileInside, hash, version } from './project.mjs';

const maxFrames = 7200;
const maxClips = 32;
const maxBytes = 1024 * 1024;
const digest = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
const signature = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');

// A stage replay has two picture inputs. The recording supplies every
// object, action and sampled light. The flattened clip supplies the local
// clock and all overrides. Admit only known value types on that clip.
const stageFields = new Set(['kind', 'start', 'end', 'speed', 'duration', 'interpolation', 'view', 'viewKeys',
  'viewOrigin', 'viewCurved', 'travel', 'aim', 'lens', 'shutter', 'shadowMaps', 'lighting', 'selection']);
const stageLighting = new Set(['shadows', 'bloom', 'lamps', 'exposure', 'tone']);
const stageLens = new Set(['aperture', 'focus', 'samples', 'blades', 'raw', 'joint', 'keys', 'origin', 'subject']);

// A short program can reuse one exact time in 64 camera or shutter keys.
// Bound each integer before decimal conversion, as for take event times.
const stageLimit = 10n ** 512n;
const smallInteger = value => value > -stageLimit && value < stageLimit;
const smallTime = time => smallInteger(time.n) && smallInteger(time.d);

// Give container types disjoint encodings. Raw JSON loses Sets and the
// sign of zero, and structured clone bytes can vary with VM storage.
function stageValue(value) {
  if (value === undefined) return ['undefined'];
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return value;
  if (typeof value === 'bigint' && smallInteger(value)) return ['bigint', String(value)];
  if (Number.isFinite(value)) return Object.is(value, -0) ? ['-0'] : value;
  if (value instanceof Set) return ['set', [...value].map(stageValue)];
  if (Array.isArray(value)) return ['list', value.map(stageValue)];
  if (typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    return ['record', Object.entries(value).map(([key, item]) => [key, stageValue(item)])];
  }
  throw new TypeError('Unsupported recorded shot value.');
}

function recordedShots(project, { plan, fps, timeline }) {
  const inputs = Object.entries(plan.inputs);
  if (inputs.length !== 1 || !smallTime(fps)) return;
  const [[path, sha256]] = inputs;
  // Require one memoized input with one literal read. Multiple declarations
  // can observe different bytes at the same path even with one inputs key.
  const declarations = reachable(project.program, plan.item.id, plan.item.settings);
  const sources = [...declarations.values()].filter(decl => decl.kind === 'input');
  const input = sources[0]?.value;
  const literal = input?.bound?.[0]?.value;
  if (sources.length !== 1 || input?.builtin !== 'takeFile' || literal?.kind !== 'string' ||
      literal.value !== path || !digest(sha256)) return;
  const take = timeline.segments[0].clip.take;
  if (take?.format !== 'riffglass.stage-take/1') return;

  let remaining = maxBytes;
  const result = [];
  for (const [i, { start, end, clip }] of timeline.segments.entries()) {
    const shot = timeline.shots[i];
    if (!smallTime(start) || !smallTime(end) ||
        core.compare(start, shot.start) || core.compare(end, shot.end)) return;
    // Source locations only report faults. Keep every lens setting and
    // the entire focus track, including keys between frame starts.
    const { take: source, lightingLoc, ...state } = clip;
    if (source !== take || state.kind !== 'take' ||
        Object.keys(state).some(key => state[key] !== undefined && !stageFields.has(key)) ||
        Object.keys(state.lighting ?? {}).some(key => !stageLighting.has(key))) return;
    if (state.lens) {
      const { loc, ...lens } = state.lens;
      if (Object.keys(lens).some(key => !stageLens.has(key))) return;
      state.lens = lens;
    }
    const first = Number(core.ceil(core.mul(start, fps)));
    const last = Number(core.ceil(core.mul(end, fps)));
    if (last <= first) return;
    const phase = core.sub(core.frameTime(first, fps), start);
    let recipe;
    try {
      recipe = JSON.stringify(['stage-shot/1', path, sha256, shot.name, core.show(phase), stageValue(state)]);
    } catch {
      return;
    }
    if ((remaining -= Buffer.byteLength(recipe)) < 0) return;
    result.push([hash(recipe), first, last]);
  }
  return result;
}

// The authored scene path requires named 3D clip constants with a
// one-to-one mapping to segments. These pictures use the clip's local clock.
// Do not infer dependencies from poses or a JSON dump of a sampled scene.
function describe(project, { plan, fps, timeline, first, last, details, shot, options }) {
  const { segments, overlays, subtitles, shots } = timeline;
  if (first || last !== details.frames || last > maxFrames || shot || details.plate ||
      options.frame !== undefined || options.range !== undefined ||
      segments.length < 2 || segments.length > maxClips || overlays.length || subtitles.length ||
      shots.length !== segments.length || plan.meshes.size || plan.textures.size ||
      plan.language.length > maxBytes || Buffer.byteLength(plan.language) > maxBytes) return;
  if (Object.keys(plan.inputs).length) return recordedShots(project, { plan, fps, timeline });
  if (plan.value.length !== segments.length) return;
  const program = project.program, video = program.declarations.get(plan.item.id);
  const list = video?.body?.[0]?.value;
  if (video?.body?.length !== 1 || video.body[0].kind !== 'sequence' ||
      list?.kind !== 'list' || list.items.length !== segments.length) return;

  const result = [], hashes = new Map();
  for (const [i, segment] of segments.entries()) {
    const expr = list.items[i], entry = program.declarations.get(expr.binding);
    const { start, end, clip } = segment, named = plan.value[i];
    if (expr.kind !== 'name' || entry?.kind !== 'const' || entry.type !== 'Clip' ||
        named.kind !== 'shot' || named.clip.kind !== 'scene3d' || clip.kind !== 'scene3d' ||
        clip.tracing || clip.caption || named.name !== shots[i].name ||
        core.compare(start, shots[i].start) || core.compare(end, shots[i].end)) return;

    // The same local time grid survives a whole-frame shift. If an earlier
    // cut moves by a fraction of a frame, even the first sample is different.
    // Duration also determines where the last exposure stops at a cut.
    const begin = Number(core.ceil(core.mul(start, fps)));
    const until = Number(core.ceil(core.mul(end, fps)));
    if (until <= begin) return;
    const phase = core.sub(core.frameTime(begin, fps), start);
    const dependencies = [];
    for (const [id, declaration] of reachable(program, expr.binding)) {
      if (!hashes.has(id)) {
        if (hashes.size >= 4096) return;
        hashes.set(id, hash(encodeProgram([[id, declaration]]).language));
      }
      dependencies.push(hashes.get(id));
    }
    const key = hash(JSON.stringify([dependencies, core.show(phase), core.show(core.sub(end, start))]));
    result.push([key, begin, until]);
  }
  return result;
}

function read(project, path, limit) {
  if (fileInside(project.root, path) !== resolve(project.root, path)) return;
  return project.read(path, limit);
}

// Treat the index as disposable. Validate all bounds before deriving a
// donor path. The checksum detects damage within the local cache. Like
// ordinary resume it cannot authenticate data from another machine.
function previous(project, path, scope) {
  try {
    const bytes = read(project, path, maxBytes);
    if (!bytes) return;
    const { sequence, shots, frames, checksum } = JSON.parse(bytes);
    if (!digest(sequence) || !digest(checksum) || !Array.isArray(frames) ||
        frames.length > maxFrames || !frames.every(digest) ||
        !Array.isArray(shots) || shots.length < 2 || shots.length > maxClips) return;
    let next = 0;
    const starts = new Map();
    for (const row of shots) {
      if (!Array.isArray(row) || row.length !== 3) return;
      const [key, first, last] = row;
      if (!digest(key) || starts.has(key) || first !== next || !Number.isSafeInteger(last) ||
          last <= first || last > frames.length) return;
      starts.set(key, [first, last]);
      next = last;
    }
    if (next !== frames.length || checksum !== hash(JSON.stringify([scope, sequence, shots, frames]))) return;
    return { sequence, starts, frames };
  } catch {
    return;
  }
}

function donor(project, prior, index, width, height) {
  const file = `build/_frames/${prior.sequence.slice(0, 24)}/frame-${String(index).padStart(6, '0')}.png`;
  try {
    const expected = prior.frames[index];
    if (read(project, file + '.sha256', 128)?.toString() !== expected) return;
    // Our PNG is a single deflated stream of RGBA8 rows plus the header.
    // Leave room for zlib overhead without loading a huge file for a thumbnail.
    const bound = Math.ceil((width * 4 + 1) * height * 1.02) + 1024;
    const data = read(project, file, Math.min(bound, 64 * 1024 * 1024));
    if (data?.length >= 33 && data.subarray(0, signature.length).equals(signature) &&
        data.readUInt32BE(16) === width && data.readUInt32BE(20) === height && hash(data) === expected) return data;
  } catch {
    // A missing, damaged or unreadable donor is a per-frame miss.
  }
}

export function reuseShots(project, prepared, job, missing) {
  if (!missing.length || prepared.details.plate) return;
  const shots = describe(project, prepared);
  if (!shots) return;
  const { plan, width, height, fps, details: { quality } } = prepared;
  const { spatial, temporal, shutterDegrees } = quality;
  const profile = hash(JSON.stringify([plan.item.id, plan.item.path, width, height, spatial, temporal, shutterDegrees]));
  const scope = hash(JSON.stringify(['riffglass.shots/1', 'software', version, engineDigest('Video'),
    process.version, process.versions.zlib, process.arch, process.platform, core.show(fps), profile]));
  const path = `build/_frames/${profile.slice(0, 24)}.shots.json`;
  const prior = previous(project, path, scope);
  const sequence = job.key;
  const complete = missing.length === prepared.last;
  let reused = 0;
  if (prior && prior.sequence.slice(0, 24) !== sequence.slice(0, 24)) {
    let cursor = 0;
    for (const [key, first, last] of shots) {
      const old = prior.starts.get(key);
      if (!old || old[1] - old[0] !== last - first) continue;
      while (cursor < missing.length && missing[cursor] < first) cursor++;
      while (cursor < missing.length && missing[cursor] < last) {
        const index = missing[cursor++];
        const png = donor(project, prior, old[0] + index - first, width, height);
        if (!png) continue;
        // Copy the verified bytes. A write error in the new sequence must
        // fail normally, even when the previous delivery is still intact.
        job.write(index, png);
        reused++;
      }
    }
  }
  return {
    reused,
    publish() {
      // Never promote a caller-replaced same-revision PNG and sidecar
      // into proof for a different revision. Partial resumes keep old proof.
      if (!complete) return;
      const frames = job.digests;
      const checksum = hash(JSON.stringify([scope, sequence, shots, frames]));
      try {
        const existing = lstatSync(resolve(project.root, path), { throwIfNoEntry: false });
        if (existing && !existing.isFile()) return;
        project.write(path, JSON.stringify({ sequence, shots, frames, checksum }) + '\n');
      } catch {
        // Publishing this optional hint cannot invalidate a finished movie.
      }
    },
  };
}
