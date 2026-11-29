export function startPlayer(game, plans, core, graphics, createWebGLBatch, createViewEngine) {
  const get = id => document.getElementById(id);
  const canvas = document.querySelector('canvas');
  const start = get('start');
  const download = get('download');
  const mute = get('mute');
  const feedback = get('feedback');
  let drawFrame;
  let gpuCanvas;

  function useSoftware() {
    if (gpuCanvas?.isConnected) gpuCanvas.replaceWith(canvas);
    const context = canvas.getContext('2d', { alpha: false });
    if (!context) return;
    canvas.dataset.renderer = 'software';
    const surface = graphics.raster(canvas.width, canvas.height);
    const image = new ImageData(surface.pixels, canvas.width, canvas.height);
    drawFrame = (state, eventAge) => {
      graphics.draw(surface, { kind: 'race', game, state, eventAge });
      context.putImageData(image, 0, 0);
    };
  }

  try {
    const engine = createViewEngine(graphics, game);
    gpuCanvas = canvas.cloneNode();
    const renderer = createWebGLBatch(gpuCanvas, engine, engine.geometry(game), { texture: engine.texture });
    if (renderer) {
      canvas.replaceWith(gpuCanvas);
      gpuCanvas.dataset.renderer = 'webgl2';
      gpuCanvas.dataset.view = game.view;
      drawFrame = (state, eventAge) => renderer.render(state, undefined, eventAge);
      gpuCanvas.addEventListener('webglcontextlost', () => {
        drawFrame = undefined;
        useSoftware();
        feedback.textContent = 'Graphics device lost. Using the software preview.';
        paint();
      }, { once: true });
    }
  } catch {
    feedback.textContent = 'WebGL preview unavailable. Using the software preview.';
  }
  if (!drawFrame) useSoftware();
  if (!drawFrame) {
    feedback.textContent = 'The browser could not start a rendering context.';
    start.disabled = true;
    return;
  }

  const evaluator = core.createEvaluator(plans);
  const storageKey = `riffglass.best.v1:${game.id}:${game.version}`;
  const arrows = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'KeyW', 'KeyA', 'KeyS', 'KeyD', 'ShiftLeft', 'ShiftRight'];
  const keys = new Set();
  let race = core.makeRace(game, evaluator);
  let phase = 'ready';
  let best = null;
  let audio;
  let sound = false;
  let lastTime = 0;
  let elapsed = 0;
  let lastGate = -Infinity;
  let lastSteer = 0;
  let lastThrottle = 0;
  let request;
  get('view-name').textContent = game.view === 'top' ? 'Top-down view' : 'Chase view';

  try {
    const saved = localStorage.getItem(storageKey);
    const parsed = JSON.parse(saved);
    if (Number.isSafeInteger(parsed?.ticks) && parsed.ticks > 0 && parsed.ticks <= 72_000) best = parsed.ticks;
  } catch {
    feedback.textContent = 'Local storage is unavailable. Best times last for this session.';
  }

  function beep() {
    if (!sound || audio?.state !== 'running') return;
    const tone = audio.createOscillator();
    const gain = audio.createGain();
    const time = audio.currentTime;
    tone.frequency.setValueAtTime(540, time);
    tone.frequency.setValueAtTime(810, time + 0.075);
    gain.gain.setValueAtTime(0.09, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.22);
    tone.connect(gain).connect(audio.destination);
    tone.start(time);
    tone.stop(time + 0.23);
  }

  const seconds = tick => `${(tick / game.tickRate).toFixed(2)} s`;
  function paint() {
    const state = race.snapshot();
    drawFrame?.({ ...state, steer: lastSteer, throttle: lastThrottle }, (state.tick - lastGate) / game.tickRate);
    get('gate').value = `${state.next - 1} / ${game.course.gates.length}`;
    get('timer').value = seconds(state.finishTick ?? state.tick);
    get('best').value = best ? seconds(best) : '—';
    get('recording').value = phase === 'running' ? 'REC' : state.tick > 0 ? 'Saved in memory' : 'Ready';
    download.disabled = state.tick === 0 || phase === 'running';
  }

  function phaseIs(next) {
    phase = next;
    keys.clear();
    cancelAnimationFrame(request);
    const playing = next === 'running';
    get('overlay').hidden = playing;
    get('overlay-title').textContent = next === 'paused' ? 'Run paused' :
      next === 'finished' ? 'Race complete' : 'Start your run';
    get('overlay-copy').textContent = next === 'finished' ? `Finish time ${seconds(race.snapshot().finishTick)}.` :
      next === 'paused' ? 'Resume driving or download the take so far.' : 'Clear every checkpoint to finish the race.';
    start.textContent = playing ? 'Pause' : next === 'paused' ? 'Resume' : next === 'finished' ? 'Race again' : 'Start run';
    if (playing) {
      elapsed = 0;
      lastTime = performance.now();
      request = requestAnimationFrame(frame);
    }
    paint();
  }

  function readInput() {
    const pad = navigator.getGamepads ? Array.from(navigator.getGamepads()).find(Boolean) : undefined;
    const axis = value => Math.abs(value ?? 0) < 0.18 ? 0 : Math.round(value * 1000);
    const digital = (positive, positiveAlt, negative, negativeAlt) =>
      (Number(keys.has(positive) || keys.has(positiveAlt)) - Number(keys.has(negative) || keys.has(negativeAlt))) * 1000;
    return [
      digital('ArrowUp', 'KeyW', 'ArrowDown', 'KeyS') || -axis(pad?.axes[1]),
      digital('ArrowRight', 'KeyD', 'ArrowLeft', 'KeyA') || axis(pad?.axes[0]),
      Number(keys.has('ShiftLeft') || keys.has('ShiftRight') || Boolean(pad?.buttons[7]?.pressed)),
    ];
  }

  function frame(now) {
    if (phase !== 'running') return;
    const interval = 1000 / game.tickRate;
    elapsed += Math.min(250, now - lastTime);
    lastTime = now;
    const input = readInput();
    for (let step = 0; elapsed >= interval && step < 12; step++, elapsed -= interval) {
      const previous = race.snapshot().next;
      const state = race.step(input);
      lastSteer = input[1];
      lastThrottle = input[0];
      if (state.next !== previous) {
        lastGate = state.tick;
        beep();
      }
      if (state.finishTick !== null) {
        if (!best || state.finishTick < best) {
          best = state.finishTick;
          try {
            localStorage.setItem(storageKey, JSON.stringify({ ticks: best }));
          } catch {
            feedback.textContent = 'New best time saved for this session.';
          }
        }
        phaseIs('finished');
        return;
      }
      if (state.tick >= 72_000) {
        phaseIs('paused');
        start.disabled = true;
        feedback.textContent = 'The recording reached its time limit. Download the take or reset.';
        return;
      }
    }
    if (elapsed >= interval) elapsed %= interval;
    paint();
    request = requestAnimationFrame(frame);
  }

  function reset() {
    race = core.makeRace(game, evaluator);
    lastGate = -Infinity;
    lastSteer = 0;
    lastThrottle = 0;
    start.disabled = false;
    phaseIs('ready');
  }

  start.addEventListener('click', () => {
    if (phase === 'finished') reset();
    phaseIs(phase === 'running' ? 'paused' : 'running');
  });
  get('reset').addEventListener('click', reset);
  mute.addEventListener('click', async () => {
    sound = !sound;
    if (sound) {
      try {
        audio ??= new AudioContext();
        await audio.resume();
      } catch {
        sound = false;
        feedback.textContent = 'This browser could not start audio.';
      }
    }
    mute.setAttribute('aria-pressed', String(sound));
    mute.textContent = sound ? 'Sound on' : 'Sound off';
  });
  mute.textContent = 'Sound off';

  download.addEventListener('click', () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(race.take(), null, 2) + '\n'], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'final.take';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    feedback.textContent = 'Take downloaded. Place final.take in your project’s takes folder to edit it.';
  });

  window.addEventListener('keydown', event => {
    if (event.code === 'Escape' && phase === 'running') {
      phaseIs('paused');
      start.focus();
    } else if (phase === 'running' && arrows.includes(event.code) && !event.metaKey && !event.ctrlKey && !event.altKey) {
      event.preventDefault();
      keys.add(event.code);
    }
  });
  window.addEventListener('keyup', event => keys.delete(event.code));
  window.addEventListener('blur', () => {
    if (phase === 'running') phaseIs('paused');
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && phase === 'running') phaseIs('paused');
  });
  document.querySelectorAll('[data-drive]').forEach(button => {
    const code = button.dataset.drive;
    button.addEventListener('pointerdown', event => {
      button.setPointerCapture(event.pointerId);
      if (phase === 'running') keys.add(code);
    });
    for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) button.addEventListener(name, () => keys.delete(code));
  });

  phaseIs('ready');
}
