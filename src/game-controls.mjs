// Shared browser input host for the standalone web and desktop players.
export function mountGameControls(model, { id, rally, toggle, pause, watch, taps, resume = toggle }) {
  const get = name => document.getElementById('input-' + name);
  const dialog = get('dialog');
  const opener = get('settings');
  const message = get('message');
  const feedback = get('feedback');
  const device = get('device');
  const deadzone = get('deadzone');
  const pauseWhenBlurred = get('pause');
  const storageKey = `riffglass.controls.v1:${location.pathname}#${id}`;
  const titles = rally ? ['Drive', 'Reverse', 'Left', 'Right', 'Boost'] : ['Up', 'Down', 'Left', 'Right', 'Action'];
  const buttonNames = [
    'South · A / ×', 'East · B / ○', 'West · X / □', 'North · Y / △',
    'Left bumper', 'Right bumper', 'Left trigger', 'Right trigger',
    'Back / Select', null, 'Left stick click', 'Right stick click',
    'D-pad up', 'D-pad down', 'D-pad left', 'D-pad right',
  ];
  const keyLabels = {
    ArrowUp: 'Up arrow', ArrowDown: 'Down arrow', ArrowLeft: 'Left arrow', ArrowRight: 'Right arrow',
    ShiftLeft: 'Left Shift', ShiftRight: 'Right Shift',
  };
  const keyCaps = { ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', ShiftLeft: 'L Shift', ShiftRight: 'R Shift' };
  const keyLabel = code => code ? keyLabels[code] ?? code.replace(/^(?:Key(?=[A-Z]$)|Digit(?=\d$))/, '') : 'Unbound';
  const rows = [];
  let draft;
  let listening;
  let running = false;
  let focused = document.hasFocus();
  let canPoll = typeof navigator.getGamepads === 'function';
  let padIndex;
  let startReleased = false;

  try { model.configure(JSON.parse(localStorage.getItem(storageKey))); } catch { /* Storage is optional for play. */ }

  function updateKeys() {
    for (const { action, title, keys } of rows) {
      for (const [index, key] of keys.entries()) {
        const code = draft.keys[action][index];
        const binding = keyLabel(code);
        const active = listening?.action === action && listening.index === index;
        key.dataset.listening = String(active);
        key.textContent = active ? 'Press key…' : keyCaps[code] ?? binding;
        key.title = binding;
        key.setAttribute('aria-label', `${title} key ${index + 1} · ${active ? 'Listening' : binding}`);
      }
    }
  }

  function updateButtons() {
    const assigned = new Set(Object.values(draft.buttons));
    for (const { action, controller } of rows) {
      const binding = draft.buttons[action];
      controller.value = binding ?? '';
      for (const entry of controller.options) {
        entry.disabled = entry.value !== '' && Number(entry.value) !== binding && assigned.has(Number(entry.value));
      }
    }
  }

  function editProfile(profile) {
    draft = profile;
    listening = undefined;
    message.textContent = '';
    deadzone.value = Math.round(100 * draft.deadzone);
    get('deadzone-value').value = deadzone.value + '%';
    pauseWhenBlurred.checked = draft.pauseOnBlur;
    updateKeys();
    updateButtons();
  }

  const grid = get('bindings');
  for (const [index, action] of model.actions.entries()) {
    const title = titles[index];
    const label = document.createElement('span');
    label.textContent = title;
    grid.append(label);
    const keys = [0, 1].map(index => {
      const key = document.createElement('button');
      key.type = 'button';
      key.addEventListener('click', () => {
        listening = { action, index };
        updateKeys();
        message.textContent = `Press a key for ${title}. Escape cancels this binding.`;
      });
      key.addEventListener('blur', () => {
        if (listening?.action !== action || listening.index !== index) return;
        listening = undefined;
        updateKeys();
        message.textContent = '';
      });
      grid.append(key);
      return key;
    });
    const controller = document.createElement('select');
    controller.setAttribute('aria-label', title + ' controller button');
    controller.add(new Option('Unbound', ''));
    for (const [index, name] of buttonNames.entries()) if (name) controller.add(new Option(name, String(index)));
    controller.addEventListener('change', () => {
      draft.buttons[action] = controller.value === '' ? null : Number(controller.value);
      updateButtons();
    });
    grid.append(controller);
    rows.push({ action, title, keys, controller });
  }

  opener.addEventListener('click', () => {
    if (running) pause();
    startReleased = false;
    feedback.hidden = true;
    editProfile(model.current());
    dialog.showModal();
  });
  dialog.addEventListener('close', () => {
    listening = undefined;
    reset();
    startReleased = false;
    opener.focus({ preventScroll: true });
  });
  dialog.addEventListener('keydown', event => {
    if (!listening || event.code === 'Tab' || event.repeat || event.isComposing) return;
    event.preventDefault();
    if (event.code === 'Escape') {
      listening = undefined;
      updateKeys();
      message.textContent = 'Binding cancelled.';
      return;
    }
    const code = ['Backspace', 'Delete'].includes(event.code) ? null : event.code;
    const { action, index } = listening;
    if (code !== null) {
      if (!model.validKey(code) || event.ctrlKey || event.altKey || event.metaKey) {
        message.textContent = 'Choose a key without a browser shortcut or modifier combination.';
        return;
      }
      if (model.actions.some(name => draft.keys[name].some((key, slot) => key === code && (name !== action || slot !== index)))) {
        message.textContent = `${keyLabel(code)} is already assigned. Clear that slot first.`;
        return;
      }
    }
    draft.keys[action][index] = code;
    listening = undefined;
    updateKeys();
    message.textContent = code ? `Assigned ${keyLabel(code)}.` : 'Key cleared.';
  });

  deadzone.addEventListener('input', () => {
    draft.deadzone = Number(deadzone.value) / 100;
    get('deadzone-value').value = deadzone.value + '%';
  });
  pauseWhenBlurred.addEventListener('change', () => { draft.pauseOnBlur = pauseWhenBlurred.checked; });
  get('cancel').addEventListener('click', () => dialog.close());
  get('defaults').addEventListener('click', () => editProfile(model.defaults()));
  get('form').addEventListener('submit', event => {
    event.preventDefault();
    if (!model.configure(draft)) {
      message.textContent = 'Correct the bindings before saving.';
      return;
    }
    try { localStorage.setItem(storageKey, JSON.stringify(model.current())); }
    catch {
      feedback.textContent = 'Local storage is unavailable. These controls last for this session.';
      feedback.hidden = false;
    }
    dialog.close();
  });

  const canDrive = () => running && focused && !document.hidden && !dialog.open;
  const viewport = watch?.(document.getElementById('view'), canDrive);
  function reset() {
    model.reset();
    viewport?.reset();
  }
  window.addEventListener('keydown', event => {
    if (!canDrive() || event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.code === 'Escape') {
      event.preventDefault();
      pause();
      resume.focus({ preventScroll: true });
      return;
    }
    const control = event.target instanceof Element && event.target.closest('button, a, summary');
    const field = event.target instanceof Element && event.target.closest('input, select, textarea, [contenteditable]');
    if (field || (control && ['Space', 'Enter'].includes(event.code))) return;
    if (!model.hasKey(event.code)) {
      // User bindings always win over the shortcuts on a tap row.
      const index = taps && /^Digit[1-8]$/.test(event.code) && !event.shiftKey ? Number(event.code[5]) - 1 : -1;
      if (taps?.[index]) {
        event.preventDefault();
        if (!event.repeat) viewport?.tap(taps[index]);
      }
      return;
    }
    event.preventDefault();
    if (!event.repeat) model.key(event.code, true);
  });
  window.addEventListener('keyup', event => model.key(event.code, false));
  window.addEventListener('blur', () => {
    focused = false;
    reset();
    startReleased = false;
    if (running && model.pauseOnBlur()) pause();
  });
  window.addEventListener('focus', () => { focused = true; });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) return;
    reset();
    startReleased = false;
    if (running) pause();
  });
  for (const button of document.querySelectorAll('[data-input]')) {
    const action = button.dataset.input;
    button.addEventListener('pointerdown', event => {
      if (!canDrive() || event.button !== 0) return;
      button.setPointerCapture(event.pointerId);
      model.pointer(action, event.pointerId, true);
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      button.addEventListener(type, event => model.pointer(action, event.pointerId, false));
    }
    button.addEventListener('click', event => { if (canDrive() && event.detail === 0) model.tap(action); });
  }

  function poll() {
    let pad;
    if (canPoll && focused && !document.hidden) {
      try {
        for (const candidate of navigator.getGamepads()) {
          if (candidate?.connected && candidate.mapping === 'standard') {
            pad = candidate;
            break;
          }
        }
      } catch { canPoll = false; }
    }
    const label = pad ? 'Standard controller connected' :
      canPoll ? 'Press a button on a connected controller' : 'Controller input unavailable here';
    if (device.textContent !== label) device.textContent = label;
    if (pad?.index !== padIndex) startReleased = false;
    padIndex = pad?.index;
    if (pad && !dialog.open && !document.querySelector('dialog[open]')) {
      if (!pad.buttons[9]?.pressed) startReleased = true;
      else if (startReleased) {
        startReleased = false;
        if (!toggle.disabled) toggle.click();
      }
    }
    model.usePad(canDrive() ? pad : null);
    if (canPoll) requestAnimationFrame(poll);
  }

  opener.disabled = false;
  poll();
  return {
    tap: point => viewport?.tap(point),
    sample() {
      const input = model.sample();
      const point = viewport?.sample();
      if (point) input.pointer = point;
      return input;
    },
    setRunning(value) {
      running = value;
      reset();
    },
  };
}

