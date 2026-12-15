// IDs, values and limits come from the installed workshop. The browser
// supplies presentation and sends one bounded set of simple arguments.
const icons = {
  ArcLamp: 'M4 21h11m-6 0V6l9-3 1 3-5 2m0 0-3 5 9-3-5-2M9 8h4',
  DeskFan: 'M12 17v4m-6 0h12M20 9.5a8 8 0 1 1-16 0 8 8 0 1 1 16 0M12 10c-2-3-1-6 1-5s2 3-1 5-6 1-5-1 3-2 5 1 1 6-1 5-2-3 1-5 6-1 5 1-3 2-5-1Z',
  FlatFile: 'M3 4h18v16H3ZM3 12h18M10 8h4m-4 8h4M5 20v2m14-2v2',
  Sketchbook: 'M6 3h13v18H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM8 3v18m4-13h4m-4 4h3m0 6v4',
  CedarPencil: 'M3 21l2-6L17 3a2 2 0 0 1 3 0l1 1a2 2 0 0 1 0 3L9 19ZM5 15l4 4m-5 0 1 1M15 5l4 4',
  PencilCup: 'M5 10h14l-2 11H7ZM8 10 6 4l2-2 3 8m2 0V2h2v8m1 0 3-5 2 1-2 4M7 14h10',
  DeskPlant: 'M5 13h14l-2 8H7ZM12 13C12 6 8 5 3 5c0 4 3 7 9 7Zm0-3c0-5 4-8 9-8 0 5-3 8-9 8Z',
};

const titles = {
  ArcLamp: { height: 'Hinge height', color: 'Enamel', glow: 'Glow' },
  DeskFan: { height: 'Pivot height', phase: 'Blade angle', vane: 'Blade color', color: 'Stand' },
  DeskPlant: { pot: 'Pot color' },
  FlatFile: { open: 'Top drawer', ink: 'Label ink', color: 'Cabinet' },
  Sketchbook: { color: 'Cover', print: 'Stamp' },
  CedarPencil: { color: 'Lacquer', core: 'Lead', tail: 'End cap' },
  PencilCup: { color: 'Glaze', count: 'Pencils', seed: 'Layout seed', grouped: 'Group pencils' },
};
const hex = /^#[\da-f]{6}$/i;
const title = name => name.replace(/([a-z])([A-Z])/g, '$1 $2');
const make = (tag, values) => Object.assign(document.createElement(tag), values);

function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(svg.namespaceURI, 'path');
  path.setAttribute('d', icons[name] ?? 'M4 4h16v16H4Z');
  svg.append(path);
  return svg;
}

function field(recipe, { name, type, value, unit, bounds, preset }) {
  const id = 'recipe-' + name;
  const label = titles[recipe]?.[name] ?? (name === 'fine' ? 'Fine detail' : name[0].toUpperCase() + name.slice(1));
  const caption = make('label', { textContent: label, htmlFor: id });
  const input = make('input', { id });
  const element = make('div', { className: 'recipe-field' });
  element.append(caption, input);
  const invalid = message => { throw { message, parameter: 'parts[0].args.' + name }; };
  let read;
  if (type === 'Bool') {
    element.classList.add('recipe-flag');
    input.type = 'checkbox';
    input.checked = value;
    read = () => input.checked;
  } else if (type === 'String') {
    const picker = make('input', { type: 'color', value: preset ?? value });
    picker.setAttribute('aria-label', 'Pick ' + label.toLowerCase().replace(/ color$/, '') + ' color');
    Object.assign(input, { value: preset ?? value, maxLength: 64, spellcheck: false, autocomplete: 'off', autocapitalize: 'off' });
    input.addEventListener('input', () => {
      picker.hidden = !hex.test(input.value);
      if (!picker.hidden) picker.value = input.value;
    });
    picker.addEventListener('input', () => { input.value = picker.value; });
    element.append(picker);
    read = () => {
      if (!hex.test(input.value)) invalid(label + ' needs a six-digit #RRGGBB color.');
      return input.value;
    };
  } else {
    // Workshop lengths use metres. Keep the native millimetre step exact
    // and convert only at the input boundary.
    const scale = unit === 'm' ? 1000 : 1;
    const display = x => Number((x * scale).toFixed(6));
    const [min, max, step] = bounds.map(display);
    const units = unit === 'm' ? ' mm' : unit === 'deg' ? '°' : '';
    const range = min + '–' + max + units;
    const native = { min, max, step, value: display(value) };
    Object.assign(input, { type: 'number', ...native, title: range });
    if (units) caption.append(make('span', { textContent: units }));
    const hint = make('span', { id: id + '-limits', textContent: range, className: 'sr-only' });
    input.setAttribute('aria-describedby', hint.id);
    element.append(hint);
    if (max <= 1000) {
      const slider = make('input', { type: 'range', ...native });
      slider.setAttribute('aria-label', label + ' slider');
      const sync = () => {
        if (input.value !== '' && input.validity.valid) slider.value = input.value;
        slider.setAttribute('aria-valuetext', slider.value + units);
      };
      slider.addEventListener('input', () => { input.value = slider.value; sync(); });
      input.addEventListener('input', sync);
      sync();
      element.append(slider);
    }
    read = () => {
      const number = input.valueAsNumber;
      if (!Number.isFinite(number) || number < min || number > max) invalid(label + ' must be in the range ' + range + '.');
      if (!input.validity.valid) invalid(label + ' uses steps of ' + step + units + '.');
      return number / scale;
    };
  }
  if (preset === undefined) return { name, element, input, read };

  // Keep a custom swatch while switching finishes. Only send it when enabled.
  const group = make('div', { className: 'recipe-finish' });
  const custom = make('input', { type: 'checkbox', id: id + '-custom' });
  const enable = make('label', { htmlFor: custom.id, textContent: 'Custom glaze' });
  const toggle = make('div', { className: 'recipe-field recipe-flag' });
  const hint = make('p', { id: id + '-native', textContent: 'Original finish · Indigo and terracotta' });
  toggle.append(enable, custom);
  custom.setAttribute('aria-describedby', hint.id);
  element.hidden = true;
  custom.addEventListener('input', () => {
    element.hidden = !custom.checked;
    hint.hidden = custom.checked;
  });
  group.append(toggle, hint, element);
  return { name, element: group, input, read: () => custom.checked ? read() : undefined };
}

