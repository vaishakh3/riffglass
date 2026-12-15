// Build a bounded set of timeline landmarks, then compare pinhole thumbnails.
// Times stay rational all the way to the first frame on or after each mark.
import { Diagnostic } from './diagnostic.mjs';
import { core } from './project.mjs';

const { add, sub, div, mul, ceil, frameTime, compare, timeAt, show } = core;
const probeLimit = 16;
const markerLimit = 4096;

function spread(list, count) {
  if (list.length <= count) return list;
  if (count <= 1) return count ? [list[Math.floor(list.length / 2)]] : [];
  return Array.from({ length: count }, (_, i) => list[Math.round(i * (list.length - 1) / (count - 1))]);
}

// A bend past 90° is a useful frame even if its subject covers only a
// handful of pixels. Do not bridge a missing sample or a base-layer cut.
function travel(samples, boundaries = []) {
  let previous, middle, turn, metres, cut = 0;
  const length = (a, b) => Math.hypot(...a.position.map((v, i) => v - b.position[i]));
  for (const sample of samples) {
    if (!sample.position || boundaries[cut] <= sample.frame) {
      while (boundaries[cut] <= sample.frame) cut++;
      previous = middle = undefined;
    }
    if (!sample.position) continue;
    if (middle) {
      const step = length(middle, sample);
      metres = (metres ?? 0) + step;
      if (step === 0) continue; // Hold the first sample of a stationary run.
      if (previous) {
        const dot = middle.position.reduce((sum, v, i) =>
          sum + (v - previous.position[i]) * (sample.position[i] - v), 0);
        const score = length(previous, middle) + step - length(previous, sample);
        if (dot < 0 && score > (turn?.score ?? 1e-6)) {
          turn = { score, frame: middle.frame };
        }
      }
    }
    previous = middle;
    middle = sample;
  }
  return { metres, turn };
}

// The scene graph is topologically ordered. A moving parent can carry
// an otherwise static subject through the entire action.
function subjectTracks(clip, id) {
  if (clip.selection?.hidden?.has(id) || clip.selection?.only && !clip.selection.only.has(id)) return;
  const { nodes } = clip.scene;
  const tracks = new Set();
  for (let i = nodes.findIndex(n => n.id === id && n.mesh); i >= 0 && id; i--) {
    if (nodes[i].id !== id) continue;
    if (nodes[i].keys) tracks.add(nodes[i].keys);
    id = nodes[i].parent;
  }
  return tracks;
}

function landmarks({ timeline, first, last, fps }, eventFraction, subject) {
  const frame = t => Number(ceil(mul(t, fps)));
  const marks = new Map();
  let spent = 0, truncated = false, candidate;
  function mark(index, kind, event) {
    if (index < first || index >= last) return;
    if (!marks.has(index)) marks.set(index, { frame: index, reasons: [] });
    const entry = marks.get(index);
    if (!entry.reasons.includes(kind)) entry.reasons.push(kind);
    if (event && !entry.event) entry.event = event;
  }
  mark(first, 'start');
  mark(last - 1, 'end');
  const shots = timeline.shots.map(({ name, start, end }) => ({ name, start: frame(start), end: frame(end) }));
  const segmentStarts = new Set(), authored = [];
  for (const { start, end, clip } of timeline.segments) {
    const begin = frame(start), until = frame(end);
    if (begin >= last || until <= first || until <= begin) continue;
    if (subject && clip.kind === 'scene3d') authored.push([begin, until]);
    if (begin > first) {
      mark(begin - 1, 'before-cut');
      mark(begin, 'cut');
      segmentStarts.add(begin);
    }
    const projectFrame = time => frame(add(start, div(sub(time, clip.start), clip.speed)));
    if (clip.kind === 'take') {
      // Use the same rational clock as Event.timeAt. Within one tick the
      // emission order need not match the order of the contact fractions.
      const { tickRate, events } = clip.take;
      for (const e of events ?? []) {
        if (++spent > markerLimit) { truncated = true; break; }
        if (compare(timeAt(e.tick, tickRate, 0), clip.end) >= 0) break;
        if (compare(timeAt(e.tick, tickRate), clip.start) < 0) continue;
        const event = { id: e.id, tick: e.tick };
        if (eventFraction && Object.hasOwn(e.fields, eventFraction)) {
          const value = e.fields[eventFraction];
          if (!Number.isFinite(value) || value < 0 || value > 1) {
            throw new Diagnostic('RG405', `Expected ${eventFraction} between 0 and 1 on ${e.id} at tick ${e.tick}.`);
          }
          event.fraction = value;
        }
        const time = timeAt(e.tick, tickRate, event.fraction);
        if (compare(time, clip.start) < 0 || compare(time, clip.end) >= 0) continue;
        const index = projectFrame(time);
        if (index < until) mark(index, 'event', event);
      }
    }
    if (spent <= markerLimit && (clip.kind === 'scene3d' || clip.kind === 'take')) {
      const tracks = clip.kind === 'take'
        ? [[clip.viewKeys, clip.viewOrigin], [clip.cameraKeys, clip.cameraOrigin]]
        : [[clip.viewKeys], ...clip.scene.nodes.map(node => [node.keys])];
      const subjects = subject && clip.kind === 'scene3d' && subjectTracks(clip, subject);
      for (const [track, origin] of tracks) {
        if (spent > markerLimit) break;
        const samples = subjects && subjects.has(track) ? [] : undefined;
        for (const key of track ?? []) {
          if (++spent > markerLimit) { truncated = true; break; }
          const at = origin ? add(origin, key.time) : key.time;
          if (compare(at, clip.start) < 0) continue;
          const index = projectFrame(at);
          if (index >= until) break;
          mark(index, 'key');
          if (samples && index >= first && index < last) {
            samples.push({ frame: index, position: key.pose.position });
          }
        }
        if (samples) {
          const { turn } = travel(samples);
          if (turn && turn.score > (candidate?.score ?? 0)) {
            // Retiming can put adjacent keys on one output frame. Check
            // the adjacent pictures rather than trusting the key values.
            const from = Math.max(first, begin), to = Math.min(last, until);
            candidate = { ...turn, frames: [turn.frame, turn.frame - 1, turn.frame + 1].filter(i => i >= from && i < to) };
          }
        }
      }
    }
  }
  const boundaries = [...segmentStarts].sort((a, b) => a - b);
  const entries = [...marks.values()].sort((a, b) => a.frame - b.frame);
  const label = index => {
    const shot = shots.find(s => index >= s.start && index < s.end);
    return { ...(marks.get(index) ?? { frame: index, reasons: [] }),
      time: show(frameTime(index, fps)), ...(shot && { shot: shot.name }) };
  };
  return { entries, boundaries, label, truncated, candidate, authored };
}

