// A small, optional input surface for models and tools. The output is normal
// source with no dependency on this module. All geometry stays in the engine.
import { Diagnostic } from './diagnostic.mjs';
import { recipe, recipeNames, recipeSource } from './recipes.mjs';

function issue(path, message) {
  throw new Diagnostic('RG446', `${path} ${message}`, undefined, [], { kind: 'model-plan', parameter: path });
}

function record(value, path, keys) {
  if (value === null || typeof value !== 'object' || Array.isArray(value) ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(value))) issue(path, 'must be an object.');
  for (const key of Object.keys(value)) {
    if (!keys.includes(key)) issue(path, `has an unknown field. Use ${keys.join(', ')}.`);
  }
}

function number(value, path, min, max) {
  if (!Number.isFinite(value) || value < min || value > max) issue(path, `must be a number from ${min} to ${max}.`);
  // Never silently change an authored dimension, even at the lower limit.
  if (Number(value.toFixed(6)) !== value) issue(path, 'takes up to six decimal places.');
  return String(value);
}

function tuple(values, path, length, min, max, suffix) {
  if (!Array.isArray(values) || values.length !== length) issue(path, `needs ${length} numbers.`);
  return Array.from(values, (v, i) => number(v, `${path}[${i}]`, min, max) + suffix).join(', ');
}

