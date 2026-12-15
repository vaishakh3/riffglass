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

// Accept only a literal sequence of named 3D clip constants with a
// one-to-one mapping to segments. These pictures use the clip's local clock.
// Do not infer dependencies from poses or a JSON dump of a sampled scene.
function describe(project, { plan, fps, timeline, first, last, details, shot, options }) {
  const { segments, overlays, subtitles, shots } = timeline;
  if (first || last !== details.frames || last > maxFrames || shot || details.plate ||
      options.frame !== undefined || options.range !== undefined ||
      segments.length < 2 || segments.length > maxClips || overlays.length || subtitles.length ||
      plan.value.length !== segments.length || shots.length !== segments.length ||
      plan.meshes.size || plan.textures.size || Object.keys(plan.inputs).length ||
      plan.language.length > maxBytes || Buffer.byteLength(plan.language) > maxBytes) return;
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
