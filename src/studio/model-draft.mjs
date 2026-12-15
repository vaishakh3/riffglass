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
  const planLink = get('plan');
  const paint = get('paint');
  const confirm = get('confirm');
  const apply = get('apply');
  let entry, request, timer, preview, span, saving = false;

  function clearMedia() {
    if (image.src) URL.revokeObjectURL(image.src);
    if (download.href) URL.revokeObjectURL(download.href);
    if (planLink.href) URL.revokeObjectURL(planLink.href);
    image.removeAttribute('src');
    download.removeAttribute('href');
    planLink.removeAttribute('href');
    planLink.hidden = download.hidden = image.hidden = true;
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
    const repaint = Number.isInteger(problem?.repaint);
    span = problem?.span && (!repaint || problem.repaint === kept.length) ? [repaint ? paint : text, ...problem.span] : undefined;
    get('find').hidden = !span;
    get('find').textContent = repaint ? 'Show in color request' : 'Show in parts list';
    text.setAttribute('aria-invalid', String(!repaint && problem?.code === 'RG448'));
    paint.setAttribute('aria-invalid', String(repaint));
    get('error').textContent = problem ? [problem.code, problem.message].filter(Boolean).join(' · ') : '';
  }

  const kept = [];
  const commands = () => paint.value.trim() ? [...kept, paint.value] : [...kept];
  let swatchId;
  const colors = new Map();

  get('keep').title = 'Keep this color in the draft and repaint another group';

  function repaintControls(changes = []) {
    const pending = Boolean(paint.value.trim());
    const active = pending || kept.length > 0;
    get('undo').hidden = !active;
    get('keep').hidden = !pending;
    get('keep').disabled = saving || !preview || kept.length >= 11;
    get('guidance').textContent = !active ? '' : kept.length >= 11 && pending ?
      '12 changes reached. Undo a color before adding another.' :
      'These colors override the parts list. Editing the list clears them.' + (pending ? ' Keep the change to edit another group.' : '');
    get('changes').replaceChildren(...changes.map(({ id, before, after }) => {
      const row = document.createElement('li');
      row.textContent = id + ' · ' + before + ' → ' + after;
      return row;
    }));
    // While typing, never let a swatch overwrite a pending instruction.
    // Its own picker can continue dragging without losing focus.
    for (const [id, field] of colors) field.disabled = saving || (pending && id !== swatchId);
  }

  function swatches({ inventory, plan, changes }) {
    const shared = new Set();
    const seen = new Set();
    for (const { swatch } of inventory) {
      if (seen.has(swatch)) shared.add(swatch);
      seen.add(swatch);
    }
    for (const { id, count, swatch } of inventory) {
      if (!colors.has(id)) {
        const label = document.createElement('label');
        const input = document.createElement('input');
        input.type = 'color';
        label.append(input, (count > 1 ? count + ' × ' : '') + id);
        palette.append(label);
        colors.set(id, input);
        input.addEventListener('input', () => {
          if (shared.has(swatch) || kept.length || paint.value.trim()) {
            swatchId = id;
            paint.value = 'Repaint id ' + id + ' ' + input.value;
          } else text.setRangeText(input.value, swatch, swatch + 7, 'preserve');
          schedule(150, true);
        });
      }
      colors.get(id).value = plan.parts.find(part => part.id === id).color;
    }
    repaintControls(changes);
  }

  async function draw() {
    const controller = request = new AbortController();
    const { signal } = controller;
    const repaints = commands();
    const input = { ...entry, text: text.value, ...(repaints.length && { repaints }) };
    const frame = Number(angle.value);
    try {
      if (new TextEncoder().encode(repaints.join('')).length > 8192) {
        throw { code: 'RG448', repaint: kept.length, message: 'Keep all color requests within 8,192 UTF-8 bytes.' };
      }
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
      source.value = draft.source;
      download.href = URL.createObjectURL(new Blob([draft.source], { type: 'text/plain;charset=utf-8' }));
      planLink.href = URL.createObjectURL(new Blob([JSON.stringify(draft.plan, null, 2) + '\n'], { type: 'application/json' }));
      planLink.hidden = download.hidden = false;
      preview = { ...input, previewFingerprint: draft.fingerprint, draftSha256: draft.sha256,
        ...(draft.repaintToken && { repaintToken: draft.repaintToken }) };
      swatches(draft);
      palette.hidden = false;
      review();
    } catch (problem) {
      if (signal.aborted || !dialog.open) return;
      clearMedia();
      get('loading').textContent = 'No preview';
      angle.disabled = true;
      palette.hidden = true;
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
      if (!keepColors) {
        colors.clear();
        palette.replaceChildren();
      }
      get('summary').textContent = '';
      repaintControls();
    } else get('keep').disabled = true;
    get('frame').textContent = 'Frame ' + angle.value;
    angle.setAttribute('aria-valuetext', 'Frame ' + angle.value);
    get('loading').hidden = false;
    get('loading').textContent = 'Drawing preview…';
    timer = setTimeout(draw, delay);
  }

  async function replace() {
    review();
    if (apply.disabled || preview.text !== text.value ||
        JSON.stringify(preview.repaints ?? []) !== JSON.stringify(commands())) return;
    saving = true;
    const fields = [text, paint, angle, get('reset'), get('close'), get('keep'), get('undo'), ...colors.values()];
    const enabled = fields.filter(field => !field.disabled);
    for (const field of enabled) field.disabled = true;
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
      for (const field of enabled) field.disabled = false;
      review();
    }
  }

  function resetColors() {
    kept.length = 0;
    paint.value = '';
    swatchId = undefined;
  }

  text.addEventListener('input', () => {
    resetColors();
    schedule(320);
  });
  paint.addEventListener('input', () => {
    swatchId = undefined;
    schedule(320, true);
  });
  get('keep').addEventListener('click', () => {
    if (!preview || !paint.value.trim() || kept.length >= 11) return;
    kept.push(paint.value);
    paint.value = '';
    swatchId = undefined;
    paint.focus();
    schedule(0, true);
  });
  get('undo').addEventListener('click', () => {
    if (!paint.value.trim()) kept.pop();
    paint.value = '';
    swatchId = undefined;
    paint.focus();
    schedule();
  });
  angle.addEventListener('input', () => schedule(70, true, true));
  get('reset').addEventListener('click', () => {
    resetColors();
    text.value = text.defaultValue;
    angle.value = angle.defaultValue;
    text.focus();
    schedule();
  });
  get('find').addEventListener('click', () => {
    const [field, start, end] = span;
    field.focus();
    field.setSelectionRange(start, end);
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
    colors.clear();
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