// Serialized only into games that read viewport coordinates. Keep capture
// on the view so the player can replace its canvas after a device loss.
export function watchViewport(view, canDrive) {
  view.dataset.pointer = '';
  const presses = [];
  let current, active;

  function position(event, phase) {
    const canvas = view.querySelector('canvas');
    const rect = canvas.getBoundingClientRect();
    const scale = Math.min(rect.width / canvas.width, rect.height / canvas.height);
    if (!(scale > 0)) return;
    const x = (event.clientX - rect.left - rect.width / 2) / (canvas.width * scale) + 0.5;
    const y = (event.clientY - rect.top - rect.height / 2) / (canvas.height * scale) + 0.5;
    // Ignore the letterbox. Captured drags keep their grip at the edge.
    if (phase !== 'hold' && (x < 0 || x > 1 || y < 0 || y > 1)) return;
    const unit = n => Math.round(Math.max(0, Math.min(1, n)) * 100000) / 100000;
    return { x: unit(x), y: unit(y), phase };
  }
  const over = event => event.target === view.querySelector('canvas');
  view.addEventListener('pointerdown', event => {
    if (!canDrive() || !over(event) || active || event.button !== 0) return;
    const point = position(event, 'press');
    if (!point) return;
    view.setPointerCapture(event.pointerId);
    active = { id: event.pointerId, point };
    // A quick tap before the next tick still lands where it began.
    if (presses.length < 8) presses.push(point);
    current = { ...point, phase: 'hold' };
  });
  view.addEventListener('pointermove', event => {
    if (!canDrive()) return;
    if (active) {
      if (active.id === event.pointerId) current = position(event, 'hold');
    } else if (over(event) && event.pointerType !== 'touch' && !event.buttons) {
      current = position(event, 'hover');
    }
  });
  view.addEventListener('pointerout', event => {
    if (!active && over(event)) current = undefined;
  });
  view.addEventListener('pointerup', event => {
    if (active?.id !== event.pointerId) return;
    active = undefined;
    current = event.pointerType === 'touch' ? undefined : position(event, 'hover');
  });
  function cancel(event) {
    if (active?.id !== event.pointerId) return;
    if (presses.at(-1) === active.point) presses.pop();
    active = current = undefined;
  }
  view.addEventListener('pointercancel', cancel);
  view.addEventListener('lostpointercapture', cancel);
  return {
    tap({ x, y }) {
      // A button sends one complete gesture. Do not interrupt a drag.
      if (canDrive() && !active && presses.length < 8) presses.push({ x, y, phase: 'press' });
    },
    sample: () => presses.shift() ?? current,
    reset() {
      if (active && view.hasPointerCapture(active.id)) view.releasePointerCapture(active.id);
      active = current = undefined;
      presses.length = 0;
    },
  };
}
