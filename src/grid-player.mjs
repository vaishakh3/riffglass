// Serialized into the offline web package together with the evaluator.
export function startGridPlayer(id, plans, core) {
  const get = name => document.getElementById(name);
  const canvas = document.querySelector('canvas');
  const context = canvas.getContext('2d');
  const status = get('status');
  const toggle = get('toggle');
  if (!context) {
    status.textContent = 'Canvas 2D is unavailable in this browser.';
    toggle.disabled = true;
    return;
  }
  const evaluator = core.createEvaluator(plans);
  const game = evaluator.evaluate(id);
  const cell = 32;
  canvas.width = game.width * cell;
  canvas.height = game.height * cell;
  canvas.setAttribute('aria-label', `${game.name} game board`);
  get('title').textContent = game.name;
  get('instructions').textContent = game.instructions;
  get('instructions').hidden = !game.instructions;
  document.title = `${game.name} · Riffglass`;
  let world = core.makeGridGame(game, evaluator);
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

  function paint({ tick, tiles, events }) {
    context.fillStyle = '#211932';
    context.fillRect(0, 0, canvas.width, canvas.height);
    for (const { x, y, color } of tiles) {
      context.fillStyle = color;
      context.fillRect(x * cell + 1, y * cell + 1, cell - 2, cell - 2);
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
    toggle.textContent = 'Resume';
  }

  function frame(now) {
    if (!running) return;
    elapsed += Math.min(now - last, 250);
    last = now;
    try {
      let steps = 0;
      while (elapsed >= duration && steps++ < 8) {
        const controls = Object.fromEntries([...held, ...pending].map(key => [key, true]));
        pending = new Set();
        const snapshot = world.step(controls);
        paint(snapshot);
        elapsed -= duration;
      }
      if (elapsed >= duration) elapsed %= duration;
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
    elapsed = 0;
    last = performance.now();
    toggle.textContent = 'Pause';
    request = requestAnimationFrame(frame);
  });
  get('reset').addEventListener('click', () => {
    pause();
    world = core.makeGridGame(game, evaluator);
    status.textContent = '';
    toggle.textContent = 'Start';
    paint(world.snapshot());
  });

  window.addEventListener('keydown', event => {
    if (!running) return;
    if (event.code === 'Escape') {
      pause();
      toggle.focus();
      return;
    }
    const input = keyMap[event.code];
    const overControl = event.target instanceof HTMLButtonElement && event.code === 'Space';
    if (!input || overControl || event.altKey || event.ctrlKey || event.metaKey) return;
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
