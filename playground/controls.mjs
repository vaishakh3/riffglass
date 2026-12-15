// Edits always target the exact literal ranges from the last successful
// compiler response. No source parsing, eval or markup from a shared link.
import { controlPresets } from '../src/studio/control-presets.mjs';
import { applyControlPatch, controlPatch } from '../src/control-value.mjs';

export function literalEdits(read, write) {
  let controls = [], inputs = new Map(), continuous;
  const back = [], ahead = [];
  function reset() {
    controls = [];
    inputs.clear();
    continuous = undefined;
    back.length = ahead.length = 0;
  }
  function requireCurrent() {
    for (const [file, text] of inputs) {
      if (read(file) !== text) throw Error('The source changed. Wait for the new preview.');
    }
  }
  function bind(declarations) {
    controls = structuredClone(declarations);
    inputs = new Map(controls.map(({ control }) => [control.location.file, read(control.location.file)]));
  }
  function patch(id, value, replacement) {
    requireCurrent();
    const declaration = controls.find(d => d.id === id);
    if (!declaration) throw Error('This setting no longer belongs to the preview.');
    const { control } = declaration;
    const { file, line, column } = control.location;
    const text = inputs.get(file);
    if (typeof text !== 'string') throw Error('The source file is no longer available.');
    const change = controlPatch(text, declaration, value);
    if (replacement !== undefined) change.after = replacement;
    if (change.before === change.after) return;
    const updated = applyControlPatch(text, change);
    write(file, updated);
    inputs.set(file, updated);
    // A new literal may be longer, even while the worker is still rendering.
    // Strings serialize to one JSON line so only later columns can move.
    const delta = change.after.length - change.before.length;
    for (const other of controls) {
      const at = other.control.location;
      if (at.file === file && at.line === line && at.column > column) at.column += delta;
    }
    const previous = control.value;
    control.value = value;
    control.location.length = change.after.length;
    return { id, previous, value, before: change.before, after: change.after };
  }
  return {
    bind, reset,
    get canUndo() { return back.length > 0; },
    get canRedo() { return ahead.length > 0; },
    get controls() { return controls; },
    finish() { continuous = undefined; },
    edit(id, value, drag = false) {
      if (typeof value === 'string' && value.length > 4096) throw Error('Control text is limited to 4096 characters.');
      const change = patch(id, value);
      if (!change) return;
      if (drag && continuous === id) {
        const last = back.at(-1);
        last.after = change.after;
        last.value = value;
        if (last.after === last.before) {
          back.pop();
          continuous = undefined;
        }
      } else {
        back.push(change);
        if (back.length > 50) back.shift();
        continuous = drag ? id : undefined;
      }
      ahead.length = 0;
    },
    history(redo) {
      const from = redo ? ahead : back;
      const last = from.at(-1);
      if (!last) return;
      continuous = undefined;
      patch(last.id, redo ? last.value : last.previous, redo ? last.after : last.before);
      (redo ? back : ahead).push(from.pop());
    },
    jump(id) {
      requireCurrent();
      const item = controls.find(d => d.id === id);
      if (item) return controlPatch(inputs.get(item.control.location.file), item, item.control.value);
    },
  };
}

const element = (name, data = {}) => Object.assign(document.createElement(name), data);
const color = value => /^#[a-f0-9]{6}$/i.test(value);

