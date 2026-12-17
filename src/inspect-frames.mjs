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
          turn = { score, frame: middle.frame, phase: middle.phase };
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
  const { nodes } = clip.scene;
  const tracks = new Set();
  for (let i = nodes.findIndex(n => n.id === id && n.mesh); i >= 0 && id; i--) {
    if (nodes[i].id !== id) continue;
    if (nodes[i].keys) tracks.add(nodes[i].keys);
    id = nodes[i].parent;
  }
  return tracks;
}

// Use the same continuity rule as stageAt(): a matching object, mesh
// and per-tick distance. Inspect only world-space positions in the baked
// recording. Never rebuild a mesh, camera or scene to nominate a probe.
function takeTrack({ clip, start }, id, from, to, fps, projectFrame, budget) {
  const { take, interpolation } = clip;
  const rate = core.fraction(BigInt(take.tickRate));
  const at = i => mul(add(clip.start, mul(sub(frameTime(i, fps), start), clip.speed)), rate);
  // Include the bounding ticks for interpolation at fractional frame times.
  const first = at(from), final = at(to - 1);
  const begin = Number(first.n / first.d), last = Number(ceil(final));
  // Charge one unit per tick and another for every additional block
  // of up to 256 slots, even if the subject never appears.
  budget.left -= last - begin + 1;
  if (budget.left < 0) return;
  const gaps = [], samples = [];
  let prior, slot = 0;
  for (let tick = begin; tick <= last; tick++) {
    const rows = take.samples[tick - take.startTick][2];
    if (rows.length > 256 && (budget.left -= Math.ceil(rows.length / 256) - 1) < 0) return;
    // Compact recordings often reuse the same pose in the same slot.
    // A change of draw order must still follow the requested ID.
    if (rows[slot]?.[0] !== id) {
      slot = 0;
      while (slot < rows.length && rows[slot][0] !== id) slot++;
    }
    const row = rows[slot];
    if (prior === row && !row?.[8]?.sweep) continue;
    if (prior && (!row || prior[1] !== row[1] ||
        Math.hypot(row[2] - prior[2], row[3] - prior[3], row[4] - prior[4]) > interpolation.distance)) {
      gaps.push(projectFrame(core.tickTime(tick, take.tickRate)));
      samples.push({});
      prior = undefined;
    }
    if (row) {
      // A collision can reverse and return between identical tick positions.
      // Its recorded sweep ends exactly at the later tick.
      const sweep = prior && row[8]?.sweep;
      if (sweep) {
        budget.left -= sweep.length - 1;
        if (budget.left < 0) return;
        for (let i = 0; i < sweep.length - 1; i++) {
          const step = sweep[i];
          // A sweep can extend beyond either end of a trimmed window.
          if (tick === begin + 1 && step[0] <= core.asNumber(first) - begin) continue;
          if (tick === last && step[0] >= core.asNumber(final) - last + 1) break;
          samples.push({ frame: tick, phase: step[0], position: step.slice(1, 4) });
        }
      }
      samples.push({ frame: tick, position: row.slice(2, 5) });
    }
    prior = row;
  }
  const { turn } = travel(samples);
  if (turn) turn.frame = projectFrame(timeAt(turn.frame, take.tickRate, turn.phase));
  return { gaps, turn };
}

