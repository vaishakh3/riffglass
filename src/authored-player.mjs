// Meshes and textures are immutable. Never read their bytes (or bake a tilted mesh)
// when deciding whether an idle turn needs another frame. A new instance array can
// still describe the exact same view.
export function createGamePictureKey() {
  const assets = new WeakMap();
  let count = 0;
  function asset(value) {
    const slot = assets.get(value);
    if (slot !== undefined) return slot;
    assets.set(value, ++count);
    return count;
  }
  const mesh = object => asset(object.morph?.rest ?? object.actor?.rest ?? object.waved ??
    object.instance?.mesh ?? object.mesh);
  const spin = object => object.instance?.spin ?? object.turns?.tilt;
  const clip = actor => actor?.full ? asset(actor.clip) : actor?.clip.name;
  const lighting = light => light?.image
    ? { ...light, image: { ...light.image, texture: asset(light.image.texture) } } : light;
  function key(scene) {
    if (Array.isArray(scene)) return JSON.stringify(scene);
    const { view, background, light, objects } = scene;
    return JSON.stringify([view, background, lighting(light), scene.fieldTime, objects.map(object => [
      mesh(object), spin(object), object.wave, clip(object.actor), object.actor?.seconds,
      object.actor?.blend && [asset(object.actor.blend.clip), object.actor.blend.seconds, object.actor.blend.amount],
      object.position, object.yaw, object.scale, object.drift, object.morph?.amounts, light?.spheres && object.id,
    ])]);
  }

  // Remember only the last frame's scalar values. Reusing an object,
  // position or channel array does not imply its contents stayed the same.
  const values = [];
  let header, used, equal;
  function field(value) {
    if (values[used] !== value) {
      equal = false;
      values[used] = value;
    }
    used++;
  }
  function vector(v) {
    field(v?.length);
    if (v) for (let i = 0; i < v.length; i++) field(v[i]);
  }
  key.same = (scene, width, height) => {
    const grid = Array.isArray(scene);
    const next = grid ? JSON.stringify([width, height, scene]) : JSON.stringify([
      width, height, scene.view, scene.background, lighting(scene.light), scene.fieldTime, scene.objects.length,
    ]);
    equal = next === header;
    header = undefined;
    used = 0;
    if (!grid) for (const object of scene.objects) {
      field(mesh(object));
      vector(object.position);
      field(object.yaw);
      field(object.scale);
      field(object.wave);
      field(object.drift);
      if (scene.light?.spheres) field(object.id);
      vector(spin(object));
      const { actor, morph } = object;
      field(clip(actor));
      if (actor) {
        field(actor.seconds);
        field(actor.blend && asset(actor.blend.clip));
        if (actor.blend) {
          field(actor.blend.seconds);
          field(actor.blend.amount);
        }
      }
      const weights = morph?.amounts;
      field(weights?.length);
      if (weights) for (const pair of weights) {
        field(pair[0]);
        field(pair[1]);
      }
      // Reflecting actors have no separate instance. Their lazy mesh
      // can contain a time-dependent tumble even while the clip holds.
      if (actor || morph) {
        if (!object.instance && object.turns?.tumble) {
          key.reset();
          return false;
        }
        vector(object.instance ? undefined : object.turns?.lean);
      }
    }
    header = next;
    if (used !== values.length) equal = false;
    values.length = used;
    return equal;
  };
  key.reset = () => { header = undefined; values.length = 0; };
  return key;
}

