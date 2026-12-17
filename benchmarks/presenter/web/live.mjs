import { createGraphics } from './runtime/graphics.mjs';
import { panelTools } from './runtime/panels.mjs';
import { createStageRenderer } from './runtime/stage-gl.mjs';
import { deserialize, openTake } from './stream.mjs';

async function standalone() {
  const response = await fetch('./take.bin');
  if (!response.ok) throw Error('Missing performance data.');
  const raw = response.body.pipeThrough(new DecompressionStream('gzip'));
  return deserialize(await new Response(raw).arrayBuffer());
}

export async function openLive(canvas, config) {
  const take = config.shared === undefined ? await standalone()
    : await (await import('./pair/shared.mjs')).loadShared(config);
  if (take.fps !== config.fps || take.frames.length !== config.count || take.line !== config.line) {
    throw Error('The live performance differs from the site configuration.');
  }
  const graphics = createGraphics(undefined, undefined, undefined, undefined, undefined, panelTools);
  const portrait = openTake(graphics, take);
  const stage = createStageRenderer(canvas, graphics);
  if (!stage) throw Error('WebGL2 is unavailable.');

  let context, gain, audio, source, startTime, serial = 0;
  const { sampleRate, voice } = take;
  function setupAudio() {
    context = new AudioContext({ latencyHint: 'interactive' });
    gain = context.createGain();
    gain.connect(context.destination);
    audio = context.createBuffer(2, voice.length / 2, sampleRate);
    for (let c = 0; c < 2; c++) {
      const samples = audio.getChannelData(c);
      for (let i = 0; i < samples.length; i++) samples[i] = voice[2 * i + c] / 32768;
    }
  }
  return {
    paint(index, amount) { stage.render(portrait(index, amount)); },
    async play(cursor, muted) {
      const token = ++serial;
      if (!context) setupAudio();
      gain.gain.value = muted ? 0 : 1;
      await context.resume();
      if (token !== serial) return;
      source = context.createBufferSource();
      source.buffer = audio;
      source.connect(gain);
      const when = context.currentTime + .01;
      startTime = when - cursor;
      source.start(when, cursor);
    },
    mute(muted) {
      if (gain) gain.gain.setTargetAtTime(muted ? 0 : 1, context.currentTime, .008);
    },
    pause() {
      serial++;
      source?.stop();
      source?.disconnect();
      source = undefined;
    },
    // Use the audible output clock. After a stall jump to the next audible
    // pose directly instead of enqueueing a catch-up sequence.
    time(cursor) {
      if (!source) return cursor;
      const stamp = context.getOutputTimestamp?.();
      const audible = stamp?.performanceTime > 0
        ? Math.min(context.currentTime, stamp.contextTime + (performance.now() - stamp.performanceTime) / 1000)
        : context.currentTime - (context.outputLatency || 0);
      return Math.max(cursor, audible - startTime);
    },
  };
}