export function liveControls({ read, write, reveal }) {
  const edits = literalEdits(read, write);
  const $ = id => document.getElementById(id);
  const [panel, fields, undo, redo, note] = ['controls', 'fields', 'undo', 'redo', 'control-note'].map($);
  let layout, rows = [], hint = '';
  function mark(message = '') {
    note.textContent = message || hint;
    undo.disabled = !edits.canUndo;
    redo.disabled = !edits.canRedo;
  }
  function suspend() {
    if (fields.inert || panel.hidden) return;
    layout = undefined;
    edits.reset();
    fields.inert = true;
    hint = '';
    mark('Controls will return when the source compiles.');
  }
  function reset() {
    edits.reset();
    layout = undefined;
    rows = [];
    fields.replaceChildren();
    panel.hidden = true;
    hint = '';
    mark();
  }
  function update(keepFocus = false) {
    edits.controls.forEach(({ control }, i) => rows[i](control.value, keepFocus));
    mark();
  }
  function history(redo) {
    try {
      edits.history(redo);
      update();
    } catch (error) { mark(error.message); }
  }
  undo.addEventListener('click', () => history(false));
  redo.addEventListener('click', () => history(true));

  function field({ id, control }, i) {
    const { label, description, kind, unit, location } = control;
    const number = kind === 'number', toggle = kind === 'boolean';
    // Open text presets may mix color-looking and ordinary string values.
    const paint = control.format === 'hex6' || (!control.choices && kind === 'string' && color(control.value));
    const row = element('div', { className: 'setting' });
    const head = element('div', { className: 'setting-head' });
    const name = 'setting-' + i;
    const jump = element('button', { type: 'button', className: 'line', textContent: 'L' + location.line,
      title: location.file + ' · Line ' + location.line });
    jump.setAttribute('aria-label', 'Show ' + label + ' in ' + location.file + ' at line ' + location.line);
    jump.addEventListener('click', () => {
      try {
        const patch = edits.jump(id);
        if (patch) reveal(location.file, patch.offset, patch.before.length);
      } catch (error) { mark(error.message); }
    });
    head.append(element('label', { htmlFor: name, textContent: label }), jump);
    const editor = element('div', { className: 'setting-input' });
    const input = kind === 'string' && !paint
      ? element('textarea', { rows: 1, maxLength: 4096, spellcheck: false })
      : element('input', { type: number ? 'number' : toggle ? 'checkbox' : 'text' });
    input.id = name;
    if (number) Object.assign(input, { min: control.min, max: control.max, step: 'any' });
    if (paint) Object.assign(input, { maxLength: 7, spellcheck: false });
    const restore = () => {
      const current = edits.controls[i];
      if (current?.id === id) refresh(current.control.value);
    };
    function apply(value, drag) {
      try {
        edits.edit(id, value, drag);
        refresh(value);
        mark();
      } catch (error) {
        restore();
        mark(error.message);
      }
    }
    let quick;
    if (number || paint) {
      quick = number ? element('input', { type: 'range', min: control.min, max: control.max, step: control.step })
        : element('input', { type: 'color' });
      quick.setAttribute('aria-label', label + (number ? ' slider' : ' color picker'));
      quick.addEventListener('input', () => apply(number ? quick.valueAsNumber : quick.value, true));
      // Some browsers omit change on a cancelled gesture.
      quick.addEventListener('pointerdown', () => edits.finish());
      quick.addEventListener('change', () => edits.finish());
      quick.addEventListener('blur', () => edits.finish());
      editor.append(quick);
    }
    const read = () => number ? input.valueAsNumber : toggle ? input.checked : input.value;
    input.addEventListener('change', () => {
      // Removing a focused field can dispatch a final native change.
      if (edits.controls[i]?.id !== id) return;
      if (paint && !color(input.value)) {
        restore();
        return mark('Use six hexadecimal digits after # for ' + label + '.');
      }
      apply(read());
    });
    input.addEventListener('keydown', event => {
      if (event.key === 'Escape') { restore(); mark(); }
      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && !toggle) {
        event.preventDefault();
        input.dispatchEvent(new Event('change'));
      }
    });
    editor.append(input);
    if (unit) editor.append(element('span', { className: 'unit', textContent: unit }));
    row.append(head, editor);
    const syncPreset = controlPresets(row, control, value => {
      if (edits.controls[i]?.id === id) apply(value);
    });
    if (syncPreset) input.addEventListener('input', () => syncPreset(read()));
    if (description) {
      const help = element('span', { id: name + '-help', className: 'setting-help',
        textContent: description + (input.tagName === 'TEXTAREA' ? ' Esc cancels.' : '') });
      input.setAttribute('aria-describedby', help.id);
      quick?.setAttribute('aria-describedby', help.id);
      row.append(help);
    }
    fields.append(row);
    function refresh(value, keepFocus) {
      if (quick) {
        if (quick.value !== String(value)) quick.value = value;
        if (number) quick.setAttribute('aria-valuetext', value + unit);
      }
      const typing = keepFocus && input === document.activeElement;
      syncPreset?.(typing ? read() : value);
      if (typing) return;
      if (toggle) input.checked = value;
      else if (input.value !== String(value)) input.value = value;
    }
    return refresh;
  }
  return { reset, suspend,
    show({ controls = [], controlCount = 0 }) {
      if (!controls.length) return reset();
      // Entering #112233 in a caption keeps that field editable as text.
      // Re-detect pickers after a direct source or target change.
      const signature = JSON.stringify(controls.map(({ id, type, control: c }) => [id, type, c.location.file,
        c.location.line, c.label, c.description, c.unit, c.min, c.max, c.step, c.format, c.aliases, c.choices]));
      if (layout !== signature) {
        reset();
        layout = signature;
        rows = controls.map(field);
      }
      edits.bind(controls);
      fields.inert = false;
      panel.hidden = false;
      hint = controlCount > controls.length ? 'Showing the first ' + controls.length + ' settings. Edit the rest in source.' : '';
      update(true);
    },
  };
}
