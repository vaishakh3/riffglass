// Construct once per trusted SDK sheet, before reading any request. Only
// names and the offered types enter GBNF. Always recheck the parsed choice
// with proposeControl on this sheet's revision before accepting an edit.
const lengths = new Set(['width', 'height', 'depth', 'radius', 'x', 'y', 'z']);
const partKey = /^[A-Za-z_][\w-]{0,63}(?:\/[A-Za-z_][\w-]{0,63})*$/;
const controlId = /^[A-Za-z0-9_./-]+\.rg#[A-Za-z_]\w*$/;
const literal = name => JSON.stringify(JSON.stringify(name));
const alternatives = items => items.length === 1 ? items[0] : '(' + items.join(' | ') + ')';

// At most 64 characters in a measurement, counting sign, point, space and
// unit. Cap whitespace too. No numeric constants or offered ranges copied.
const measure = [
  'length ::= "\\"" [+-]? amount | "\\"by\\"" comma "\\"" [+-] amount',
  'amount ::= ([0-9]{1,20} ("." fraction)? | "." fraction) " "? ("m" | "cm" | "mm") "\\""',
  'fraction ::= [0-9]{1,39}',
].join('\n');
const number = 'number ::= "-"? ("0" | [1-9] [0-9]{0,19}) ("." [0-9]{1,39})? ([eE] [+-]? [0-9]{1,2})?';
const color = 'color ::= "\\"#" [0-9a-fA-F]{6} "\\""';

function rows(sheet, columns) {
  if (!Array.isArray(sheet?.columns) || sheet.columns.length !== columns.length ||
    !columns.every((name, i) => sheet.columns[i] === name) || !Array.isArray(sheet.rows)) {
    throw new TypeError('Expected an SDK sheet');
  }
  if (sheet.rows.length > 48) throw new RangeError('Expected at most 48 sheet rows');
  for (const row of sheet.rows) {
    if (!Array.isArray(row) || row.length !== columns.length) throw new TypeError('Unexpected sheet row');
  }
  return sheet.rows;
}

function grammar(choices, rules) {
  if (!choices.length) return 'root ::= "null"';
  const text = [
    'root ::= "null" | "[" ws choice ws "]"',
    'choice ::= ' + choices.join(' | '),
    'comma ::= ws "," ws',
    'ws ::= [ \\t\\r\\n]{0,4}',
    ...rules,
  ].join('\n');
  // Every allowed character is ASCII, so code units equal UTF-8 bytes.
  if (text.length > 8192) throw new RangeError('Grammar exceeds 8 KiB');
  return text;
}

export function partGrammar(sheet) {
  const offered = rows(sheet, ['part', 'field', 'value', 'range', 'also']);
  if (sheet.unit !== 'm') throw new TypeError('Expected a part sheet in metres');
  const parts = new Map(), rules = new Set();
  for (const [part, field] of offered) {
    if (typeof part !== 'string' || part.length > 128 || !partKey.test(part) ||
        !(lengths.has(field) || field === 'color')) throw new TypeError('Unsupported part or field');
    if (!parts.has(part)) parts.set(part, new Set());
    const fields = parts.get(part);
    if (fields.has(field)) throw new TypeError('Duplicate part field');
    fields.add(field);
    if (field === 'radius') fields.add('diameter');
  }
  const choices = [];
  for (const [part, fields] of parts) {
    const options = [];
    if (fields.delete('color')) {
      rules.add(color);
      options.push(literal('color') + ' comma color');
    }
    if (fields.size) {
      rules.add(measure);
      options.push(alternatives([...fields].map(literal)) + ' comma length');
    }
    choices.push(literal(part) + ' comma ' + alternatives(options));
  }
  return grammar(choices, rules);
}

// Control sheets in the field trial contain only lengths and hex colors.
// An optional binding column is ignored, so annotations cannot affect GBNF.
export function controlGrammar(sheet) {
  const columns = ['id', 'type', 'value', 'options?'];
  if (sheet?.columns?.length === 5) columns.push('binding');
  const choices = [], rules = new Set(), ids = new Set();
  for (const [id, type, , options] of rows(sheet, columns)) {
    if (typeof id !== 'string' || id.length > 160 || !controlId.test(id) || ids.has(id)) {
      throw new TypeError('Unsupported or duplicate control ID');
    }
    ids.add(id);
    const length = type === 'Length' && options?.unit === 'm';
    const hex = type === 'String' && options?.format === 'hex6';
    if ((!length && !hex) || options.readOnly) throw new TypeError('Expected editable lengths or hex colors');
    rules.add(length ? number : color);
    choices.push(literal(id) + ' comma ' + (length ? 'number' : 'color'));
  }
  return grammar(choices, rules);
}
