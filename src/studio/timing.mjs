function terms(value) {
  const [n, d = '1'] = String(value).split('/');
  return [BigInt(n), BigInt(d)];
}

export function frameTimecode(frame, fps) {
  const [n, d] = terms(fps);
  return formatTimecode(`${BigInt(frame) * d}/${n}`);
}

export function formatTimecode(time) {
  const [n, d] = terms(time);
  const milliseconds = Number((2_000n * n + d) / (2n * d));
  const minutes = Math.floor(milliseconds / 60_000);
  const rest = milliseconds % 60_000;
  return `${String(minutes).padStart(2, '0')}:${(rest / 1000).toFixed(3).padStart(6, '0')}`;
}

export function firstFrameAt(time, fps) {
  const [n, d] = terms(time);
  const [rate, scale] = terms(fps);
  const denominator = d * scale;
  return Number((n * rate + denominator - 1n) / denominator);
}

// Converts a seek frame to the same half-open PCM grid used by exports.
export function samplesAtFrame(frame, fps, rate) {
  const [n, d] = terms(fps);
  return Number(BigInt(frame) * d * BigInt(rate) / n);
}

export function frameAtSample(sample, fps, rate) {
  const [n, d] = terms(fps);
  return Number(((BigInt(sample) + 1n) * n - 1n) / (BigInt(rate) * d));
}
