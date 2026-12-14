export const maxAuthoredRecordingTicks = 2048;
// Allows an uncompressed command at every tick with axes, keys and a pointer.
export const maxGameScriptBytes = 512 * 1024;

// This factory also runs verbatim in the standalone players.
export function createGameInput(rally) {
  const actions = ['up', 'down', 'left', 'right', 'action'];
  const defaults = {
    version: 1,
    keys: {
      up: ['ArrowUp', 'KeyW'], down: ['ArrowDown', 'KeyS'], left: ['ArrowLeft', 'KeyA'],
      right: ['ArrowRight', 'KeyD'], action: rally ? ['ShiftLeft', 'ShiftRight'] : ['Space', null],
    },
    buttons: { up: 12, down: 13, left: 14, right: 15, action: rally ? 7 : 0 },
    deadzone: 0.18, pauseOnBlur: true,
  };
  const clone = value => JSON.parse(JSON.stringify(value));
  const codes = new Set();
  const touches = new Map();
  const queued = new Set();
  const padQueued = new Set();
  let map;
  let profile;
  let pad;
  let padIndex;
  let needNeutral = true;

  function validKey(code) {
    return typeof code === 'string' && /^[A-Z][A-Za-z0-9]{0,31}$/.test(code) &&
      !/^(?:Escape$|Tab$|Backspace$|Delete$|Control|Meta|Alt|OS|Fn|F\d+$)/.test(code);
  }

  function readProfile(value) {
    if (value?.version !== 1 || !Number.isFinite(value.deadzone) || value.deadzone < 0.1 || value.deadzone > 0.6 ||
        typeof value.pauseOnBlur !== 'boolean' || !value.keys || !value.buttons) return;
    const keySet = new Set();
    const buttonSet = new Set();
    const keys = {};
    const buttons = {};
    for (const action of actions) {
      const bindings = value.keys[action];
      if (!Array.isArray(bindings) || bindings.length !== 2) return;
      for (const code of bindings) {
        if (code === null) continue;
        if (!validKey(code) || keySet.has(code)) return;
        keySet.add(code);
      }
      const button = value.buttons[action];
      if (button !== null) {
        if (!Number.isSafeInteger(button) || button < 0 || button > 15 || button === 9 || buttonSet.has(button)) return;
        buttonSet.add(button);
      }
      keys[action] = bindings.slice();
      buttons[action] = button;
    }
    return { version: 1, keys, buttons, deadzone: value.deadzone, pauseOnBlur: value.pauseOnBlur };
  }

  function reset() {
    codes.clear();
    touches.clear();
    queued.clear();
    padQueued.clear();
    pad = undefined;
    needNeutral = true;
  }

  function configure(value) {
    const cleaned = readProfile(value);
    if (!cleaned) return false;
    profile = cleaned;
    map = new Map(actions.flatMap(action => profile.keys[action].filter(Boolean).map(code => [code, action])));
    reset();
    return true;
  }

  function key(code, down) {
    const action = map.get(code);
    if (!action) return false;
    if (down) {
      if (!codes.has(code)) queued.add(action);
      codes.add(code);
    } else codes.delete(code);
    return true;
  }

  function pointer(action, id, down) {
    if (down) {
      touches.set(id, action);
      queued.add(action);
    } else touches.delete(id);
  }

  function axis(value) {
    if (!Number.isFinite(value) || Math.abs(value) < profile.deadzone) return 0;
    return Math.round(Math.max(-1, Math.min(value, 1)) * 1000) || 0;
  }

  function usePad(value) {
    if (!value || value.mapping !== 'standard' || value.connected === false) {
      padIndex = undefined;
      pad = undefined;
      padQueued.clear();
      needNeutral = true;
      return;
    }
    if (value.index !== padIndex) {
      needNeutral = true;
      pad = undefined;
      padQueued.clear();
    }
    padIndex = value.index;
    const x = axis(value.axes?.[0]);
    const y = axis(value.axes?.[1]);
    const buttons = actions.filter(action => profile.buttons[action] !== null && value.buttons?.[profile.buttons[action]]?.pressed);
    if (needNeutral) {
      if (x || y || buttons.length) return;
      needNeutral = false;
    }
    for (const button of buttons) if (!pad?.buttons.includes(button)) padQueued.add(button);
    pad = { x, y, buttons };
  }

  function sample() {
    const pressed = new Set([...queued, ...touches.values(), ...padQueued, ...(pad?.buttons ?? [])]);
    queued.clear();
    padQueued.clear();
    for (const code of codes) pressed.add(map.get(code));
    const x = pad?.x ?? 0;
    const y = pad?.y ?? 0;
    if (!rally) {
      const vertical = pressed.has('up') || pressed.has('down');
      const horizontal = pressed.has('left') || pressed.has('right');
      const across = horizontal ? 0 : x, forward = vertical ? 0 : -y || 0;
      // Keep digital and full-travel recordings compact. For partial
      // travel the simulation derives its direction flags from the axes.
      const analog = across % 1000 || forward % 1000;
      return {
        up: pressed.has('up') || (!analog && forward > 0), down: pressed.has('down') || (!analog && forward < 0),
        left: pressed.has('left') || (!analog && across < 0), right: pressed.has('right') || (!analog && across > 0),
        action: pressed.has('action'),
        ...(analog && { axes: [across / 1000, forward / 1000] }),
      };
    }
    const drive = (positive, negative, stick) => {
      const forward = pressed.has(positive);
      const backward = pressed.has(negative);
      return forward || backward ? (Number(forward) - Number(backward)) * 1000 : stick;
    };
    return [drive('up', 'down', -y || 0), drive('right', 'left', x), Number(pressed.has('action'))];
  }

  configure(defaults);
  return {
    actions, validKey, configure, reset, key, pointer, usePad, sample,
    hasKey: code => map.has(code), tap: action => queued.add(action),
    current: () => clone(profile), defaults: () => clone(defaults), pauseOnBlur: () => profile.pauseOnBlur,
  };
}