export function recipeDialog({ api, schedule, adjust }) {
  const get = id => document.getElementById('recipe-' + id);
  const mode = get('mode');
  const fields = get('fields');
  const options = get('options');
  const saved = new Map();
  const error = make('p', { id: 'recipe-error' });
  error.setAttribute('role', 'alert');
  let catalogue, current;

  function choose(item, reset = false) {
    current = item;
    get('name').textContent = title(item.name);
    if (!saved.has(item.name) || reset) {
      saved.set(item.name, item.params.map(param => field(item.name, param)));
    }
    fields.replaceChildren(...saved.get(item.name).map(control => control.element));
    for (const button of options.children) {
      button.setAttribute('aria-pressed', String(button.dataset.name === item.name));
    }
  }

  function build(items) {
    catalogue = items;
    options.replaceChildren(...items.map(item => {
      const button = make('button', { type: 'button' });
      button.dataset.name = item.name;
      button.append(icon(item.name), title(item.name));
      button.addEventListener('click', () => {
        if (current === item) return;
        choose(item);
        schedule();
      });
      return button;
    }));
    choose(items[0]);
    get('settings').hidden = false;
  }

  async function load(signal) {
    if (catalogue) return;
    get('retry').hidden = true;
    try {
      const items = await api('recipes', {}, signal);
      if (!signal.aborted) build(items);
    } catch (problem) {
      if (!signal.aborted) get('retry').hidden = false;
      throw problem;
    }
  }

  function read() {
    const args = {};
    for (const field of saved.get(current.name)) {
      const value = field.read();
      if (value !== undefined) args[field.name] = value;
    }
    return { recipe: current.name, args };
  }

  function issue(problem, message) {
    const controls = saved.get(current?.name) ?? [];
    const invalid = controls.find(field => problem?.parameter === 'parts[0].args.' + field.name);
    for (const field of controls) {
      field.input.setAttribute('aria-invalid', String(field === invalid));
      field.input.removeAttribute('aria-errormessage');
    }
    error.remove();
    if (!invalid) return false;
    invalid.input.setAttribute('aria-errormessage', error.id);
    invalid.element.after(error);
    error.textContent = message;
    if (document.activeElement === invalid.input) error.scrollIntoView({ block: 'nearest' });
    return true;
  }

  function switchMode() {
    get('panel').hidden = !mode.checked;
    document.getElementById('brief-parts').hidden = mode.checked;
    schedule();
  }

  mode.addEventListener('change', switchMode);
  document.getElementById('brief-mode').addEventListener('change', switchMode);
  get('retry').addEventListener('click', () => schedule());
  get('reset').addEventListener('click', () => { choose(current, true); schedule(); });
  fields.addEventListener('input', event => adjust(event.target.type === 'checkbox' ? 0 : 220));

  return { active: () => mode.checked, load, read, issue, title };
}
