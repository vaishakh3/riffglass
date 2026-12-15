// Optional presentation for the standalone player. Every label, including translated
// and user-authored text, goes through textContent. Saved data stays local to this build.
export function mountGameTitle({ get, game, version, input, ui, say, audio, tap, onSize }) {
  const { presentation: options = {} } = game;
  const view = get('view');
  const menu = get('menu');
  const play = get('menu-play');
  const controls = document.querySelector('.controls');
  const label = value => typeof value === 'string' ? value : value ? say(value) : '';
  const accent = options.accent ?? '#ff7448';
  const [r, g, b] = accent.slice(1).match(/../g).map(part => {
    const c = parseInt(part, 16) / 255;
    return c < 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  document.documentElement.style.setProperty('--accent', accent);
  document.documentElement.style.setProperty('--ink', 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.18 ? '#070c10' : 'white');
  document.documentElement.classList.remove('opening');
  view.dataset.kind = game.kind;
  menu.append(document.querySelector('.game-copy'), document.querySelector('.game-foot'));
  get('game-actions').append(play, get('menu-restart'), get('menu-settings'));
  const session = get('session-dialog');
  const sessionButton = get('game-session');
  const config = get('settings-dialog');
  view.append(controls, config, get('input-dialog'));
  for (const id of ['saves', 'recordings', 'credits']) {
    const detail = get(id);
    if (detail) session.insertBefore(detail, session.querySelector('form'));
  }
  get('recordings').open = true;
  if (game.saveVersion === undefined) sessionButton.querySelector('span').textContent = 'Recording';
  sessionButton.addEventListener('click', () => session.showModal());
  const sound = get('game-sound');
  const mute = get('mute');
  function showSound() {
    sound.hidden = !audio;
    sound.disabled = mute.disabled;
    sound.setAttribute('aria-pressed', mute.getAttribute('aria-pressed'));
    sound.setAttribute('aria-label', mute.disabled ? 'Audio unavailable' : 'Mute');
  }
  sound.addEventListener('click', () => mute.click());
  new MutationObserver(showSound).observe(mute, { attributes: true });
  showSound();
  const expand = get('game-expand');
  expand.hidden = !view.requestFullscreen;
  expand.addEventListener('click', () => get('settings-fullscreen').click());
  new MutationObserver(() => { expand.hidden = get('settings-fullscreen').hidden; }).observe(get('settings-fullscreen'), { attributes: true });
  document.addEventListener('fullscreenchange', () => {
    expand.setAttribute('aria-pressed', String(document.fullscreenElement === view));
  });
  get('game-pause').addEventListener('click', () => get('toggle').click());
  get('game-keys').addEventListener('click', () => get('input-settings').click());
  if (options.actionOnly) view.dataset.actionOnly = '';
  const arrows = { up: '↑', down: '↓', left: '←', right: '→' };
  for (const button of controls.querySelectorAll('button')) {
    const direction = button.dataset.input;
    if (arrows[direction]) {
      if (options.actionOnly) button.hidden = true;
      button.setAttribute('aria-label', button.textContent);
      button.textContent = arrows[direction];
    }
  }
  let row, readout, caption;
  if (options.taps || options.actionOnly) {
    caption = document.createElement('strong');
    caption.id = 'game-caption';
    caption.setAttribute('aria-hidden', 'true');
    view.querySelector('.game-head').prepend(caption);
    readout = document.createElement('div');
    readout.id = 'game-readout';
    readout.setAttribute('role', 'status');
    readout.setAttribute('aria-atomic', 'true');
    view.append(readout);
  }
  if (options.taps) {
    view.dataset.taps = '';
    row = document.createElement('div');
    row.id = 'game-taps';
    row.setAttribute('role', 'group');
    for (const item of options.taps) {
      const button = document.createElement('button');
      button.type = 'button';
      button.style.setProperty('--tap', item.accent);
      button.append(document.createElement('kbd'), document.createElement('span'));
      button.firstChild.setAttribute('aria-hidden', 'true');
      button.addEventListener('click', () => tap(item));
      row.append(button);
    }
    view.append(row);
  }

  function hints() {
    const keys = input.current().keys;
    if (row) {
      row.setAttribute('aria-label', ui('controls', 'Controls'));
      options.taps.forEach((item, i) => {
        const key = String(i + 1);
        const button = row.children[i];
        button.lastChild.textContent = label(item.label);
        button.firstChild.textContent = input.hasKey('Digit' + key) ? '' : key;
        if (button.firstChild.textContent) button.setAttribute('aria-keyshortcuts', key);
        else button.removeAttribute('aria-keyshortcuts');
      });
    }
    const names = { ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→' };
    const container = get('game-hints');
    container.replaceChildren();
    for (const [actions, meaning] of [
      [options.actionOnly ? [] : ['left', 'up', 'down', 'right'], 'Move'], [['action'], label(options.action) || 'Action'], [['pause'], 'Pause'],
    ]) {
      const group = document.createElement('span');
      for (const action of actions) {
        const code = action === 'pause' ? 'Esc' : keys[action].find(Boolean);
        if (code) group.append(Object.assign(document.createElement('kbd'), {
          textContent: names[code] ?? code.replace(/^(Key|Digit)/, ''),
        }));
      }
      if (group.childNodes.length) {
        group.append(Object.assign(document.createElement('span'), { textContent: meaning }));
        container.append(group);
      }
    }
  }
  get('input-dialog').addEventListener('close', hints);
  const prefix = 'riffglass.player:' + location.pathname + '#' + game.id;
  let size = 960;
  if (game.kind === 'stage') {
    const row = document.createElement('label');
    row.className = 'resolution';
    const select = document.createElement('select');
    select.id = 'game-resolution';
    for (const width of [640, 960, 1280, 1920]) {
      select.add(new Option(width + ' × ' + width * 9 / 16, String(width)));
    }
    try { select.value = localStorage.getItem(prefix + ':size') || '960'; } catch { /* Optional. */ }
    size = Number(select.value) || 960;
    select.value = String(size);
    select.addEventListener('change', () => {
      size = Number(select.value);
      try { localStorage.setItem(prefix + ':size', select.value); } catch { /* Optional. */ }
      onSize(size);
    });
    row.append('Resolution', select);
    get('settings-language').after(row);
  }
  const bestKey = prefix + ':best:' + version;
  let best;
  try {
    const prior = JSON.parse(localStorage.getItem(bestKey));
    if (Number.isFinite(prior?.score) && Math.abs(prior.score) <= Number.MAX_SAFE_INTEGER &&
      Number.isInteger(prior.digits) && prior.digits >= 0 && prior.digits <= 6 && typeof prior.unit === 'string' &&
      prior.unit.length <= 80 && typeof prior.lower === 'boolean') best = prior;
  } catch { /* No saved result. */ }
  let record;
  const format = score => score.score.toFixed(score.digits) + (score.unit ? ' ' + score.unit : '');
  const describe = result => ({ score: result.score, unit: label(result.unit), digits: result.digits, lower: result.lower });
  function finish(result) {
    record = undefined;
    if (result.score === null) return;
    if (best && best.lower === result.lower && (result.lower ? best.score <= result.score : best.score >= result.score)) return;
    best = describe(result);
    record = result;
    try { localStorage.setItem(bestKey, JSON.stringify(best)); } catch { /* Retain the best in memory. */ }
  }

  function show(started, result, state) {
    const title = label(options.title) || game.name;
    const line = label(options.subtitle);
    const heading = result ? label(result.title) : started ? state : title;
    const action = label(options.action) || 'Action';
    document.title = title + ' · Riffglass';
    if (caption) caption.textContent = title;
    view.dataset.mode = result ? 'result' : started ? 'paused' : 'title';
    get('game-heading').textContent = heading;
    get('game-heading').classList.toggle('long', heading.length > 11);
    get('game-subtitle').textContent = started ? title : line;
    get('game-summary').textContent = result ? label(result.detail) : get('instructions').textContent;
    get('menu-title').textContent = heading;
    get('menu-state').textContent = result?.score != null ? format(describe(result)) : '';
    get('game-heading').after(get('menu-state'));
    get('game-best').textContent = best ? ((result && result === record ? 'New personal best' : 'Personal best') + '   ' + format(best)) : '';
    play.textContent = result ? ui('restart', 'Restart') : started ? ui('continue', 'Continue') : label(options.play) || ui('play', 'Play');
    get('menu-restart').hidden = !started || Boolean(result);
    get('game-keys').querySelector('span').textContent = ui('controls', 'Controls');
    if (options.actionOnly) controls.setAttribute('aria-label', ui('controls', 'Controls'));
    controls.querySelector('[data-input=action]').textContent = action;
    expand.setAttribute('aria-label', ui('fullScreen', 'Full screen'));
    get('game-pause').setAttribute('aria-label', 'Pause');
    hints();
  }
  return {
    finish, show,
    readout(words) {
      if (!readout) return;
      if (readout.textContent === words.join('  ·  ')) return;
      // Keep each short HUD item (e.g. “491 pts”) together on a phone.
      const parts = [];
      for (const word of words) {
        if (parts.length) parts.push('  ·  ');
        const item = document.createElement('span');
        item.textContent = word;
        parts.push(item);
      }
      readout.replaceChildren(...parts);
    },
    size: cover => cover ? Math.max(1280, size) : size,
    play() { view.dataset.mode = 'playing'; },
  };
}
