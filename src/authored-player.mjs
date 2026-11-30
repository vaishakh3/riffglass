// Serialized into the offline web package together with the evaluator.
export function startAuthoredPlayer(id, plans, sounds, core, graphics, createStageRenderer, createGameSaveCodec, createGameSaveSlot, createGameAudio) {
  const get = name => document.getElementById(name);
  let canvas = document.querySelector('canvas');
  const status = get('status');
  const toggle = get('toggle');
  const soundBank = new Map(sounds);
  const evaluator = core.createEvaluator(plans, { readSound: id => soundBank.get(id) });
  const game = { ...evaluator.evaluate(id), id };
  const stage = game.kind === 'stage';
  const cell = 32;
  canvas.width = stage ? 840 : game.width * cell;
  canvas.height = stage ? 472 : game.height * cell;
  canvas.setAttribute('aria-label', `${game.name} ${stage ? '3D game viewport' : 'game board'}`);
  canvas.closest('section').setAttribute('aria-label', stage ? '3D game' : 'Game board');
  if (stage) canvas.style.imageRendering = 'auto';
  let renderer;
  let context;
  let surface;
  let frameImage;

  function useSoftware() {
    if (stage) {
      const replacement = canvas.cloneNode(true);
      canvas.replaceWith(replacement);
      canvas = replacement;
      surface = graphics.raster(canvas.width, canvas.height);
      frameImage = new ImageData(surface.pixels, surface.width, surface.height);
    }
    context = canvas.getContext('2d');
    canvas.dataset.renderer = 'software';
  }

  if (stage) {
    try { renderer = createStageRenderer(canvas, graphics); } catch { /* A software canvas is available below. */ }
    if (renderer) {
      canvas.dataset.renderer = 'webgl2';
      canvas.addEventListener('webglcontextlost', event => {
        event.preventDefault();
        renderer = undefined;
        useSoftware();
        paint(world.snapshot());
      }, { once: true });
    } else useSoftware();
  } else useSoftware();
  if (!renderer && !context) {
    status.textContent = 'Canvas rendering is unavailable in this browser.';
    toggle.disabled = true;
    return;
  }
  get('title').textContent = game.name;
  get('instructions').textContent = game.instructions;
  get('instructions').hidden = !game.instructions;
  document.title = `${game.name} · Riffglass`;
  let world = core.makeAuthoredGame(game, evaluator);
  let pending = new Set();
  const held = new Set();
  const keyMap = {
    ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right',
    KeyW: 'up', KeyS: 'down', KeyA: 'left', KeyD: 'right', Space: 'action',
  };
  let running = false;
  let request;
  let last = 0;
  let elapsed = 0;
  const duration = 1000 / game.tickRate;
  const mute = get('mute');
  let audio;
  if (soundBank.size) {
    mute.hidden = false;
    audio = createGameAudio(soundBank, () => {
      mute.disabled = true;
      mute.textContent = 'Audio unavailable';
    });
    mute.addEventListener('click', () => {
      const muted = mute.getAttribute('aria-pressed') !== 'true';
      mute.setAttribute('aria-pressed', String(muted));
      audio.setMuted(muted);
      if (running && !muted) audio.enable();
    });
  }

  function paint({ tick, tiles, scene, events }) {
    if (renderer) renderer.render(scene);
    else if (stage) {
      graphics.draw(surface, scene);
      context.putImageData(frameImage, 0, 0);
    } else {
      context.fillStyle = '#211932';
      context.fillRect(0, 0, canvas.width, canvas.height);
      for (const { x, y, color } of tiles) {
        context.fillStyle = color;
        context.fillRect(x * cell + 1, y * cell + 1, cell - 2, cell - 2);
      }
    }
    get('ticks').value = `Tick ${tick}`;
    if (events.length) {
      status.textContent = events.map(event => event.id.split('#').at(-1).replace(/([a-z])([A-Z])/g, '$1 $2')).join(' · ');
    }
  }

  function pause() {
    running = false;
    cancelAnimationFrame(request);
    held.clear();
    pending.clear();
    audio?.stop();
    toggle.textContent = 'Resume';
  }

  function frame(now) {
    if (!running) return;
    elapsed += Math.min(now - last, 250);
    last = now;
    try {
      let steps = 0;
      let snapshot;
      const events = [];
      const cues = [];
      while (elapsed >= duration && steps++ < 8) {
        const controls = Object.fromEntries([...held, ...pending].map(key => [key, true]));
        pending = new Set();
        snapshot = world.step(controls);
        events.push(...snapshot.events);
        if (snapshot.cues) cues.push(...snapshot.cues);
        elapsed -= duration;
      }
      if (elapsed >= duration) elapsed %= duration;
      if (snapshot) paint({ ...snapshot, events });
      audio?.play(cues, game.tickRate);
      request = requestAnimationFrame(frame);
    } catch (error) {
      pause();
      status.textContent = error.message;
    }
  }

  toggle.addEventListener('click', () => {
    if (running) {
      pause();
      return;
    }
    running = true;
    audio?.enable();
    elapsed = 0;
    last = performance.now();
    toggle.textContent = 'Pause';
    canvas.focus({ preventScroll: true });
    request = requestAnimationFrame(frame);
  });
  get('reset').addEventListener('click', () => {
    pause();
    world = core.makeAuthoredGame(game, evaluator);
    status.textContent = '';
    toggle.textContent = 'Start';
    paint(world.snapshot());
  });

  if (game.saveVersion !== undefined) {
    const codec = createGameSaveCodec(plans, game, core, evaluator);
    const slot = createGameSaveSlot(() => localStorage, `riffglass.save:${location.pathname}#${id}`, codec);
    const feedback = get('save-status');
    const picker = get('save-file');
    get('saves').hidden = false;

    function restore({ snapshot, fromVersion, recovered = false }) {
      const restored = core.makeAuthoredGame(game, evaluator, snapshot);
      pause();
      world = restored;
      status.textContent = '';
      paint(world.snapshot());
      feedback.textContent = `${recovered ? 'Recovered previous save' : 'Restored progress'} at tick ${snapshot.tick}.`;
      if (fromVersion !== game.saveVersion) {
        feedback.textContent += ` Upgraded save v${fromVersion} to v${game.saveVersion}.`;
      }
    }

    get('save-browser').addEventListener('click', () => {
      try {
        const snapshot = world.snapshot();
        slot.write(snapshot);
        feedback.textContent = `Saved progress at tick ${snapshot.tick}.`;
      } catch (error) { feedback.textContent = error.message; }
    });
    get('load-browser').addEventListener('click', () => {
      try {
        restore(slot.read());
      } catch (error) { feedback.textContent = error.message; }
    });
    get('download-save').addEventListener('click', () => {
      try {
        const snapshot = world.snapshot();
        const url = URL.createObjectURL(new Blob([codec.encode(snapshot)], { type: 'application/json' }));
        const link = document.createElement('a');
        link.href = url;
        link.download = `${game.name}.rgsave`;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        feedback.textContent = `Downloaded save at tick ${snapshot.tick}.`;
      } catch (error) { feedback.textContent = error.message; }
    });
    picker.addEventListener('change', async () => {
      const file = picker.files[0];
      picker.value = '';
      if (!file) return;
      try {
        if (file.size > codec.maxBytes) throw new Error('Save files are limited to 64 KiB.');
        restore(codec.read(await file.text()));
      } catch (error) { feedback.textContent = error.message; }
    });
  }

  window.addEventListener('keydown', event => {
    if (!running) return;
    if (event.code === 'Escape') {
      pause();
      toggle.focus();
      return;
    }
    const input = keyMap[event.code];
    const overControl = event.target instanceof HTMLElement && event.target.closest('button, summary, input');
    if (!input || (overControl && event.code === 'Space') || event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    if (!event.repeat) pending.add(input);
    held.add(input);
  });
  window.addEventListener('keyup', event => held.delete(keyMap[event.code]));
  window.addEventListener('blur', () => { if (running) pause(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden && running) pause(); });
  for (const button of document.querySelectorAll('[data-input]')) {
    button.addEventListener('click', () => { if (running) pending.add(button.dataset.input); });
  }
  paint(world.snapshot());
}