function distance(a, b) {
  let total = 0;
  for (let i = 0; i < a.length; i++) total += Math.abs(a[i] - b[i]);
  return total / (a.length * 255);
}

export function selectFrames(prepared, { frames, count = 6, eventFraction, subject }, thumbnail) {
  const { first, last } = prepared;
  const { entries, boundaries, label, truncated, candidate, authored } = landmarks(prepared, eventFraction, !frames && subject);
  const events = entries.filter(r => r.event).map(r => r.frame);
  const keys = entries.filter(r => r.reasons.includes('key')).map(r => r.frame);
  const notes = { range: [first, last], cuts: boundaries.length, eventFrames: events.length, keyFrames: keys.length,
    ...(eventFraction && { eventFraction }), ...(truncated && { markerLimit }) };
  // Exact requests preserve order and do no exploratory rendering.
  if (frames) return { ...notes, probes: 0, selection: frames.map(frame => label(frame)) };
  const limit = Math.min(count, last - first);
  const selected = new Set([first, last - 1]);
  const fixed = list => {
    const left = Math.max(0, limit - selected.size);
    for (const n of spread(list.filter(i => !selected.has(i)), left)) selected.add(n);
  };
  // Reserve space for a visually different moment and a motion or event key.
  if (selected.size < limit - 1 && events.length) fixed(spread(events, 1));
  if (selected.size < limit - 1 && boundaries.length) {
    const [cut] = spread(boundaries, 1);
    fixed([cut]);
    if (selected.size < limit - 1) fixed([cut - 1]);
  }
  if (selected.size < limit - 1) fixed(spread(keys.filter(i => !selected.has(i)), 1));
  const probes = new Set(selected);
  if (selected.size < limit) {
    const probe = list => {
      for (const index of list) if (probes.size < probeLimit) probes.add(index);
    };
    if (candidate) probe(candidate.frames);
    probe(spread([...new Set([...events, ...keys, ...boundaries])].sort((a, b) => a - b), 4));
    const available = Math.min(last - first, probeLimit - probes.size + 2);
    const evenly = n => Array.from({ length: n }, (_, i) => Math.round(first + (last - first - 1) * i / (n - 1)));
    probe(evenly(available));
    probe(evenly(Math.min(probeLimit, last - first)));
  }
  const explored = selected.size < limit;
  const images = new Map();
  const samples = [];
  if (explored) for (const index of [...probes].sort((a, b) => a - b)) {
    const probe = thumbnail(index);
    images.set(index, probe.pixels ?? probe);
    // A recording can reuse an ID or teleport between probes.
    if (probe.position && authored.some(([from, to]) => index >= from && index < to)) {
      samples.push({ frame: index, position: probe.position });
    } else if (subject) samples.push({ frame: index });
  }
  // Local keys nominate probes. Only sampled world positions establish
  // an actual reversal. Preserve event and cut reservations above.
  const { metres, turn } = travel(samples, boundaries);
  if (metres !== undefined) notes.subjectTravel = Number(metres.toFixed(6));
  if (turn && selected.size < limit) selected.add(turn.frame);
  // Greedy farthest-first by mean absolute RGBA difference. Resolve equal
  // pictures by distance in time, then the lower frame number.
  const extra = new Map();
  while (selected.size < limit) {
    let best, score = -1, separation = -1;
    for (const [index, image] of images) {
      if (selected.has(index)) continue;
      let delta = Infinity, time = Infinity;
      for (const previous of selected) {
        delta = Math.min(delta, distance(image, images.get(previous)));
        time = Math.min(time, Math.abs(index - previous));
      }
      if (delta > score || (delta === score && time > separation)) {
        best = index; score = delta; separation = time;
      }
    }
    if (best === undefined) break;
    selected.add(best);
    extra.set(best, score);
  }
  const selection = [...selected].sort((a, b) => a - b).map(index => {
    const info = label(index);
    if (turn?.frame === index) info.reasons = [...info.reasons, 'subject-turn'];
    if (extra.has(index)) {
      const change = extra.get(index);
      info.reasons = [...info.reasons, change > 0 ? 'change' : 'spacing'];
      info.change = Number(change.toFixed(6));
    }
    return info;
  });
  return { ...notes, probes: images.size, selection };
}
