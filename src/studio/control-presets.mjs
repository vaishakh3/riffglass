// Shared by Studio and the static playground. The DOM stores only option
// indexes. Typed values, including false, zero and empty text, stay in data.
export function controlPresets(parent, { label, aliases, choices, readOnly }, choose) {
  const create = tag => parent.ownerDocument.createElement(tag);
  let picker;
  if (choices?.length) {
    const row = create('label');
    row.className = 'control-preset';
    row.textContent = 'Preset';
    picker = create('select');
    picker.setAttribute('aria-label', 'Preset for ' + label);
    picker.disabled = Boolean(readOnly);
    const custom = create('option');
    custom.textContent = 'Custom';
    custom.disabled = true;
    custom.value = '';
    picker.append(custom);
    for (const [index, choice] of choices.entries()) {
      const option = create('option');
      option.dir = 'auto';
      option.value = String(index);
      option.textContent = choice.label;
      picker.append(option);
    }
    picker.addEventListener('change', () => {
      const choice = choices[picker.selectedIndex - 1];
      if (choice && !picker.disabled) choose(choice.value);
    });
    row.append(picker);
    parent.append(row);
  }

  if (aliases?.length) {
    const hints = create('details');
    hints.className = 'control-aliases';
    const title = create('summary');
    title.textContent = 'Aliases (' + aliases.length + ')';
    title.setAttribute('aria-label', 'Aliases for ' + label);
    hints.append(title);
    for (const name of aliases) {
      const alias = create('bdi');
      alias.textContent = name;
      hints.append(alias);
    }
    parent.append(hints);
  }

  if (picker) return value => {
    // Distinct labels may select the same value. Keep the chosen label.
    if (choices[picker.selectedIndex - 1]?.value === value) return;
    picker.selectedIndex = 1 + choices.findIndex(choice => choice.value === value);
  };
}
