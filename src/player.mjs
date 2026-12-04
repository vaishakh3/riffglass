export function startPlayer(game, plans, core, graphics, createWebGLBatch, createViewEngine, input, mountGameControls, textures, meshes) {
  const textureBank = new Map(textures);
  const meshBank = new Map(meshes);
  const [mesh, gameMesh, arch] = core.hydrateTextureMeshes([game.mesh, game.gameMesh, game.arch], [...textureBank.values()]);
  game = { ...game, mesh, gameMesh, arch };
  const get = id => document.getElementById(id);
  const canvas = document.querySelector('canvas');
  const start = get('start');
  const download = get('download');
  const downloadReplay = get('download-replay');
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
    if (graphics.requiresSoftwareRace(game)) {
      feedback.textContent = 'Textured chase views use the software renderer.';
    } else {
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

  const evaluator = core.createEvaluator(plans, { readTexture: path => textureBank.get(path), readMesh: path => meshBank.get(path) });
  const storageKey = `riffglass.best.v1:${game.id}:${game.version}`;
  let race = core.makeRace(game, evaluator);
  let phase = 'ready';
  let best = null;
  // Tick at which each gate was cleared, for this run and for the best finished run.
  let bestGates = [];
  let gateTicks = [];
  // The best run's inputs as [ticks, throttle, steer, boost] runs, and a second race that replays them beside the current run.
  let bestInputs = null;
  let ghost = null;
  let ghostTick = 0;
  let ghostInputs = [];
  const packInputs = inputs => {
    const runs = [];
    for (const [throttle, steer, boost] of inputs) {
      const last = runs.at(-1);
      if (last && last[1] === throttle && last[2] === steer && last[3] === boost) last[0]++;
      else runs.push([1, throttle, steer, boost]);
    }
    return runs;
  };
  const unpackInputs = runs => runs.flatMap(([count, ...input]) => Array.from({ length: count }, () => input));
  // Saved inputs are used only if replaying them finishes at exactly the saved time.
  function finishesAt(runs, ticks) {
    if (!Array.isArray(runs) || runs.length > 20_000 || !runs.every(run => Array.isArray(run) && run.length === 4 &&
      Number.isSafeInteger(run[0]) && run[0] > 0 && run.slice(1).every(value => Number.isSafeInteger(value) && Math.abs(value) <= 1000)) ||
      runs.reduce((sum, [count]) => sum + count, 0) !== ticks) return false;
    const check = core.makeRace(game, evaluator);
    let state;
    for (const input of unpackInputs(runs)) state = check.step(input);
    return state.finishTick === ticks;
  }
  let compared = [];
  let record = false;
  let audio;
  let sound = false;
  let lastTime = 0;
  let elapsed = 0;
  let lastGate = -Infinity;
  let lastSteer = 0;
  let lastThrottle = 0;
  let request;
  const gameName = game.id.slice(game.id.lastIndexOf('#') + 1);
  document.title = `${gameName} · Riffglass`;
  get('game-name').textContent = gameName;
  get('view-name').textContent = game.view === 'top' ? 'Top-down view' : 'Chase view';
  get('course-facts').textContent = `${Math.round(game.course.finish / 1000)} m · ${game.course.gates.length} ${game.course.gates.length === 1 ? 'gate' : 'gates'}`;
  const controls = mountGameControls(input, { id: game.id, rally: true, toggle: start, pause: () => phaseIs('paused') });

  try {
    const saved = localStorage.getItem(storageKey);
    const parsed = JSON.parse(saved);
    if (Number.isSafeInteger(parsed?.ticks) && parsed.ticks > 0 && parsed.ticks <= 72_000) {
      best = parsed.ticks;
      const gates = parsed.gates;
      if (Array.isArray(gates) && gates.length === game.course.gates.length &&
        gates.every((tick, index) => Number.isSafeInteger(tick) && tick > (gates[index - 1] ?? 0) && tick <= best)) bestGates = gates;
      if (finishesAt(parsed.inputs, best)) bestInputs = parsed.inputs;
    }
  } catch {
    feedback.textContent = 'Local storage is unavailable. Best times last for this session.';
  }

  // Volume and engine level, 0–100, kept in the browser for this game.
  const settingsKey = `riffglass.settings.v1:${location.pathname}#${game.id}`;
  let levels = {};
  try { levels = JSON.parse(localStorage.getItem(settingsKey)) ?? {}; } catch { /* Storage is optional for play. */ }
  const level = name => Number.isInteger(levels?.[name]) && levels[name] >= 0 && levels[name] <= 100 ? levels[name] : 100;
  levels = { volume: level('volume'), engine: level('engine') };
  let master;
  let engine;
  function applyLevels() {
    if (!master) return;
    master.gain.value = (levels.volume / 100) ** 2;
    hum();
  }
  // The engine is one filtered sawtooth whose pitch and loudness follow the rover's speed. It is silent unless a run is under way.
  function hum() {
    if (!engine) return;
    const moving = sound && phase === 'running' ? Math.min(1, Math.abs(race.snapshot().speed) / 6000) : 0;
    const time = audio.currentTime;
    engine.tone.frequency.setTargetAtTime(46 + 120 * moving, time, 0.08);
    engine.filter.frequency.setTargetAtTime(260 + 1500 * moving, time, 0.08);
    engine.gain.gain.setTargetAtTime(sound && phase === 'running' ? (0.025 + 0.06 * moving) * (levels.engine / 100) ** 2 : 0, time, 0.05);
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
    tone.connect(gain).connect(master);
    tone.start(time);
    tone.stop(time + 0.23);
  }

  const seconds = tick => `${(tick / game.tickRate).toFixed(2)} s`;
  const gap = ticks => `${ticks < 0 ? '−' : '+'}${(Math.abs(ticks) / game.tickRate).toFixed(2)} s`;
  function showSplits(show) {
    const table = get('splits');
    table.hidden = !show;
    if (!show) return;
    const rows = [...gateTicks.map((tick, index) => [String(index + 1), tick, compared.gates[index]]),
      ['Finish', race.snapshot().finishTick, compared.ticks]];
    table.tBodies[0].replaceChildren(...rows.map(([name, tick, old]) => {
      const row = document.createElement('tr');
      const head = document.createElement('th');
      head.scope = 'row';
      head.textContent = name;
      const time = document.createElement('td');
      time.textContent = seconds(tick);
      const against = document.createElement('td');
      against.textContent = old ? gap(tick - old) : '—';
      if (old && tick !== old) against.className = tick < old ? 'ahead' : 'behind';
      row.append(head, time, against);
      return row;
    }));
  }
  function paint() {
    const state = race.snapshot();
    const mark = ghost?.snapshot();
    drawFrame?.({ ...state, steer: lastSteer, throttle: lastThrottle, ...(mark && { ghost: [mark.x, mark.z] }) }, (state.tick - lastGate) / game.tickRate);
    get('gate').value = `${state.next - 1} / ${game.course.gates.length}`;
    get('speed').value = `${(state.speed / 1000).toFixed(1)} m/s`;
    get('timer').value = seconds(state.finishTick ?? state.tick);
    get('best').value = best ? seconds(best) : '—';
    get('recording').value = phase === 'running' ? 'REC' : state.tick > 0 ? 'Saved in memory' : 'Ready';
    download.disabled = downloadReplay.disabled = state.tick === 0 || phase === 'running';
  }

  function phaseIs(next) {
    phase = next;
    cancelAnimationFrame(request);
    const playing = next === 'running';
    controls.setRunning(playing);
    get('overlay').hidden = playing;
    get('overlay-title').textContent = next === 'paused' ? 'Run paused' :
      next === 'finished' ? 'Race complete' : 'Start your run';
    showSplits(next === 'finished');
    get('overlay-copy').textContent = next === 'finished' ? `Finish time ${seconds(race.snapshot().finishTick)}. ${
      !compared.ticks ? 'First finished run.' : record ? `New best, ${gap(race.snapshot().finishTick - compared.ticks)}.` :
        `${gap(race.snapshot().finishTick - compared.ticks)} against your best.`}` :
      next === 'paused' ? 'Resume driving or download the recording so far.' : 'Clear every checkpoint to finish the race.';
    start.textContent = playing ? 'Pause' : next === 'paused' ? 'Resume' : next === 'finished' ? 'Race again' : 'Start run';
    hum();
    if (playing) {
      elapsed = 0;
      lastTime = performance.now();
      request = requestAnimationFrame(frame);
    }
    paint();
  }

  function frame(now) {
    if (phase !== 'running') return;
    const interval = 1000 / game.tickRate;
    elapsed += Math.min(250, now - lastTime);
    lastTime = now;
    for (let step = 0; elapsed >= interval && step < 12; step++, elapsed -= interval) {
      const input = controls.sample();
      const previous = race.snapshot().next;
      const state = race.step(input);
      if (ghost && ghostTick < ghostInputs.length) ghost.step(ghostInputs[ghostTick++]);
      lastSteer = input[1];
      lastThrottle = input[0];
      if (state.next !== previous) {
        lastGate = state.tick;
        gateTicks.push(state.tick);
        const old = bestGates[gateTicks.length - 1];
        get('split').value = `Gate ${gateTicks.length} ${old ? gap(state.tick - old) : seconds(state.tick)}`;
        beep();
      }
      if (state.finishTick !== null) {
        compared = { ticks: best, gates: bestGates };
        record = !best || state.finishTick < best;
        if (record) {
          best = state.finishTick;
          bestGates = [...gateTicks];
          const runs = packInputs(race.replay().inputs);
          bestInputs = runs.length <= 20_000 ? runs : null;
          try {
            localStorage.setItem(storageKey, JSON.stringify({ ticks: best, gates: bestGates, ...(bestInputs && { inputs: bestInputs }) }));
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
    hum();
    paint();
    request = requestAnimationFrame(frame);
  }

  function reset() {
    race = core.makeRace(game, evaluator);
    ghost = bestInputs && core.makeRace(game, evaluator);
    ghostTick = 0;
    ghostInputs = bestInputs ? unpackInputs(bestInputs) : [];
    lastGate = -Infinity;
    gateTicks = [];
    get('split').value = '—';
    lastSteer = 0;
    lastThrottle = 0;
    start.disabled = false;
    phaseIs('ready');
  }

  start.addEventListener('click', () => {
    if (phase === 'finished') reset();
    phaseIs(phase === 'running' ? 'paused' : 'running');
    if (phase === 'running') (gpuCanvas?.isConnected ? gpuCanvas : canvas).focus({ preventScroll: true });
  });
  get('reset').addEventListener('click', reset);
  mute.addEventListener('click', async () => {
    sound = !sound;
    if (sound) {
      try {
        audio ??= new AudioContext();
        if (!master) {
          master = audio.createGain();
          master.connect(audio.destination);
          engine = { tone: audio.createOscillator(), filter: audio.createBiquadFilter(), gain: audio.createGain() };
          engine.tone.type = 'sawtooth';
          engine.filter.type = 'lowpass';
          engine.gain.gain.value = 0;
          engine.tone.connect(engine.filter).connect(engine.gain).connect(master);
          engine.tone.start();
        }
        await audio.resume();
      } catch {
        sound = false;
        feedback.textContent = 'This browser could not start audio.';
      }
    }
    mute.setAttribute('aria-pressed', String(sound));
    mute.textContent = sound ? 'Sound on' : 'Sound off';
    applyLevels();
  });

  const settings = get('settings-dialog');
  for (const [id, name] of [['volume', 'volume'], ['engine-volume', 'engine']]) {
    const slider = get(id);
    slider.value = levels[name];
    slider.setAttribute('aria-valuetext', levels[name] + '%');
    slider.addEventListener('input', () => {
      levels[name] = Number(slider.value);
      slider.setAttribute('aria-valuetext', levels[name] + '%');
      applyLevels();
      try { localStorage.setItem(settingsKey, JSON.stringify(levels)); } catch { /* The level still applies to this visit. */ }
    });
  }
  // Opening Settings pauses a run, so the rover never drives on behind the dialog.
  get('settings').addEventListener('click', () => {
    if (phase === 'running') phaseIs('paused');
    settings.showModal();
  });
  get('settings-controls').addEventListener('click', () => {
    settings.close();
    get('input-settings').click();
  });
  const field = document.querySelector('.field');
  const fullscreen = get('settings-fullscreen');
  fullscreen.hidden = !field.requestFullscreen;
  fullscreen.addEventListener('click', () => {
    void (document.fullscreenElement ? document.exitFullscreen() : field.requestFullscreen()).catch(() => { fullscreen.hidden = true; });
  });
  document.addEventListener('fullscreenchange', () => {
    fullscreen.setAttribute('aria-pressed', String(document.fullscreenElement === field));
  });
  mute.textContent = 'Sound off';

  function exportRecording(name, value, message) {
    const url = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2) + '\n'], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    feedback.textContent = message;
  }
  download.addEventListener('click', () => exportRecording('final.take', race.take(),
    'Take downloaded. Place final.take in your project’s takes folder to edit it.'));
  downloadReplay.addEventListener('click', () => exportRecording('run.replay.json', race.replay(),
    'Replay downloaded. Use riffglass replay with the game and this file to verify the run.'));

  reset();
}
