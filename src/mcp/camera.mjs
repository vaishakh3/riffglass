import { Diagnostic } from '../diagnostic.mjs';
import { core } from '../project.mjs';

const round = value => Number(value.toFixed(6));
function describe(view) {
  return {
    projection: view.mode, eye: view.eye.map(round), aim: view.target.map(round), roll: round(view.roll ?? 0),
    ...(view.mode === 'perspective' ? { fov: round(view.size) } : { height: round(view.size) }),
    ...(view.lens && { focus: round(view.lens.focus), aperture: view.lens.aperture, blades: view.lens.blades }),
  };
}

export function cameraCurve({ item, plan }, index, currentOnly) {
  if (item.type !== 'Video') throw new Diagnostic('RG404', `${item.name} is not a video target.`);
  const timeline = core.timeline(plan.value);
  const time = core.frameTime(index, plan.fps);
  const segment = timeline.segments.find(segment => core.compare(time, segment.end) < 0);
  if (!segment) throw new Diagnostic('RG405', `Frame ${index} is past the end of ${item.name}.`);
  const at = timeline.cameraAt(time);
  if (!at) throw new Diagnostic('RG404', `Frame ${index} of ${item.name} has no 3D camera on the base track.`);
  const { clip, start, end } = segment;
  const firstFrame = Number(core.ceil(core.mul(start, plan.fps)));
  const lastFrame = Number(core.ceil(core.mul(end, plan.fps))) - 1;
  const sample = (frame, time, view) => ({
    frame, ...describe(view), ...(clip.shutter && { shutter: timeline.shutterAt(time) }),
  });
  const current = sample(index, time, at);
  const result = { target: item.name, clip: timeline.segments.indexOf(segment), firstFrame, lastFrame, current };
  if (currentOnly) return result;
  const count = Math.min(120, lastFrame - firstFrame + 1);
  const samples = Array.from({ length: count }, (_, step) => {
    const frame = count === 1 ? firstFrame : firstFrame + Math.round(step * (lastFrame - firstFrame) / (count - 1));
    if (frame === index) return current;
    const time = core.frameTime(frame, plan.fps);
    return sample(frame, time, timeline.cameraAt(time));
  });
  const keys = [];
  function track(name, entries, origin = core.zero) {
    for (const [i, key] of (entries ?? []).entries()) {
      const sourceTime = core.add(origin, key.time);
      const film = core.add(start, core.div(core.sub(sourceTime, clip.start), clip.speed ?? core.one));
      const inside = core.compare(film, start) >= 0 && core.compare(film, end) < 0;
      const nearest = Math.round(core.asNumber(core.mul(film, plan.fps)));
      keys.push({
        track: name, number: i + 1, time: core.show(key.time), filmTime: core.show(film), easing: key.easing,
        ...(key.view ? describe(key.view) : key.angle !== undefined ? { shutter: key.angle } : { focus: key.distance }),
        ...(inside && { frame: Math.max(firstFrame, Math.min(lastFrame, nearest)) }),
      });
    }
  }
  const rail = ({ path, from, to, easing }) => ({
    length: round(path.length), closed: path.closed, from, to, easing,
    distance: round(path.length * Math.abs(to - from)),
  });
  track('view', clip.viewKeys, clip.viewOrigin);
  track('focus', clip.lens?.keys, clip.lens?.origin);
  track('shutter', clip.shutter?.keys, clip.shutter?.origin);
  return { ...result, samples, keys,
    ...(clip.rail && { rail: rail(clip.rail) }),
    ...(clip.aimRail && { aimRail: rail(clip.aimRail) }),
    path: clip.rail ? 'rail' : clip.viewKeys ? (clip.viewCurved ? 'curved' : 'straight') : clip.view ? 'fixed'
      : clip.orbit?.yaw ? 'orbit' : clip.kind === 'take' ? 'recorded' : 'fixed',
    ...(clip.travel && { travel: clip.travel }),
    ...(clip.aim && { aim: { object: clip.aim.object, lift: clip.aim.lift, lag: core.show(clip.aim.lag) } }),
    ...(clip.lens?.subject && { focus: clip.lens.subject }),
  };
}