// Serialized into the offline web package together with the evaluator.
export function startAuthoredPlayer(id, version, plans, sounds, core, graphics, createStageRenderer,
  createGameSaveCodec, createGameSaveSlot, createGameAudio, input, mountGameControls, recordingLimit, textures, meshes, createPictureKey, mountTitle, watch, locales = [], openGPU) {
  const get = name => document.getElementById(name);
  let canvas = document.querySelector('canvas');
  const status = get('status');
  const toggle = get('toggle');
  const soundBank = new Map(sounds);
  const textureBank = new Map(textures);
  const meshBank = new Map(meshes);
  const evaluator = core.createEvaluator(plans, { readSound: id => soundBank.get(id), readTexture: path => textureBank.get(path), readSky: path => textureBank.get(path), bakeTexture: key => textureBank.get(key), readMesh: path => meshBank.get(path), readFont: path => ({ key: path.split('/').at(-1).split('.')[0] }) });
  const game = { ...evaluator.evaluate(id), id };
  const stage = game.kind === 'stage';
  const cell = 32;
  canvas.width = stage ? 840 : game.width * cell;
  canvas.height = stage ? 472 : game.height * cell;
  canvas.setAttribute('aria-label', `${game.name} ${stage ? '3D game viewport' : 'game board'}`);
  canvas.closest('section').setAttribute('aria-label', stage ? '3D game' : 'Game board');
  if (stage) canvas.style.imageRendering = 'auto';
  let renderer;
  let gpu;
  let fallback = canvas;
  let context;
  let surface;
  let frameImage;

  function swap(next) {
    if (canvas === next) return;
    const focused = canvas === document.activeElement;
    if (next.width !== canvas.width) next.width = canvas.width;
    if (next.height !== canvas.height) next.height = canvas.height;
    next.setAttribute('aria-label', canvas.getAttribute('aria-label'));
    canvas.replaceWith(next);
    canvas = next;
    if (focused) canvas.focus({ preventScroll: true });
  }

  function useSoftware() {
    renderer = undefined;
    const previous = fallback;
    if (stage) fallback = previous.cloneNode(true);
    context = fallback.getContext('2d');
    fallback.dataset.renderer = 'software';
    if (canvas === previous) swap(fallback);
  }

  if (stage) {
    try { renderer = createStageRenderer(canvas, graphics, { exclusiveContext: true }); } catch { /* A software canvas is available below. */ }
    if (renderer) {
      canvas.dataset.renderer = 'webgl2';
      canvas.addEventListener('webglcontextlost', event => {
        event.preventDefault();
        useSoftware();
        repaint();
      }, { once: true });
    } else useSoftware();
  } else useSoftware();
  if (!renderer && !context) {
    document.documentElement.classList.remove('opening');
    (get('game-error') ?? status).textContent = 'Canvas rendering is unavailable in this browser.';
    toggle.disabled = true;
    return;
  }
  get('title').textContent = game.name;
  get('instructions').hidden = !game.instructions;
  // The chosen language words messages and the player's own controls; anything untranslated keeps its source wording.
  const languageKey = `riffglass.language.v1:${location.pathname}#${id}`;
  const sourceLocale = document.documentElement.lang || 'en';
  let chosen;
  try { chosen = localStorage.getItem(languageKey); } catch { /* Storage is optional for play. */ }
  const preferred = () => {
    for (const wanted of navigator.languages ?? []) {
      if (wanted === sourceLocale || wanted.split('-')[0] === sourceLocale.split('-')[0]) return;
      const found = locales.find(({ locale }) => locale === wanted) ?? locales.find(({ locale }) => locale.split('-')[0] === wanted.split('-')[0]);
      if (found) return found;
    }
  };
  let language = locales.find(({ locale }) => locale === chosen) ?? (chosen === sourceLocale ? undefined : preferred());
  const say = shown => language ? evaluator.wording(shown, language.messages, language.locale) : evaluator.wording(shown);
  const ui = (key, fallback) => language?.ui[key] ?? fallback;
  let shownHud;
  let menuState = '';
  function applyLanguage() {
    document.documentElement.lang = language?.locale ?? sourceLocale;
    document.documentElement.dir = /^(ar|he|fa|ur)\b/.test(language?.locale ?? sourceLocale) ? 'rtl' : 'ltr';
    get('instructions').textContent = game.instructionsMessage ? say(game.instructionsMessage) : game.instructions;
    for (const [name, key, fallback] of [
      ['menu-restart', 'restart', 'Restart'], ['menu-settings', 'settings', 'Settings'], ['settings-title', 'settings', 'Settings'],
      ['settings-fullscreen', 'fullScreen', 'Full screen'], ['settings-controls', 'controls', 'Controls'], ['settings-close', 'done', 'Done'],
      ['language-label', 'language', 'Language'],
    ]) get(name).textContent = ui(key, fallback);
    for (const [name, key, fallback] of [['master', 'volume', 'Volume'], ['effects', 'effects', 'Effects'], ['music', 'music', 'Music'], ['voice', 'voice', 'Voice']]) {
      document.querySelector(`label[for="volume-${name}"]`).textContent = ui(key, fallback);
    }
    if (shownHud) paintHud(shownHud);
    if (!get('menu').hidden) showMenu(menuState);
  }
  document.title = `${game.name} · Riffglass`;
  let world = core.makeAuthoredGame(game, evaluator);
  let commands = [];
  let running = false;
  let request;
  let last = 0;
  let elapsed = 0;
  const duration = 1000 / game.tickRate;
  const mute = get('mute');
  const recording = get('download-inputs');
  const recordingStatus = get('recording-status');
  const initialRecordingStatus = recordingStatus.textContent;
  const controls = mountGameControls(input, { id, toggle, pause, watch, taps: game.presentation?.taps, resume: get('menu-play') });
  get('recordings').hidden = false;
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

  const screen = mountTitle?.({ get, game, version, input, ui, say, audio, tap: controls.tap, onSize: () => repaint() });
  function resize(cover) {
    if (!screen || !stage) return;
    const width = screen.size(cover);
    if (width === canvas.width) return;
    canvas.width = width;
    canvas.height = width * 9 / 16;
  }
  function repaint() {
    const snapshot = world.snapshot();
    const cover = !running && !snapshot.tick && !snapshot.result && game.presentation?.cover;
    resize(Boolean(cover));
    paint(cover ? { ...snapshot, scene: core.sampleScene(cover, core.decimal(0)), hud: undefined } : snapshot);
  }

  // The HUD is drawn on its own canvas above the view, at the view's pixel size.
  let hudCanvas;
  function paintHud(hud) {
    shownHud = hud;
    if (!hud && !hudCanvas) return;
    if (!hudCanvas) {
      hudCanvas = document.createElement('canvas');
      hudCanvas.id = 'hud';
      hudCanvas.setAttribute('aria-hidden', 'true');
      canvas.after(hudCanvas);
    }
    // Keep type sharp when a player turns down the resolution of the 3D view.
    const hudWidth = screen && stage ? Math.max(1440, canvas.width) : canvas.width;
    const hudHeight = screen && stage ? hudWidth * 9 / 16 : canvas.height;
    if (hudCanvas.width !== hudWidth || hudCanvas.height !== hudHeight) [hudCanvas.width, hudCanvas.height] = [hudWidth, hudHeight];
    const pen = hudCanvas.getContext('2d');
    const [width, height] = [hudCanvas.width, hudCanvas.height];
    const scale = height / 360;
    pen.clearRect(0, 0, width, height);
    const spoken = [];
    for (const item of hud ?? []) {
      if (item.kind === 'bar') {
        pen.fillStyle = item.back;
        pen.fillRect(item.x * width, item.y * height, item.width * width, item.height * height);
        pen.fillStyle = item.color;
        pen.fillRect(item.x * width, item.y * height, item.width * width * item.fill, item.height * height);
      } else {
        pen.font = screen ? `800 ${item.size * scale}px Arial, sans-serif` : `600 ${item.size * scale}px system-ui, sans-serif`;
        pen.textAlign = item.align;
        pen.textBaseline = 'top';
        pen.lineJoin = 'round';
        pen.lineWidth = Math.max(2, item.size * scale / (screen ? 9 : 6));
        pen.strokeStyle = '#000000b0';
        const words = item.message && language ? say(item.message) : item.text;
        pen.direction = document.documentElement.dir;
        if (screen) {
          pen.shadowColor = '#031520b8';
          pen.shadowBlur = 4 * scale;
          pen.shadowOffsetY = scale;
        }
        pen.strokeText(words, item.x * width, item.y * height);
        if (screen) pen.shadowBlur = pen.shadowOffsetY = 0;
        pen.fillStyle = item.color;
        pen.fillText(words, item.x * width, item.y * height);
        spoken.push(words);
      }
    }
    hudCanvas.dataset.text = spoken.join(' · ');
    screen?.readout(spoken);
    canvas.setAttribute('aria-label', spoken.length ? `Game viewport. ${spoken.join('. ')}` : 'Game viewport');
  }

  // The title and the game can use different effects. Keep the original
  // canvas alive so a change of renderer never changes the running world.
  function unavailable(error) {
    gpu?.dispose();
    gpu = undefined;
    fallback.dataset.rendererFallback = error?.message ?? 'WebGPU unavailable';
  }
  async function tryGPU() {
    try {
      gpu = await openGPU(canvas.cloneNode(true), graphics, error => {
        unavailable(error);
        repaint();
      });
      if (!gpu || gpu.failure) unavailable(gpu?.failure);
      else gpu.canvas.dataset.renderer = 'webgpu';
    } catch (error) { unavailable(error); }
    repaint();
  }
  function paintStage(scene) {
    if (gpu) {
      const reason = gpu.unsupported(scene);
      if (!reason) {
        try {
          swap(gpu.canvas);
          gpu.render(scene);
          return;
        } catch (error) { unavailable(error); }
      } else fallback.dataset.rendererFallback = reason;
    }
    swap(fallback);
    if (renderer) renderer.render(scene);
    else {
      if (surface?.width !== canvas.width || surface?.height !== canvas.height) {
        surface = graphics.raster(canvas.width, canvas.height);
        frameImage = new ImageData(surface.pixels, surface.width, surface.height);
      }
      graphics.draw(surface, scene);
      context.putImageData(frameImage, 0, 0);
    }
  }

  const pictureKey = createPictureKey();
  let drawnHud;
  function paint({ tick, tiles, scene, events, hud }, unchangedMaySkip = false) {
    const hudNow = unchangedMaySkip ? `${canvas.width}x${canvas.height}:${JSON.stringify(hud ?? null)}` : undefined;
    if (hudNow === undefined || hudNow !== drawnHud) paintHud(hud);
    drawnHud = hudNow;
    const same = unchangedMaySkip && pictureKey.same(scene ?? tiles, canvas.width, canvas.height);
    if (!unchangedMaySkip) pictureKey.reset();
    if (same) {
      // Nothing in view changed.
    } else if (stage) paintStage(scene);
    else {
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
    controls.setRunning(false);
    recording.disabled = !commands?.length;
    audio?.stop();
    toggle.textContent = 'Resume';
    showMenu(world.snapshot().tick ? 'Paused' : '');
  }

  // The menu covers the view whenever play is stopped, so a player never needs the page around it.
  const menu = get('menu');
  const menuPlay = get('menu-play');
  get('menu-title').textContent = game.name;
  function showMenu(state) {
    const started = world.snapshot().tick > 0;
    menu.hidden = false;
    menuState = state;
    get('menu-state').textContent = state === 'Paused' ? ui('paused', state) : state;
    menuPlay.textContent = started ? ui('continue', 'Continue') : ui('play', 'Play');
    get('menu-restart').hidden = !started;
    screen?.show(started, world.snapshot().result, get('menu-state').textContent);
  }
  menuPlay.addEventListener('click', () => toggle.click());
  get('menu-restart').addEventListener('click', () => {
    reset(false);
    toggle.click();
  });

  const settings = get('settings-dialog');
  const settingsKey = `riffglass.settings.v1:${location.pathname}#${id}`;
  const channels = ['master', 'effects', 'music', 'voice'];
  let levels = {};
  try { levels = JSON.parse(localStorage.getItem(settingsKey)) ?? {}; } catch { /* Storage is optional for play. */ }
  const level = name => Number.isInteger(levels?.[name]) && levels[name] >= 0 && levels[name] <= 100 ? levels[name] : 100;
  levels = Object.fromEntries(channels.map(name => [name, level(name)]));
  const applyLevels = () => audio?.setLevels(Object.fromEntries(channels.map(name => [name, (levels[name] / 100) ** 2])));
  applyLevels();
  get('settings-sound').hidden = !audio;
  for (const name of channels) {
    const slider = get('volume-' + name);
    slider.value = levels[name];
    slider.setAttribute('aria-valuetext', levels[name] + '%');
    slider.addEventListener('input', () => {
      levels[name] = Number(slider.value);
      slider.setAttribute('aria-valuetext', levels[name] + '%');
      applyLevels();
      try { localStorage.setItem(settingsKey, JSON.stringify(levels)); } catch { /* The level still applies to this visit. */ }
    });
  }
  const picker = get('language');
  get('settings-language').hidden = !locales.length;
  // Naming a language loads the browser's language data, which a game in one language has no use for.
  picker.replaceChildren(...[{ locale: sourceLocale, name: locales.length ? new Intl.DisplayNames([sourceLocale], { type: 'language' }).of(sourceLocale) : sourceLocale }, ...locales]
    .map(({ locale, name }) => Object.assign(document.createElement('option'), { value: locale, textContent: name, lang: locale })));
  picker.value = language?.locale ?? sourceLocale;
  picker.addEventListener('change', () => {
    language = locales.find(({ locale }) => locale === picker.value);
    try { localStorage.setItem(languageKey, picker.value); } catch { /* The language still applies to this visit. */ }
    applyLanguage();
  });
  applyLanguage();
  get('menu-settings').addEventListener('click', () => settings.showModal());
  get('settings-controls').addEventListener('click', () => {
    settings.close();
    get('input-settings').click();
  });
  const view = get('view');
  const fullscreen = get('settings-fullscreen');
  fullscreen.hidden = !view.requestFullscreen;
  fullscreen.addEventListener('click', () => {
    void (document.fullscreenElement ? document.exitFullscreen() : view.requestFullscreen()).catch(() => { fullscreen.hidden = true; });
  });
  document.addEventListener('fullscreenchange', () => {
    fullscreen.setAttribute('aria-pressed', String(document.fullscreenElement === view));
  });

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
        const actions = controls.sample();
        snapshot = world.step(actions);
        if (commands && snapshot.tick <= recordingLimit) {
          const keys = input.actions.filter(action => actions[action]);
          const last = commands.at(-1);
          const { axes, pointer } = actions;
          if (last && last.axes?.[0] === axes?.[0] && last.axes?.[1] === axes?.[1] &&
              last.pointer?.phase === pointer?.phase && last.pointer?.x === pointer?.x && last.pointer?.y === pointer?.y &&
              last.keys.length === keys.length && last.keys.every((key, index) => key === keys[index])) last.ticks++;
          else commands.push({ ticks: 1, keys, ...(axes && { axes }), ...(pointer && { pointer }) });
        }
        events.push(...snapshot.events);
        if (snapshot.cues) cues.push(...snapshot.cues);
        elapsed -= duration;
        if (snapshot.result) break;
      }
      if (elapsed >= duration) elapsed %= duration;
      if (snapshot) paint({ ...snapshot, events }, true);
      if (snapshot?.result) {
        if (commands) screen?.finish(snapshot.result);
        pause();
        audio?.play(cues, game.tickRate);
        menuPlay.focus({ preventScroll: true });
        return;
      }
      audio?.play(cues, game.tickRate);
      const heard = snapshot ?? world.snapshot();
      audio?.music(heard.music ?? [], heard.tick, game.tickRate);
      request = requestAnimationFrame(frame);
    } catch (error) {
      pause();
      (get('game-error') ?? status).textContent = error.message;
    }
  }

  toggle.addEventListener('click', () => {
    if (running) {
      pause();
      return;
    }
    if (world.snapshot().result) reset(false);
    running = true;
    controls.setRunning(true);
    recording.disabled = true;
    audio?.enable();
    elapsed = 0;
    last = performance.now();
    toggle.textContent = 'Pause';
    menu.hidden = true;
    screen?.play();
    if (screen) repaint();
    canvas.focus({ preventScroll: true });
    request = requestAnimationFrame(frame);
  });
  function reset(draw = true) {
    if (screen) get('game-error').textContent = '';
    commands = [];
    pause();
    world = core.makeAuthoredGame(game, evaluator);
    status.textContent = '';
    recordingStatus.textContent = initialRecordingStatus;
    toggle.textContent = 'Start';
    showMenu('');
    if (draw) repaint();
  }
  get('reset').addEventListener('click', () => reset());

  recording.addEventListener('click', () => {
    const data = { format: 'riffglass.input/1', game: id, version, commands };
    const url = URL.createObjectURL(new Blob([JSON.stringify(data) + '\n'], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'session.inputs.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    recordingStatus.textContent = world.snapshot().tick > recordingLimit ?
      `Downloaded the first ${recordingLimit.toLocaleString()} ticks. Reset to start a new recording.` :
      'Inputs downloaded. Use riffglass capture with this script to bake an editable take.';
  });

  if (game.saveVersion !== undefined) {
    const codec = createGameSaveCodec(plans, game, core, evaluator);
    const slot = createGameSaveSlot(() => localStorage, `riffglass.save:${location.pathname}#${id}`, codec);
    const feedback = get('save-status');
    const picker = get('save-file');
    get('saves').hidden = false;

    function restore({ snapshot, fromVersion, recovered = false }) {
      const restored = core.makeAuthoredGame(game, evaluator, snapshot);
      commands = undefined;
      pause();
      world = restored;
      showMenu('Paused');
      status.textContent = '';
      recordingStatus.textContent = 'Reset to record a new session from the beginning.';
      repaint();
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

  repaint();
  if (stage && openGPU && new URLSearchParams(location.search).get('renderer') === 'webgpu') tryGPU();
}
