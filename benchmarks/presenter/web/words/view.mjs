// Serialized into the local editor by words.mjs. Avoid external dependencies
// and insert source, imported plans and transcript text only as data.
export function showEditor({ seed, audio, start }, wordModel) {
  const { words, duration, keys } = seed;
  const model = wordModel(seed);
  const $ = id => document.getElementById(id);
  const time = (ms, digits = 2) => (ms / 1000).toFixed(digits) + ' s';
  const percent = amount => Math.round(amount * 100) + '%';
  const x = t => 1000 * t / duration;
  const path = track => 'M' + track.map(([t, v]) => x(t) + ',' + (128 - 116 * v)).join('L');
  const clone = value => JSON.parse(JSON.stringify(value));
  const initial = start ?? model.initial();
  const undo = [], redo = [];
  let plan = initial, selected = 0, preview, dragging;
  let cursor = 0, sound, context, buffer, player, serial = 0;
  const bytes = Uint8Array.from(atob(audio), c => c.charCodeAt(0));
  const pcm = new DataView(bytes.buffer);
  const sample = (i, channel) => pcm.getInt16(4 * i + 2 * channel, true) / 32768;

  function notice(text, error = false) {
    $('status').textContent = text;
    $('status').classList.toggle('error', error);
    $('manual').hidden = true;
  }

  function button(parent, label, action) {
    const node = document.createElement('button');
    node.textContent = label;
    node.onclick = action;
    $(parent).append(node);
    return node;
  }

  const tokens = words.map(({ text }, i) => {
    const node = button('words', text, () => select(i));
    node.onkeydown = event => {
      const move = { ArrowLeft: i - 1, ArrowRight: i + 1, Home: 0, End: words.length - 1 };
      if (!Object.hasOwn(move, event.key)) return;
      event.preventDefault();
      const j = move[event.key];
      if (words[j]) { select(j); tokens[j].focus(); }
    };
    return node;
  });
  $('length').textContent = words.length + ' words · ' + time(duration);
  $('before').setAttribute('d', path(keys));
  let wave = '';
  for (let at = 0; at < 500; at++) {
    let peak = .02;
    for (let i = 480 * at; i < (at + 1) * 480; i++) {
      peak = Math.max(peak, Math.abs(sample(i, 0)), Math.abs(sample(i, 1)));
    }
    const h = Math.min(32, Math.sqrt(peak) * 38);
    wave += 'M' + (at * 2 + 1) + ',' + (173 - h) + 'v' + (2 * h);
  }
  $('wave').setAttribute('d', wave);

  function clock(t) {
    cursor = Math.round(t);
    $('seek').value = cursor;
    const readout = time(cursor, 3);
    $('seek').setAttribute('aria-valuetext', readout);
    $('time').textContent = readout;
    $('head').setAttribute('x1', x(cursor));
    $('head').setAttribute('x2', x(cursor));
    tokens.forEach((node, i) => node.classList.toggle('playing', words[i].start <= t && t < words[i].end));
  }
  function stop() {
    serial++;
    cancelAnimationFrame(player);
    if (sound) {
      sound.onended = null;
      sound.stop();
      sound.disconnect();
      sound = undefined;
    }
    $('play').textContent = 'Play';
  }
  async function listen(start, end) {
    stop();
    const token = serial;
    try {
      context ??= new AudioContext();
      await context.resume();
      if (token !== serial) return;
      if (!buffer) {
        buffer = context.createBuffer(2, pcm.byteLength / 4, 48000);
        for (let ch = 0; ch < 2; ch++) {
          const data = buffer.getChannelData(ch);
          for (let i = 0; i < data.length; i++) data[i] = sample(i, ch);
        }
      }
      sound = context.createBufferSource();
      sound.buffer = buffer;
      sound.connect(context.destination);
      sound.onended = () => { if (token === serial) { stop(); clock(end); } };
      const began = context.currentTime;
      sound.start(began, start / 1000, (end - start) / 1000);
      $('play').textContent = 'Pause';
      function step() {
        clock(Math.min(end, start + 1000 * (context.currentTime - began)));
        player = requestAnimationFrame(step);
      }
      step();
    } catch {
      stop();
      notice('Audio is unavailable in this browser. You can still edit and export.', true);
    }
  }
  $('play').onclick = () => sound ? stop() : listen(cursor >= duration ? 0 : cursor, duration);
  $('hear').onclick = () => listen(Math.max(0, words[selected].start - 170), Math.min(duration, words[selected].end + 200));
  $('seek').oninput = event => { stop(); clock(event.target.valueAsNumber); };
  document.addEventListener('visibilitychange', () => { if (document.hidden) stop(); });

  function select(i) {
    stop();
    selected = i;
    clock(words[i].start);
    refresh();
  }
  function refresh() {
    const focused = document.activeElement;
    preview = model.edit(plan);
    const word = words[selected];
    const [gain, offset] = plan.accents[selected];
    const { peak } = model.envelope(selected, offset);
    const original = percent(model.sample(keys, peak));
    const edited = percent(model.sample(preview.track, peak));
    $('name').textContent = word.text;
    $('position').textContent = (selected + 1) + ' of ' + words.length;
    $('bounds').textContent = time(word.start) + ' – ' + time(word.end);
    $('prev').disabled = selected === 0;
    $('next').disabled = selected === words.length - 1;
    tokens.forEach((node, i) => {
      node.setAttribute('aria-pressed', i === selected);
      node.classList.toggle('adjusted', plan.accents[i][0] !== 0);
      node.setAttribute('aria-label', (i + 1) + '. ' + words[i].text + (plan.accents[i][0] ? ', adjusted' : ''));
    });
    $('band').setAttribute('x', x(word.start));
    $('band').setAttribute('width', x(word.end - word.start));
    $('after').setAttribute('d', path(preview.track));
    $('gain').value = gain;
    $('offset').value = offset;
    $('offset').disabled = gain === 0;
    $('strength').textContent = gain ? (gain > 0 ? 'Lift ' : 'Soften ') + Math.abs(gain) + '%' : 'Original';
    $('shift').textContent = offset ? Math.abs(offset) + ' ms ' + (offset < 0 ? 'earlier' : 'later') : 'On word';
    $('gain').setAttribute('aria-valuetext', $('strength').textContent);
    $('offset').setAttribute('aria-valuetext', $('shift').textContent);
    $('effect').textContent = 'At ' + time(peak) + ', brow lift ' +
      (edited === original ? 'stays at ' + original : 'changes from ' + original + ' to ' + edited) + '.';
    $('include').checked = plan.captions;
    $('groups').replaceChildren();
    preview.cues.forEach(({ text, start, end, first, last }) => {
      const node = button('groups', text, () => {
        select(first);
        tokens[first].focus();
      });
      const clock = document.createElement('span');
      clock.textContent = time(start) + ' – ' + time(end);
      node.prepend(clock);
      node.setAttribute('aria-pressed', first <= selected && selected <= last);
    });
    $('split').disabled = selected === words.length - 1;
    $('split').textContent = $('split').disabled ? 'Last word of the line' :
      (plan.cuts[selected] ? 'Join groups after “' : 'Split after “') + word.text + '”';
    const accents = plan.accents.filter(([n]) => n).length;
    const cues = plan.captions ? preview.cues.length : 0;
    $('changes').textContent = accents + ' brow accent' + (accents === 1 ? '' : 's') + ' · ' +
      cues + ' caption' + (cues === 1 ? '' : 's');
    $('reset').disabled = JSON.stringify(plan) === JSON.stringify(initial);
    $('undo').disabled = !undo.length;
    $('redo').disabled = !redo.length;
    // Disabling the focused button would otherwise drop focus to the document.
    if (focused?.disabled) {
      const alternate = { prev: 'next', next: 'prev', undo: 'redo', redo: 'undo', reset: 'undo' }[focused.id];
      if (alternate) $(alternate).focus();
    }
  }

  function apply(next, group) {
    if (JSON.stringify(plan) === JSON.stringify(next)) return;
    try { model.edit(next); } catch (error) { notice(error.message, true); refresh(); return; }
    if (!group || group !== dragging) undo.push(plan);
    if (undo.length > 100) undo.shift();
    dragging = group;
    redo.length = 0;
    plan = next;
    notice('');
    refresh();
  }
  function restore(from, to) {
    if (!from.length) return;
    to.push(plan);
    plan = from.pop();
    dragging = undefined;
    notice('');
    refresh();
  }
  $('undo').onclick = () => restore(undo, redo);
  $('redo').onclick = () => restore(redo, undo);
  $('reset').onclick = () => apply(initial);
  $('prev').onclick = () => select(selected - 1);
  $('next').onclick = () => select(selected + 1);
  function accent(amount, offset, group) {
    const next = clone(plan);
    next.accents[selected] = [amount, amount ? offset : 0];
    apply(next, group);
  }
  for (const id of ['gain', 'offset']) {
    $(id).oninput = () => accent($('gain').valueAsNumber, $('offset').valueAsNumber, id);
    $(id).onchange = () => { dragging = undefined; };
  }
  $('low').onclick = () => accent(-30, plan.accents[selected][1]);
  $('flat').onclick = () => accent(0, 0);
  $('high').onclick = () => accent(30, plan.accents[selected][1]);
  $('include').onchange = () => apply({ ...plan, captions: $('include').checked });
  $('split').onclick = () => {
    const next = clone(plan);
    next.captions = true;
    next.cuts[selected] = !next.cuts[selected];
    apply(next);
  };

  $('open').onclick = () => $('file').click();
  $('file').onchange = async event => {
    const file = event.target.files[0];
    event.target.value = '';
    if (!file) return;
    try {
      if (file.size > 524288) throw Error('Choose a .rg download from this line.');
      const next = model.reopen(await file.text());
      stop();
      apply(next);
      notice('Reopened the edit for this line.');
    } catch (error) { notice(error.message, true); }
  };
  $('copy').onclick = async () => {
    const source = preview.source;
    try {
      await navigator.clipboard.writeText(source);
      notice('Copied the complete source.');
    } catch {
      notice('Copy the selected source with Ctrl+C or ⌘C.');
      $('manual').hidden = false;
      $('manual').value = source;
      $('manual').focus();
      $('manual').select();
    }
  };
  $('save').onclick = () => {
    const link = document.createElement('a');
    link.download = 'performance.rg';
    link.href = URL.createObjectURL(new Blob([preview.source], { type: 'text/plain;charset=utf-8' }));
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
    notice('Use performance.rg as main.rg in a copy of the original project.');
  };
  clock(0);
  refresh();
}
