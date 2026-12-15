// The dialog has its own working copy. A preview never mutates the editor,
// stored drafts, timeline or the undo stack.
export function modelDraft({ api, blocked, saved }) {
  const get = id => document.getElementById('brief-' + id);
  const dialog = document.getElementById('model-draft');
  const text = get('text');
  const angle = get('angle');
  const image = get('picture');
  const palette = get('palette');
  const source = get('source');
  const download = get('download');
  const confirm = get('confirm');
  const apply = get('apply');
  let entry, request, timer, preview, span, saving = false;

  function clearMedia() {
    if (image.src) URL.revokeObjectURL(image.src);
    if (download.href) URL.revokeObjectURL(download.href);
    image.removeAttribute('src');
    download.removeAttribute('href');
    download.hidden = image.hidden = true;
    source.value = '';
  }

  function review() {
    const reason = blocked(entry) || (preview?.draftSha256 === entry.expectedSha256 ? 'This source is already saved.' : '');
    get('access').textContent = saving ? 'Saving reviewed source…' : reason || 'After saving, use Controls to edit or undo in this tab.';
    apply.hidden = Boolean(reason);
    get('review').hidden = !preview || Boolean(reason);
    confirm.disabled = !preview || saving || Boolean(reason);
    apply.disabled = confirm.disabled || !confirm.checked;
  }

  function issue(problem) {
    span = problem?.span;
    get('find').hidden = !span;
    text.setAttribute('aria-invalid', String(problem?.code === 'RG448'));
    get('error').textContent = problem ? [problem.code, problem.message].filter(Boolean).join(' · ') : '';
  }

  function swatches(inventory) {
    if (palette.childElementCount) return;
    const groups = new Map();
    for (const { id, color, count, swatch } of inventory) {
      if (!groups.has(swatch)) groups.set(swatch, { color, labels: [] });
      groups.get(swatch).labels.push((count > 1 ? count + ' × ' : '') + id.replaceAll('_', ' '));
    }
    for (const [offset, { color, labels }] of groups) {
      const label = document.createElement('label');
      const input = document.createElement('input');
      input.type = 'color';
      input.value = color;
      label.append(input, labels.join(' + '));
      palette.append(label);
      input.addEventListener('input', () => {
        text.setRangeText(input.value, offset, offset + 7, 'preserve');
        schedule(150, true);
      });
    }
  }

  async function draw() {
    const controller = request = new AbortController();
    const { signal } = controller;
    const input = { ...entry, text: text.value };
    const frame = Number(angle.value);
    try {
      const draft = await api('brief_preview', { ...input, frame }, signal);
      if (signal.aborted || !dialog.open) return;
      const bytes = Uint8Array.from(atob(draft.png), c => c.charCodeAt(0));
      clearMedia();
      image.src = URL.createObjectURL(new Blob([bytes], { type: 'image/png' }));
      await image.decode();
      if (signal.aborted || !dialog.open) return;
      const count = draft.inventory.reduce((n, row) => n + row.count, 0);
      const placements = draft.inventory.filter(row => row.defaultSide).length;
      const scale = draft.height + ' m' + (draft.defaultHeight ? ' by default' : '');
      const parts = count + (count === 1 ? ' part' : ' parts');
      image.alt = 'Draft turntable, frame ' + frame + '. ' + draft.inventory.map(row => row.count + ' × ' + row.shape).join(', ');
      image.hidden = false;
      get('loading').hidden = true;
      get('summary').textContent = parts + ' · ' + scale + ' · ' + draft.frames + ' frames at ' + draft.fps + ' fps' +
        (placements ? ' · Placed above by default for ' + placements + (placements === 1 ? ' group' : ' groups') : '');
      angle.disabled = false;
      angle.max = draft.frames - 1;
      swatches(draft.inventory);
      source.value = draft.source;
      download.href = URL.createObjectURL(new Blob([draft.source], { type: 'text/plain;charset=utf-8' }));
      download.hidden = false;
      preview = { ...input, previewFingerprint: draft.fingerprint, draftSha256: draft.sha256 };
      review();
    } catch (problem) {
      if (signal.aborted || !dialog.open) return;
      clearMedia();
      get('loading').textContent = 'No preview';
      angle.disabled = true;
      issue(problem);
    }
  }

  function schedule(delay = 0, keepColors = false, seeking = false) {
    request?.abort();
    clearTimeout(timer);
    preview = undefined;
    confirm.checked = false;
    review();
    issue();
    if (!seeking) {
      clearMedia();
      angle.disabled = true;
      if (!keepColors) palette.replaceChildren();
      get('summary').textContent = '';
    }
    get('frame').textContent = 'Frame ' + angle.value;
    angle.setAttribute('aria-valuetext', 'Frame ' + angle.value);
    get('loading').hidden = false;
    get('loading').textContent = 'Drawing preview…';
    timer = setTimeout(draw, delay);
  }

  async function replace() {
    review();
    if (apply.disabled || preview.text !== text.value) return;
    saving = true;
    for (const field of [text, angle, get('reset'), get('close'), ...palette.querySelectorAll('input')]) field.disabled = true;
    review();
    try {
      const file = await api('source', { path: entry.path });
      const reason = blocked(entry);
      if (reason || file.sha256 !== entry.expectedSha256) {
        throw { code: 'RG411', message: reason || 'The entry file changed. Reload the project before replacing it.' };
      }
      const after = source.value;
      const change = await api('brief_apply', preview);
      dialog.close();
      await saved({ ...change, patch: { offset: 0, before: file.text, after } }, Number(angle.value));
    } catch (problem) {
      confirm.checked = false;
      if (problem.code === 'RG411' || problem.code === 'RG426') preview = undefined;
      issue(problem);
    } finally {
      saving = false;
      for (const field of [text, angle, get('reset'), get('close'), ...palette.querySelectorAll('input')]) field.disabled = false;
      review();
    }
  }

  text.addEventListener('input', () => schedule(320));
  angle.addEventListener('input', () => schedule(70, true, true));
  get('reset').addEventListener('click', () => {
    text.value = text.defaultValue;
    angle.value = angle.defaultValue;
    text.focus();
    schedule();
  });
  get('find').addEventListener('click', () => {
    text.focus();
    text.setSelectionRange(...span);
  });
  confirm.addEventListener('change', review);
  apply.addEventListener('click', replace);
  get('close').addEventListener('click', () => dialog.close());
  dialog.addEventListener('cancel', event => { if (saving) event.preventDefault(); });
  dialog.addEventListener('close', () => {
    if (dialog.open) return;
    clearTimeout(timer);
    request?.abort();
    clearMedia();
    palette.replaceChildren();
    if (!saving) document.getElementById('open-model-draft').focus({ preventScroll: true });
  });

  return snapshot => {
    if (saving || dialog.open) return;
    entry = snapshot;
    get('replace').textContent = 'Replace all of ' + entry.path + ' with this model and Film.';
    get('details').open = false;
    dialog.showModal();
    dialog.scrollTop = 0;
    schedule();
  };
}
