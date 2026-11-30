function pcmBuffer(context, wav, count, rate) {
  const data = new DataView(wav);
  if (data.byteLength !== 44 + count * 4 || data.getUint32(0) !== 0x52494646 ||
      data.getUint16(22, true) !== 2 || data.getUint32(24, true) !== rate || data.getUint16(34, true) !== 16) {
    throw new Error('Studio received an invalid preview audio block.');
  }
  const buffer = context.createBuffer(2, count, rate);
  for (let channel = 0; channel < 2; channel++) {
    const output = buffer.getChannelData(channel);
    for (let index = 0; index < count; index++) output[index] = data.getInt16(44 + index * 4 + channel * 2, true) / 32768;
  }
  return buffer;
}

// Converts a seek frame to the same half-open PCM grid used by exports.
export function samplesAtFrame(frame, fps, rate) {
  const [numerator, denominator = '1'] = String(fps).split('/');
  return Number(BigInt(frame) * BigInt(denominator) * BigInt(rate) / BigInt(numerator));
}

export function frameAtSample(sample, fps, rate) {
  const [numerator, denominator = '1'] = String(fps).split('/');
  return Number(((BigInt(sample) + 1n) * BigInt(numerator) - 1n) / (BigInt(rate) * BigInt(denominator)));
}

export function previewAudio(context, { first, total, rate, read, onError }) {
  const controller = new AbortController();
  const { signal } = controller;
  const output = context.createGain();
  output.connect(context.destination);
  const sources = new Set();
  const sections = [];
  let timer;
  let cursor = first;

  const scheduledEnd = () => {
    const section = sections.at(-1);
    return section ? section.when + (section.end - section.first) / rate : 0;
  };

  async function append() {
    const start = cursor;
    const end = Math.min(total, start + rate * 2);
    if (end <= start) return;
    const block = await read({ start, count: end - start }, signal);
    if (signal.aborted) return;
    if (block.start !== start || block.end !== end) throw new Error('Studio received the wrong preview audio range.');
    const buffer = pcmBuffer(context, block.wav, end - start, rate);
    const node = context.createBufferSource();
    node.buffer = buffer;
    node.connect(output);
    node.onended = () => { sources.delete(node); node.disconnect(); };
    let when = scheduledEnd();
    if (!sections.length || when <= context.currentTime) {
      // Keep the previous mapping until its samples reach the device.
      when = context.currentTime + 0.035;
      sections.push({ first: start, end, when });
    } else sections.at(-1).end = end;
    node.start(when);
    sources.add(node);
    cursor = end;
  }

  async function fill() {
    try {
      while (!signal.aborted && cursor < total) {
        const buffered = scheduledEnd() - context.currentTime;
        if (buffered > 2.5) {
          timer = setTimeout(fill, (buffered - 2.5) * 1000);
          return;
        }
        await append();
      }
    } catch (problem) {
      if (!signal.aborted) onError(problem);
    }
  }

  return {
    async start() {
      if (context.state !== 'running') await context.resume();
      if (signal.aborted) return false;
      await append();
      if (signal.aborted) return false;
      void fill();
      return true;
    },
    sample() {
      const timestamp = context.getOutputTimestamp?.();
      const time = context.state === 'running' && timestamp?.performanceTime > 0 ?
        Math.min(context.currentTime, timestamp.contextTime + (performance.now() - timestamp.performanceTime) / 1000) :
        context.currentTime;
      while (sections.length > 1 && sections[1].when <= time) sections.shift();
      const section = sections[0];
      if (!section) return first;
      const last = section.end < total ? section.end - 1 : section.end;
      return Math.min(last, section.first + Math.max(0, Math.floor((time - section.when) * rate)));
    },
    buffering() { return cursor < total && context.currentTime >= scheduledEnd(); },
    mute(value) { output.gain.value = value ? 0 : 1; },
    stop() {
      controller.abort();
      clearTimeout(timer);
      for (const node of sources) node.stop();
      sources.clear();
      output.disconnect();
    },
  };
}
