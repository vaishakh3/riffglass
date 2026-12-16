// A small, optional input surface for models and tools. The output is normal
// source with no dependency on this module. All geometry stays in the engine.
import { compile, reachable } from './compiler.mjs';
import { Diagnostic } from './diagnostic.mjs';
import { arrange, proportions, readBrief, refuse } from './brief.mjs';
import { core } from './project.mjs';
import { auditLayout } from './placement-audit.mjs';
import { recipe, recipeNames, recipeSource } from './recipes.mjs';

function issue(path, message, detail) {
  throw new Diagnostic('RG446', `${path} ${message}`, undefined, [], { kind: 'model-plan', parameter: path, ...detail });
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

// Each cut is an ordinary named clip. Its controls keep the same names
// across reordering, and the mesh export never depends on those controls.
const fields = {
  duration: ['Time', 's', 2, 0.1, 60, 0.01],
  start: ['Angle', 'deg', 0, -3600, 3600, 1],
  yaw: ['Angle', 'deg', 360, -3600, 3600, 1],
  elevation: ['Angle', 'deg', 12, -89, 89, 1],
  padding: ['Float', '', 0.1, 0, 0.45, 0.01],
};

function shotsSource(plan, aspect, fps, source) {
  const shots = plan.shots;
  if (!Array.isArray(shots) || !shots.length || shots.length > 8) issue('shots', 'needs 1 to 8 named shots.');
  for (const field of ['duration', 'yaw', 'elevation', 'padding']) {
    if (Object.hasOwn(plan, field)) issue(field, 'belongs on each shot when using shots.');
  }

  // A repeated primitive has an exact key per copy. Recipe leaves can
  // depend on controls. Check their namespace here and the leaf at evaluation.
  const keys = new Set(), prefixes = [];
  for (const part of plan.parts) {
    const repeat = optional(part, 'row', optional(part, 'radial'));
    for (let n = 1; n <= (repeat?.count ?? 1); n++) {
      const key = repeat ? `copy${n}/${part.id}` : part.id;
      if (Object.hasOwn(part, 'recipe')) prefixes.push(key + '/');
      else keys.add(key);
    }
  }

  // Frame starts use [start, end). Work in integer microseconds because
  // adding binary floats can put an exact cut just beyond a frame edge.
  const firstFrame = us => Math.ceil(us * fps / 1_000_000);
  let micros = 0;
  const clips = new Set();
  for (let i = 0; i < shots.length; i++) {
    const shot = shots[i], path = `shots[${i}]`;
    record(shot, path, ['id', 'part', ...Object.keys(fields)]);
    const id = optional(shot, 'id');
    if (typeof id !== 'string' || !/^[a-z][a-z0-9-]{0,31}$/.test(id)) {
      issue(path + '.id', 'needs a lowercase letter followed by up to 31 lowercase letters, digits or hyphens.');
    }
    const slug = id.replaceAll('-', '_'), name = 'shot_' + slug;
    if (clips.has(name)) issue(path + '.id', 'must be unique.');
    clips.add(name);
    let focus = '';
    if (Object.hasOwn(shot, 'part')) {
      const key = shot.part;
      if (!key || !core.validPartKey(key) || !(keys.has(key) || prefixes.some(prefix => key.startsWith(prefix)))) {
        issue(path + '.part', 'needs an exact mesh key, including any copy or recipe prefix. Omit part to frame the whole model.');
      }
      focus = `, part = "${key}"`;
    }
    source.push('');
    for (const [key, [type, unit, fallback, min, max, step]] of Object.entries(fields)) {
      const value = number(optional(shot, key, fallback), path + '.' + key, min, max);
      if (key === 'duration') {
        const first = firstFrame(micros);
        micros += Math.round(Number(value) * 1e6);
        if (firstFrame(micros) === first) issue(path + '.duration', 'has no frame at this rate. Increase the duration or fps.');
      }
      const range = `min = ${min}${unit}, max = ${max}${unit}, step = ${step}${unit}`;
      source.push(`const ${key}_${slug}: ${type} = control(${value}${unit}, ${range}, label = "${id} ${key}")`);
    }
    source.push(`const ${name} = Model.orbit(duration_${slug}, yaw = yaw_${slug}, start = start_${slug},`,
      `    elevation = elevation_${slug}, padding = padding_${slug}${aspect}${focus}, background = backdrop).shot("${id}")`);
  }
  if (micros > 60_000_000) issue('shots', 'must total at most 60 seconds.');
  source.push('', `video Film { sequence [${[...clips].join(', ')}] }`);
}

function groups(plan) {
  if (!Object.hasOwn(plan, 'parts') || !Array.isArray(plan.parts) || !plan.parts.length || plan.parts.length > 24) {
    issue('parts', 'needs 1 to 24 parts.');
  }
  return plan.parts;
}

function groupId(part, path, names) {
  const id = optional(part, 'id');
  if (typeof id !== 'string' || !/^[a-z][a-z0-9_]{0,39}$/.test(id)) {
    issue(path + '.id', 'needs a lowercase letter followed by up to 39 lowercase letters, digits or underscores.');
  }
  if (names.has(id)) issue(path + '.id', 'must be unique.', { part: id });
  return id;
}

const inventoryFields = ['id', 'shape', 'color', 'proportion', 'count'];
const layoutFields = [...inventoryFields, 'on', 'side', 'axis'];

// Keep the compact layout only if the SDK reconstructs the same editable
// program, including row spacing, alignment and the named controls.
export function draftLayout(brief) {
  const { draft: { inventory, plan }, hints } = readBrief(brief);
  const parts = plan.parts.map(({ id, shape, color, row, place }, i) => {
    const { start, end, defaultSide } = inventory[i];
    if (defaultSide) refuse('Give ' + id + ' an explicit support face.', { start, end });
    if (place?.align || place?.offset) {
      refuse('Use a centered attachment for ' + id + ' or keep the numeric draft.', { start, end });
    }
    return { id, shape, color, proportion: hints[i].proportion,
      ...(place && { on: place.part, side: place.side }),
      ...(row && { count: row.count, axis: row.axis ?? 'x' }) };
  });
  const layout = { height: plan.height, parts };
  const rebuilt = layoutModel(layout);
  if (composeModel(rebuilt) !== composeModel(plan)) {
    refuse('This layout changes the spacing. Keep the numeric draft to preserve it.');
  }
  return layout;
}

// Arrange bounding boxes by face without assigning dimensions or numbering
// supports. Keep source generation and all downstream edits on the normal plan.
export function layoutModel(layout) {
  return resolveLayout(layout, false);
}

function invalidLayout(error) {
  if (!(error instanceof Diagnostic) || !['RG446', 'RG448'].includes(error.code)) throw error;
  return { status: 'invalid', diagnostic: error.toJSON() };
}

// Return the same validation diagnostic without asking a tool caller to
// parse an exception. Never reinterpret a request or choose a repair.
export function preflightLayout(layout) {
  try {
    return resolveLayout(layout, true).check;
  } catch (error) {
    return invalidLayout(error);
  }
}

// Keep the reviewed inventory in its original order. The reply can supply
// only links, never new pieces or changes to shape, count, scale or finish.
function readLinks(inventory, links) {
  record(inventory, 'inventory', ['height', 'parts']);
  const parts = new Map();
  for (const [i, item] of groups(inventory).entries()) {
    const path = `parts[${i}]`;
    record(item, path, inventoryFields);
    parts.set(groupId(item, path, parts), { ...item });
  }
  if (typeof links !== 'string' || links.length > 4096 || Buffer.byteLength(links) > 4096) {
    issue('links', 'needs attachment lines of at most 4096 UTF-8 bytes in total.');
  }
  const pending = new Set(parts.keys());
  for (const [i, line] of links.split(/\r?\n/).entries()) {
    // Split only on spaces and tabs. Every other character must be part
    // of a checked ID, face or axis. Blank lines are allowed.
    const words = line.match(/[^ \t]+/g);
    if (!words) continue;
    const [id, side, on, axis] = words;
    const at = { line: String(i + 1) };
    if (!parts.has(id)) issue('links', `line ${at.line} must start with an inventory ID.`, at);
    at.part = id;
    if (!pending.delete(id)) issue('links', `line ${at.line} repeats ${id}.`, at);
    if (side === 'root' && words.length === 2) continue;
    if (side === 'root' || words.length < 3 || words.length > 4) {
      issue('links', `line ${at.line} needs "id root" or "id face support [axis]".`, at);
    }
    if (!parts.has(on)) issue('links', `line ${at.line} must name a support in the inventory.`, at);
    Object.assign(parts.get(id), { on, side, ...(axis && { axis }) });
  }
  if (pending.size) {
    const [part] = pending;
    issue('links', `needs a line for ${part}.`, { part });
  }
  return { ...inventory, parts: [...parts.values()] };
}

export function linkLayout(inventory, links) {
  try {
    const layout = readLinks(inventory, links);
    const { check, plan } = resolveLayout(layout, true);
    return { ...check, layout, plan };
  } catch (error) {
    return invalidLayout(error);
  }
}

function resolveLayout(layout, inspect) {
  record(layout, 'layout', ['height', 'parts']);
  const height = optional(layout, 'height', 1);
  number(height, 'height', 0.001, 100);
  const parts = groups(layout);
  const waiting = new Map();
  let total = 0, roots = 0;
  for (let i = 0; i < parts.length; i++) {
    const item = parts[i], path = `parts[${i}]`;
    record(item, path, layoutFields);
    const id = groupId(item, path, waiting);
    const shape = optional(item, 'shape'), proportion = optional(item, 'proportion');
    const swatch = optional(item, 'color'), count = optional(item, 'count', 1);
    if (typeof shape !== 'string' || !Object.hasOwn(counts, shape) || shape === 'roundedBox') {
      issue(path + '.shape', 'needs a box, cylinder, sphere, cone or torus.');
    }
    color(swatch, path + '.color');
    if (!proportions.includes(proportion)) issue(path + '.proportion', `must be one of ${proportions.join(', ')}.`);
    if (!Number.isInteger(count) || count < 1 || (total += count) > 24) {
      issue(path + '.count', 'needs a positive integer within the 24-piece total.');
    }
    const on = optional(item, 'on'), side = optional(item, 'side'), axis = optional(item, 'axis');
    if (!Object.hasOwn(item, 'on')) {
      if (Object.hasOwn(item, 'side') || count > 1 || ++roots > 1) {
        issue(path, 'use one single part without on or side as the root.', { part: id });
      }
    } else {
      if (typeof on !== 'string') issue(path + '.on', 'needs a support ID.', { part: id });
      if (!sides.includes(side) || side === 'center') issue(path + '.side', 'needs above, below, front, back, left or right.', { part: id });
    }
    if (count === 1) {
      if (Object.hasOwn(item, 'axis')) issue(path + '.axis', 'is only for a repeated part.', { part: id, axes: [] });
    } else {
      const axes = ['x', 'y', 'z'].filter((_, i) => i !== Math.floor(sides.indexOf(side) / 2));
      if (!axes.includes(axis)) issue(path + '.axis', 'choose ' + axes.join(' or ') + ' along the support face.', { part: id, axes });
    }
    waiting.set(id, { path, on, side, proportion, row: { id, shape, color: swatch, count, relation: { axis } } });
  }

  // Take the earliest ready part, repeating at most 24 times. Siblings
  // retain author order, including those listed ahead of their support.
  const rows = [], hints = [], positions = new Map();
  for (const { path, on, row } of waiting.values()) {
    if (on !== undefined && !waiting.has(on)) issue(path + '.on', 'must name a part in this layout.', { part: row.id });
  }
  while (waiting.size) {
    const next = [...waiting.values()].find(p => p.on === undefined || positions.has(p.on));
    if (!next) {
      const trail = [];
      let id = waiting.keys().next().value;
      while (!trail.includes(id)) {
        trail.push(id);
        id = waiting.get(id).on;
      }
      issue('parts', 'contains a support cycle. Attach every part back to one root.', { cycle: trail.slice(trail.indexOf(id)) });
    }
    const { path, on, side, proportion, row } = next;
    const target = positions.get(on), anchor = rows[target];
    if (anchor?.count > 1) issue(path + '.on', 'must name a single support.', { part: row.id, support: on });
    if (row.count > 1 && anchor.shape !== 'box') issue(path + '.on', 'a row needs one box as its support.', { part: row.id, support: on });
    waiting.delete(row.id);
    positions.set(row.id, rows.length);
    rows.push(row);
    hints.push({ target, side, proportion });
  }
  const plan = arrange(rows, hints, height);
  // A legal height and valid source can still yield an oversized mesh
  // or a camera outside the scene. Evaluate the same two exports a
  // caller gets by default, without reading files or rendering frames.
  const source = composeModel(plan);
  const program = compile('main.rg', () => source);
  const { id } = program.exports.get('Film');
  const evaluator = core.createEvaluator([...reachable(program, id)]);
  try {
    evaluator.evaluate(id);
  } catch (error) {
    if (!['RG302', 'RG308'].includes(error?.code)) throw error;
    issue('height', `is outside the usable range for these proportions. ${error.message}`);
  }
  // Film already evaluated Model. Reuse its cached fitted geometry.
  if (!inspect) return plan;
  const check = auditLayout(evaluator.evaluate(program.exports.get('Model').id), plan);
  return { check, plan };
}

export function composeModel(plan) {
  record(plan, 'plan', ['parts', 'height', 'background', 'duration', 'fps', 'yaw', 'elevation', 'aspect', 'padding', 'shots']);
  groups(plan);
  const names = new Set(), used = new Set(), source = [];
  let total = 0;
  for (let i = 0; i < plan.parts.length; i++) {
    const part = plan.parts[i], path = `parts[${i}]`;
    const isRecipe = part != null && Object.hasOwn(part, 'recipe');
    record(part, path, isRecipe ? recipeFields : primitiveFields);
    const id = groupId(part, path, names);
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
  const fps = value('fps', 24, 1, 120);
  if (!Number.isInteger(Number(fps))) issue('fps', 'must be a whole number.');
  const aspect = Object.hasOwn(plan, 'aspect') ? `, aspect = ${value('aspect', 1, 0.1, 10)}` : '';
  const backdrop = color(optional(plan, 'background', '#182339'), 'background');
  const fit = Object.hasOwn(plan, 'height') ? `.fitSize(${value('height', 1, 0.001, 100)}m)` : '';
  source.push(`const Model = merge([${Array.from(names, id => 'part_' + id).join(', ')}])${fit}`,
    'export Model to "model.glb"', '',
    `const backdrop: String = control(${backdrop})`);
  if (Object.hasOwn(plan, 'shots')) shotsSource(plan, aspect, Number(fps), source);
  else {
    const duration = value('duration', 2, 0.1, 60);
    const yaw = value('yaw', 360, -3600, 3600);
    const elevation = value('elevation', 12, -89, 89);
    const padding = value('padding', 0.1, 0, 0.45);
    source.push(
      `const duration: Time = control(${duration}s, min = 0.1s, max = 60s, step = 0.01s)`,
      `const elevation: Angle = control(${elevation}deg, min = -89deg, max = 89deg, step = 1deg)`,
      `const padding: Float = control(${padding}, min = 0, max = 0.45, step = 0.01)`,
      `const spin = Model.turntable(duration, yaw = ${yaw}deg, elevation = elevation${aspect},`,
      '    padding = padding, background = backdrop)',
      'video Film { sequence [spin] }');
  }
  source.push(`export Film to "film.mp4" at ${fps}fps`, '');
  if (used.size) source.unshift(recipeSource(used), '');
  return source.join('\n');
}