function landmarks({ timeline, first, last, fps }, eventFraction, subject, cues) {
  const frame = t => Number(ceil(mul(t, fps)));
  const marks = new Map();
  let spent = 0, lightsLeft = markerLimit, truncated = false, candidate;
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
  const segmentStarts = new Set(), tracked = [], gaps = [];
  // A long take cannot consume the event and animation landmark budget.
  const budget = { left: markerLimit };
  for (const { start, end, clip } of timeline.segments) {
    const begin = frame(start), until = frame(end);
    if (begin >= last || until <= first || until <= begin) continue;
    if (begin > first) {
      mark(begin - 1, 'before-cut');
      mark(begin, 'cut');
      segmentStarts.add(begin);
    }
    const projectFrame = time => frame(add(start, div(sub(time, clip.start), clip.speed)));
    const visible = subject && !clip.selection?.hidden?.has(subject) &&
      (!clip.selection?.only || clip.selection.only.has(subject));
    const from = Math.max(first, begin), to = Math.min(last, until);
    function nominate(turn) {
      if (turn && turn.frame >= from && turn.frame < to && turn.score > (candidate?.score ?? 0)) {
        // Retiming can put adjacent keys on one output frame. Check
        // the adjacent pictures rather than trusting the key values.
        candidate = { ...turn, frames: [turn.frame, turn.frame - 1, turn.frame + 1].filter(i => i >= from && i < to) };
      }
    }
    // The first and last light values hold beyond the track. An interior
    // key can flash between uniform probes. Map the clock saved when
    // withPanelTrack was attached, even through later trims and retimes.
    // Use a separate allowance so lights cannot crowd out events or poses.
    if (cues && lightsLeft >= 0 && clip.lighting?.panels) {
      for (const { keys, origin, speed } of clip.lighting.panels) {
        if (!keys) continue;
        for (let i = 1; i < keys.length - 1; i++) {
          if (--lightsLeft < 0) { truncated = true; break; }
          const time = add(origin, mul(keys[i].time, speed));
          if (compare(time, clip.start) < 0) continue;
          const index = projectFrame(time);
          if (index >= to) break;
          if (index >= from) cues.add(index);
        }
        if (lightsLeft < 0) break;
      }
    }
    if (visible && clip.kind === 'scene3d') tracked.push([begin, until]);
    if (clip.kind === 'take') {
      if (visible && clip.interpolation && clip.take.format === 'riffglass.stage-take/1' && budget.left >= 0) {
        const track = takeTrack({ clip, start }, subject, from, to, fps, projectFrame, budget);
        if (track) {
          tracked.push([begin, until]);
          gaps.push(...track.gaps);
          nominate(track.turn);
        } else truncated = true; // A partial scan cannot rule out jumps.
      }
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
      const subjects = visible && clip.kind === 'scene3d' && subjectTracks(clip, subject);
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
        if (samples) nominate(travel(samples).turn);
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
  return { entries, boundaries, label, truncated, candidate, tracked, gaps };
}

// A light pointing away may change no pixels. Suggest probes only, never
// reserve a tile. Replace nearby uniform samples and protect all landmarks,
// including the neighbors of a possible subject turn.
function probeLights(probes, cues, entries, candidate, span) {
  const fixed = new Set(entries.map(entry => entry.frame));
  for (const index of candidate?.frames ?? []) fixed.add(index);
  const free = [...probes].filter(i => !fixed.has(i) && !cues.has(i));
  const radius = Math.ceil(span / (probeLimit - 1));
  const missing = [...cues].filter(i => !probes.has(i)).sort((a, b) => a - b);
  for (const cue of spread(missing, Math.min(4, free.length))) {
    const near = free.reduce((a, b) => Math.abs(cue - b) < Math.abs(cue - a) ? b : a);
    // A cluster of light keys must not empty a distant part of the film.
    if (Math.abs(cue - near) > radius) continue;
    free.splice(free.indexOf(near), 1);
    probes.delete(near);
    probes.add(cue);
  }
}

function distance(a, b) {
  let total = 0;
  for (let i = 0; i < a.length; i++) total += Math.abs(a[i] - b[i]);
  return total / (a.length * 255);
}

export function selectFrames(prepared, { frames, count = 6, eventFraction, subject }, thumbnail) {
  const { first, last } = prepared;
  const explore = !frames && Math.min(count, last - first) > 2;
  const cues = explore && last - first > probeLimit ? new Set() : undefined;
  const { entries, boundaries, label, truncated, candidate, tracked, gaps } =
    landmarks(prepared, eventFraction, explore && subject, cues);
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
    if (cues?.size) probeLights(probes, cues, entries, candidate, last - first - 1);
  }
  const explored = selected.size < limit;
  const images = new Map();
  const samples = [];
  if (explored) for (const index of [...probes].sort((a, b) => a - b)) {
    const probe = thumbnail(index);
    images.set(index, probe.pixels ?? probe);
    if (probe.position && tracked.some(([from, to]) => index >= from && index < to)) {
      samples.push({ frame: index, position: probe.position });
    } else if (subject) samples.push({ frame: index });
  }
  // Only sampled world positions establish an actual reversal. Preserve
  // the event and cut reservations above.
  const breaks = gaps.length ? [...boundaries, ...gaps].sort((a, b) => a - b) : boundaries;
  const { metres, turn } = travel(samples, breaks);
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
