// One independently restarted browser per block. Resample whole paired blocks, never
// individual frames. Frames sharing a browser or shader cache are not independent runs.
export const order = ['riffglass', 'three', 'three', 'riffglass'];

export function percentile(values, fraction) {
  return values.toSorted((a, b) => a - b)[Math.max(0, Math.ceil(fraction * values.length) - 1)];
}

export function paired(blocks, summarize) {
  const geometric = numbers => Math.exp(numbers.reduce((sum, value) => sum + Math.log(value), 0) / numbers.length);
  const scores = blocks.map(block => block.map(summarize));
  if (scores.some(row => row.length !== 4 || row.some(v => !Number.isFinite(v) || v <= 0))) {
    throw new Error('Paired measurements must be positive values in ABBA order.');
  }
  const a = scores.map(([first, , , last]) => Math.sqrt(first * last));
  const b = scores.map(([, second, third]) => Math.sqrt(second * third));
  const ratios = a.map((v, i) => v / b[i]);
  let seed = 191117;
  const pick = () => (seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 2 ** 32;
  const samples = blocks.length < 5 ? [] : Array.from({ length: 10000 }, () =>
    geometric(ratios.map(() => ratios[Math.floor(pick() * ratios.length)])));
  const interval = samples.length ? [percentile(samples, 0.025), percentile(samples, 0.975)] : null;
  return { riffglass: geometric(a), three: geometric(b), ratio: geometric(ratios), ratios, interval };
}
