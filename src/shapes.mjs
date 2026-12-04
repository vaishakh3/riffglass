// Keyed shape amounts: a track is { shape, keys: [{ time (seconds), amount }], easing }, held before its first key and after its last.

const stretch = ({ keys }, seconds, later) => {
  let next = keys.findIndex(key => later ? key.time > seconds : key.time >= seconds);
  if (next < 0) next = keys.length;
  return next === 0 || next === keys.length ? undefined : [keys[next - 1], keys[next]];
};

export function shapeAmount(track, seconds) {
  const { keys, easing } = track;
  if (seconds <= keys[0].time) return keys[0].amount;
  if (seconds >= keys.at(-1).time) return keys.at(-1).amount;
  const [before, after] = stretch(track, seconds, true);
  let phase = (seconds - before.time) / (after.time - before.time);
  if (easing === 'smooth') phase = phase * phase * (3 - 2 * phase);
  return before.amount + (after.amount - before.amount) * phase;
}

// The rate of change per second just before (`later` false) or just after a time.
export function shapeSlope(track, seconds, later) {
  const between = stretch(track, seconds, later);
  if (!between) return 0;
  const [before, after] = between;
  const rate = (after.amount - before.amount) / (after.time - before.time);
  if (track.easing !== 'smooth') return rate;
  const phase = (seconds - before.time) / (after.time - before.time);
  return rate * 6 * phase * (1 - phase);
}
