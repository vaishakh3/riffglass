// Kept self-contained so the local HTML and the Node verifier use the same
// timing, interpolation and source generator without a browser dependency.
export function wordModel(seed) {
  const { words, line, keys, source, id, duration } = seed;
  const marker = '// riffglass.words/1 ';
  const newline = source.includes('\r\n') ? '\r\n' : '\n';
  const fail = () => { throw Error('Open an unchanged .rg download from this same line and take.'); };
  const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
  const number = n => n.toFixed(8).replace(/\.?0+$/, '') || '0';
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

  function initial() {
    let first = 0;
    const cuts = words.slice(0, -1).map(({ text, end }, i) => {
      if (!/[.?!]$/.test(text) && words[i + 1].start - end < 250 &&
          !(/,$/.test(text) && i > first) && i - first < 4) return false;
      first = i + 1;
      return true;
    });
    return { id, accents: words.map(() => [0, 0]), captions: false, cuts };
  }

  function valid(plan) {
    if (!plan || plan.id !== id || !Array.isArray(plan.accents) || plan.accents.length !== words.length ||
        !plan.accents.every(pair => Array.isArray(pair) && pair.length === 2 &&
          pair.every(Number.isInteger) && Math.abs(pair[0]) <= 50 && Math.abs(pair[1]) <= 120 &&
          pair[0] % 5 === 0 && pair[1] % 10 === 0 && (pair[0] || !pair[1])) ||
        typeof plan.captions !== 'boolean' || !Array.isArray(plan.cuts) ||
        plan.cuts.length !== words.length - 1 || !plan.cuts.every(cut => typeof cut === 'boolean') ||
        !same(Object.keys(plan), ['id', 'accents', 'captions', 'cuts'])) fail();
  }

  function sample(track, time) {
    const i = track.findIndex(([t]) => t >= time);
    if (i < 0) return track.at(-1)[1];
    if (!i || track[i][0] === time) return track[i][1];
    const [a, x] = track[i - 1], [b, y] = track[i];
    return x + (y - x) * (time - a) / (b - a);
  }

  function envelope(i, offset) {
    const { start, end } = words[i], length = end - start;
    const peak = clamp(Math.round(start + .42 * length) + offset, 40, duration - 40);
    const left = Math.max(0, peak - clamp(Math.round(length / 2), 95, 180));
    const right = Math.min(duration, peak + clamp(Math.round(length * .67), 115, 230));
    return { left, peak, right };
  }

  // Add seven knots per accent at most. Preserve existing knots and exactly
  // zero influence outside each interval. A gain of 50 moves halfway to
  // full lift, -50 halfway to rest. Sum overlapping influences before applying.
  function eyebrows(accents) {
    const times = new Set(keys.map(([t]) => t));
    const events = [];
    accents.forEach(([amount, offset], i) => {
      if (!amount) return;
      const { left, peak, right } = envelope(i, offset);
      for (let n = 0; n <= 3; n++) {
        times.add(Math.round(left + (peak - left) * n / 3));
        times.add(Math.round(peak + (right - peak) * n / 3));
      }
      events.push({ left, peak, right, amount });
    });
    if (!events.length) return keys;
    if (times.size > 256) throw Error('This curve exceeds 256 keys. Remove an accent to continue.');
    return [...times].sort((a, b) => a - b).map(t => {
      const base = sample(keys, t);
      let gain = 0;
      for (const { left, peak, right, amount } of events) {
        if (t <= left || t >= right) continue;
        const x = t < peak ? (t - left) / (peak - left) : (right - t) / (right - peak);
        gain += amount * x * x * (3 - 2 * x) / 100;
      }
      const value = base + clamp(gain, -1, 1) * (gain < 0 ? base : 1 - base);
      return [t, Number(number(value))];
    });
  }

  function groups(cuts) {
    const cues = [];
    let first = 0;
    for (let last = 0; last < words.length; last++) {
      if (!cuts[last] && last + 1 < words.length) continue;
      cues.push({ first, last, start: words[first].start, end: words[last].end,
        text: line.slice(words[first].from, words[last].to) });
      first = last + 1;
    }
    return cues;
  }

  function edit(plan) {
    valid(plan);
    const track = eyebrows(plan.accents), cues = groups(plan.cuts);
    const changes = [];
    if (track !== keys) {
      const rows = track.map(([time, value]) => '    shapeKey(' + time + 'ms, ' + number(value) + ')');
      changes.push([...seed.brow, '[' + newline + rows.join(',' + newline) + newline + ']']);
    }
    if (plan.captions) {
      const rows = cues.map(({ start, end, text }) =>
        '        subtitleCue(' + start + 'ms, ' + end + 'ms, ' + JSON.stringify(text) + ')');
      const attachment = newline + '    .withSubtitles(subtitles([' + newline + rows.join(',' + newline) + newline + '    ]))';
      changes.push([seed.attach, seed.attach, attachment]);
    }
    let result = source;
    for (const [start, end, text] of changes.sort((a, b) => b[0] - a[0])) {
      result = result.slice(0, start) + text + result.slice(end);
    }
    if (!same(plan, initial())) result += newline + marker + JSON.stringify(plan) + newline;
    return { source: result, track, cues };
  }

  // Import data, never program text. Recompute the entire module and insist
  // that it matches, including every untouched byte of the original program.
  function reopen(text) {
    if (text === source) return initial();
    const at = text.lastIndexOf(newline + marker);
    if (at < 0 || text.length - at > 4096) fail();
    let plan;
    try { plan = JSON.parse(text.slice(at + marker.length + newline.length)); } catch { fail(); }
    if (edit(plan).source !== text) fail();
    return plan;
  }

  return { initial, sample, edit, envelope, reopen };
}