function color(value, path) {
  if (typeof value !== 'string' || !/^#[\da-f]{6}$/i.test(value)) issue(path, 'must be a six-digit #RRGGBB color.');
  return JSON.stringify(value);
}

const counts = Object.freeze({ box: 3, roundedBox: 4, sphere: 1, cylinder: 2, cone: 2, torus: 2 });
const optional = (o, key, fallback) => Object.hasOwn(o, key) ? o[key] : fallback;
const sides = ['left', 'right', 'below', 'above', 'back', 'front', 'center'];

// Keep the relationship in the source. Editing a primitive dimension later
// should also move any parts that were placed against it.
function placement(part, path, names) {
  if (Object.hasOwn(part, 'at') === Object.hasOwn(part, 'place')) issue(path, 'needs exactly one of at or place.');
  if (Object.hasOwn(part, 'at')) return `.at(${tuple(part.at, path + '.at', 3, -100, 100, 'm')})`;
  path += '.place';
  const place = part.place;
  record(place, path, ['part', 'side', 'align', 'gap', 'offset']);
  const { part: anchor, side } = place;
  if (!Object.hasOwn(place, 'part') || !names.has(anchor)) issue(path + '.part', 'must name an earlier part.');
  if (!Object.hasOwn(place, 'side') || !sides.includes(side)) issue(path + '.side', `must be one of ${sides.join(', ')}.`);
  const args = [`part_${anchor}`, JSON.stringify(side)];
  const gap = number(optional(place, 'gap', 0), path + '.gap', -100, 100);
  if (gap !== '0' && side === 'center') issue(path + '.gap', 'must be zero for center.');
  if (gap !== '0') args.push(`${gap}m`);
  if (Object.hasOwn(place, 'align')) {
    const align = place.align;
    tuple(align, path + '.align', 3, -1, 1, '');
    for (let i = 0; i < 3; i++) {
      if (!align[i]) continue;
      if (i === Math.floor(sides.indexOf(side) / 2)) issue(`${path}.align[${i}]`, 'must be zero on the gap axis.');
      args.push(`align${'XYZ'[i]} = ${align[i]}`);
    }
  }
  const offset = Object.hasOwn(place, 'offset') ? `.at(${tuple(place.offset, path + '.offset', 3, -100, 100, 'm')})` : '';
  return `.place(${args.join(', ')})${offset}`;
}

function repetition(part, path) {
  const radial = Object.hasOwn(part, 'radial');
  if (Object.hasOwn(part, 'row')) {
    if (radial) issue(path, 'can use row or radial, but not both.');
  } else if (!radial) return { count: 1, call: '' };
  const method = radial ? 'radial' : 'row', field = radial ? 'radius' : 'gap';
  const spec = part[method];
  path += '.' + method;
  record(spec, path, ['count', field, 'axis']);
  const count = optional(spec, 'count');
  if (!Number.isInteger(count) || count < 1 || count > 24) issue(path + '.count', 'needs a whole number from 1 to 24.');
  const distance = number(optional(spec, field, radial ? undefined : 0), path + '.' + field, radial ? 0 : -100, 100);
  const fallback = radial ? 'y' : 'x', axis = optional(spec, 'axis', fallback);
  if (!['x', 'y', 'z'].includes(axis)) issue(path + '.axis', 'must be x, y or z.');
  const args = [count];
  if (radial || distance !== '0' || axis !== fallback) args.push(distance + 'm');
  if (axis !== fallback) args.push(JSON.stringify(axis));
  return { count, call: `.${method}(${args.join(', ')})` };
}

function primitive(part, path) {
  const { shape, size, id } = part;
  for (const field of ['shape', 'size', 'color']) {
    if (!Object.hasOwn(part, field)) issue(`${path}.${field}`, 'is required.');
  }
  if (typeof shape !== 'string' || !Object.hasOwn(counts, shape)) {
    issue(path + '.shape', `must be one of ${Object.keys(counts).join(', ')}.`);
  }
  const dims = tuple(size, path + '.size', counts[shape], 0.001, 100, 'm');
  if (shape === 'cone' && size[0] * size[1] < 0.000002) {
    issue(path + '.size', 'needs radius times height of at least 0.000002 square metres.');
  }
  if (shape === 'roundedBox' && 2 * size[3] > Math.min(...size.slice(0, 3))) {
    issue(path + '.size[3]', 'must be at most half the shortest side.');
  }
  if (shape === 'torus' && size[1] >= size[0]) issue(path + '.size[1]', 'must be smaller than the ring radius.');
  let mesh = `${shape}(${dims})`;
  if (!['box', 'roundedBox'].includes(shape)) mesh += '.smooth()';
  const metal = number(optional(part, 'metallic', 0), path + '.metallic', 0, 1);
  const rough = number(optional(part, 'roughness', 0.36), path + '.roughness', 0, 1);
  return {
    mesh,
    controls: [`const color_${id}: String = control(${color(part.color, path + '.color')})`],
    finish: `.paint(color_${id}).material(${metal}, ${rough}).namedPart("${id}")`,
  };
}

function setting(value, { type, unit, bounds }, path) {
  if (type === 'String') return color(value, path);
  if (type === 'Bool') {
    if (typeof value !== 'boolean') issue(path, 'must be true or false.');
    return String(value);
  }
  const [min, max, step] = bounds;
  const literal = number(value, path, min, max);
  if (type === 'Int' && !Number.isInteger(value)) issue(path, 'must be a whole number.');
  return `${literal}${unit}, min = ${min}${unit}, max = ${max}${unit}, step = ${step}${unit}`;
}

function assembly(part, path, used) {
  const { id, recipe: name } = part;
  if (!recipeNames.includes(name)) issue(path + '.recipe', `must be one of ${recipeNames.join(', ')}.`);
  const { params } = recipe(name);
  const args = optional(part, 'args', {});
  record(args, path + '.args', params.map(param => param.name));
  used.add(name);
  const controls = [], values = [];
  for (const param of params) {
    // Omission preserves a recipe's native finish. An explicit glaze
    // must be a valid color both here and on subsequent control edits.
    if (param.preset && !Object.hasOwn(args, param.name)) continue;
    const key = `cfg_${id}_${param.name}`;
    const value = optional(args, param.name, param.value);
    const input = setting(value, param, path + '.args.' + param.name);
    const format = param.preset ? ', format = "hex6"' : '';
    controls.push(`const ${key}: ${param.type} = control(${input}${format})`);
    values.push(`${param.name} = ${key}`);
  }
  return { controls, mesh: `${name}(\n    ${values.join(',\n    ')}\n).namespaceParts("${id}")` };
}

const common = ['id', 'at', 'place', 'rotate', 'row', 'radial'];
const primitiveFields = [...common, 'shape', 'size', 'color', 'metallic', 'roughness'];
const recipeFields = [...common, 'recipe', 'args'];

export function composeModel(plan) {
  record(plan, 'plan', ['parts', 'height', 'background', 'duration', 'fps', 'yaw', 'elevation', 'aspect', 'padding']);
  if (!Object.hasOwn(plan, 'parts') || !Array.isArray(plan.parts) || !plan.parts.length || plan.parts.length > 24) {
    issue('parts', 'needs 1 to 24 parts.');
  }
  const names = new Set(), used = new Set(), source = [];
  let total = 0;
  for (let i = 0; i < plan.parts.length; i++) {
    const part = plan.parts[i], path = `parts[${i}]`;
    const isRecipe = part != null && Object.hasOwn(part, 'recipe');
    record(part, path, isRecipe ? recipeFields : primitiveFields);
    const id = optional(part, 'id');
    if (typeof id !== 'string' || !/^[a-z][a-z0-9_]{0,39}$/.test(id)) {
      issue(path + '.id', 'needs a lowercase letter followed by up to 39 lowercase letters, digits or underscores.');
    }
    if (names.has(id)) issue(path + '.id', 'must be unique.');
    let { mesh, finish, controls } = isRecipe ? assembly(part, path, used) : primitive(part, path);
    if (Object.hasOwn(part, 'rotate')) mesh += `.rotate(${tuple(part.rotate, path + '.rotate', 3, -360, 360, 'deg')})`;
    const { count, call } = repetition(part, path);
    if ((total += count) > 24) issue(path, 'exceeds the 24-part limit after repetition.');
    const position = placement(part, path, names);
    if (!call) mesh += position;
    names.add(id);
    source.push(...controls, `const part_${id} = ${mesh}`);
    if (finish) source.push('    ' + finish);
    if (call) source.push(`    ${call}${position}`);
    source.push('');
  }
  const value = (key, fallback, min, max) => number(optional(plan, key, fallback), key, min, max);
  const duration = value('duration', 2, 0.1, 60);
  const yaw = value('yaw', 360, -3600, 3600);
  const elevation = value('elevation', 12, -89, 89);
  const padding = value('padding', 0.1, 0, 0.45);
  const fps = value('fps', 24, 1, 120);
  if (!Number.isInteger(Number(fps))) issue('fps', 'must be a whole number.');
  const aspect = Object.hasOwn(plan, 'aspect') ? `, aspect = ${value('aspect', 1, 0.1, 10)}` : '';
  const backdrop = color(optional(plan, 'background', '#182339'), 'background');
  const fit = Object.hasOwn(plan, 'height') ? `.fitSize(${value('height', 1, 0.001, 100)}m)` : '';
  source.push(`const Model = merge([${Array.from(names, id => 'part_' + id).join(', ')}])${fit}`,
    'export Model to "model.glb"', '',
    `const backdrop: String = control(${backdrop})`,
    `const duration: Time = control(${duration}s, min = 0.1s, max = 60s, step = 0.01s)`,
    `const elevation: Angle = control(${elevation}deg, min = -89deg, max = 89deg, step = 1deg)`,
    `const padding: Float = control(${padding}, min = 0, max = 0.45, step = 0.01)`,
    `const spin = Model.turntable(duration, yaw = ${yaw}deg, elevation = elevation${aspect},`,
    '    padding = padding, background = backdrop)',
    'video Film { sequence [spin] }', `export Film to "film.mp4" at ${fps}fps`, '');
  if (used.size) source.unshift(recipeSource(used), '');
  return source.join('\n');
}
