import { posix } from 'node:path';
import { parse } from './parser.mjs';
import { parseMessage } from './messages.mjs';
import { Diagnostic } from './diagnostic.mjs';
import { controlKey, isHex6 } from './control-value.mjs';
import { builtins, collisionFields, methods, soundStatements } from './builtins.mjs';

// Serialize the executable declarations once. Both the CLI and the playground
// can select the runtime modules from the same walk, including dormant branches.
const compilerMetadata = new Set(['loc', 'nameLoc', 'genericLoc', 'bindingLocations', 'annotationNames', 'resultNames', 'refs', 'typeRefs', 'effects', 'control', 'operandEnd']);
export function encodeProgram(declarations, gameEvaluator) {
  // Views and lights are immutable inputs. Resolve them for every reachable
  // branch while the project files are available, including dormant levels.
  if (gameEvaluator) declarations = declarations.map(([id, decl]) =>
    decl.kind === 'input' && (decl.type === 'View3D' || decl.type === 'LightRig')
      ? [id, { ...decl, value: undefined, prepared: gameEvaluator.evaluate(id) }] : [id, decl]);
  // Preserve the full source program in the build fingerprint. Only the
  // standalone player's code can omit dependencies used solely to prepare
  // immutable inputs. Live geometry still has every reachable branch.
  const program = serializeProgram(declarations);
  if (gameEvaluator && declarations.some(([, decl]) => decl.kind === 'input' && decl.type === 'Mesh')) {
    const graph = new Map(declarations), active = new Map(), models = new Map();
    const visit = id => {
      if (active.has(id)) return;
      const decl = graph.get(id);
      if (decl.kind === 'input' && decl.type === 'Mesh') {
        const mesh = gameEvaluator.evaluate(id);
        if (!models.has(mesh)) models.set(mesh, models.size);
        active.set(id, { kind: 'input', type: 'Mesh', name: decl.name, preparedMesh: models.get(mesh) });
        return;
      }
      active.set(id, decl);
      for (const reference of decl.refs) visit(reference);
      for (const reference of decl.typeRefs ?? []) visit(reference);
    };
    // reachable() puts the target first.
    visit(declarations[0][0]);
    const player = serializeProgram([...active]);
    player.meshes = new Map([...models].map(([mesh, index]) => [index, mesh]));
    for (const mesh of models.keys()) for (const part of mesh) {
      if (part.fields) player.usedNames.add('withSurface');
      if (part.waves) player.usedNames.add('waving');
      if (part.shapes) player.usedNames.add('withShape');
    }
    program.player = player;
  }
  return program;
}

function serializeProgram(declarations) {
  const usedNames = new Set();
  const language = JSON.stringify(declarations, (key, entry) => {
    if (compilerMetadata.has(key)) return undefined;
    if (key === 'name' && typeof entry === 'string') usedNames.add(entry);
    // Keep the receiver type so list.length() and events.length() can
    // pull in different player modules, even in a dormant branch.
    if (entry?.kind === 'method' && entry.target?.type) usedNames.add('method.' + entry.target.type.split('<', 1)[0]);
    // A terrain raycast doesn't need the scene BVH. A user record field
    // named pointerX shouldn't change touch behavior in an offline player.
    if (entry?.kind === 'method' && (entry.target?.type === 'Scene3D' || entry.target?.type === 'View3D')) {
      usedNames.add(entry.target.type + '.' + entry.name);
    }
    if (entry?.kind === 'field' && (entry.target?.type === 'WorldInput' || entry.target?.type === 'GridInput')) {
      usedNames.add('input.' + entry.name);
    }
    return entry;
  });
  return { language, usedNames };
}

const scalars = ['Int', 'Float'];
const quantities = ['Length', 'Time', 'Angle', 'Pixels'];
const units = { m: 'Length', s: 'Time', ms: 'Time', deg: 'Angle', px: 'Pixels', fps: 'Fps' };
const eventValues = new Set([...scalars, ...quantities, 'Fps', 'String', 'Bool', 'EntityId']);
const types = new Set([
  ...scalars, ...quantities, 'Fps', 'String', 'Bool', 'EntityId', 'Entity', 'Mesh',
  'Track', 'Game', 'Take', 'Media', 'Clip', 'Camera', 'Video', 'GridInput', 'Tile', 'Font', 'Typography', 'SubtitleCue', 'SubtitleTrack',
  'AudioBus', 'AudioKey', 'AudioLevels', 'Mask', 'MaskPoint',
  'Field', 'ColorField', 'Surface', 'Point2', 'Point3', 'Section', 'Curve3D', 'ObjectGrid', 'Node3D', 'PoseKey', 'ShapeKey', 'Wave', 'ViewKey', 'FocusKey', 'ShutterKey', 'PanelKey', 'CameraKey', 'View3D', 'LightRig', 'Scene3D', 'WorldInput', 'Sound', 'BoxCollider', 'CollisionWorld', 'BoxMotion', 'RayHit', 'ScreenPoint', 'SurfaceHit',
  'Socket3D', 'RigidRig', 'Texture', 'Joint', 'Skeleton', 'JointKey', 'JointMotion', 'Influence', 'HudItem', 'TapButton', 'TitleScreen', 'GameResult', 'Body', 'SphereBody', 'SphereHit', 'SphereImpact', 'Walker', 'HeightField', 'TerrainHit', 'Tilemap', 'TileKind', 'Cell', 'Note', 'Overtone', 'MusicLayer', 'Text', 'Entities', 'Entity', 'Component',
]);
const canAssign = (actual, expected) => actual === expected || (actual === 'Int' && expected === 'Float') || (actual === 'String' && expected === 'Text');
const inside = (type, outer) => type.startsWith(`${outer}<`) ? type.slice(outer.length + 1, -1) : undefined;
// A record or enum type is Record<declaration> or, with type arguments, Record<declaration;Int,List<Float>>.
const nominalId = (type, outer) => inside(type, outer)?.split(';', 1)[0];
export const displayType = type => type.replace(/Var<(\w+)>/g, '$1').replace(/(?:Record|Enum)<[^#<>;]+#(\w+);/g, '$1<')
  .replace(/((?:Record|Enum|Event|Events|Predicate)<)[^#<>]+#([^<>]+)>/g,
    (_, prefix, name) => ['Record<', 'Enum<'].includes(prefix) ? name : `${prefix}${name}>`);
const display = displayType;
const fail = (code, message, node, notes, context) => { throw new Diagnostic(code, message, node.loc, notes, context); };
const own = (object, key) => Object.hasOwn(object, key) ? object[key] : undefined;
const param = (name, annotation) => ({ name, annotation });
// Store methods that name records: least and most names, parameters, and the result with $ for the first record.
const entityQueries = {
  with: [1, 8, [], 'List<Entity>'],
  without: [1, 8, [param('entities', 'List<Entity>')], 'List<Entity>'],
  only: [1, 1, [], 'Entity'],
  first: [1, 1, [], 'Option<Entity>'],
  get: [1, 1, [param('entity', 'Entity')], '$'],
  find: [1, 1, [param('entity', 'Entity')], 'Option<$>'],
  has: [1, 1, [param('entity', 'Entity')], 'Bool'],
  remove: [1, 1, [param('entity', 'Entity')], 'Entities'],
};
const genericArity = new Map([['List', 1], ['Option', 1], ['Result', 2]]);

export function localImportPath(file, node) {
  const fromPackage = file.startsWith('@');
  const resolved = posix.normalize(posix.join(posix.dirname(file), node.path));
  if (node.path.startsWith('/') || node.path.includes('\\') || resolved.startsWith('../') || !resolved.endsWith('.rg') ||
      (fromPackage && resolved.split('/', 1)[0] !== file.split('/', 1)[0]) || (!fromPackage && resolved.startsWith('@'))) {
    fail('RG201', 'Module imports must resolve to a .rg file inside their project or package.', node);
  }
  return resolved;
}

function genericArguments(text) {
  let depth = 0;
  let start = 0;
  const parts = [];
  for (let index = 0; index < text.length; index++) {
    if (text[index] === '<') depth++;
    else if (text[index] === '>') depth--;
    else if (text[index] === ',' && depth === 0) {
      parts.push(text.slice(start, index));
      start = index + 1;
    }
  }
  return [...parts, text.slice(start)];
}

export function compile(entry, read, semantic, resolvePackage) {
  const modules = new Map();
  const declarations = new Map();
  const visiting = new Set();

  function load(file, via) {
    if (visiting.has(file)) fail('RG201', `Module cycle through ${[...visiting, file].join(' → ')}.`, via);
    if (modules.has(file)) return modules.get(file);
    visiting.add(file);
    const module = { file, declarations: new Map(), imports: [], exports: [] };
    const nodes = parse(file, read(file, via));
    for (const node of nodes) {
      if (node.kind === 'use') {
        let resolved;
        if (node.path.startsWith('@')) {
          if (file.startsWith('@') || !resolvePackage) fail('RG201', 'Package bundles only import their own relative modules.', node);
          resolved = resolvePackage(node.path, node.loc);
        } else resolved = localImportPath(file, node);
        const imported = load(resolved, node);
        semantic?.uses(node, resolved);
        if (!module.imports.includes(imported)) module.imports.push(imported);
      } else if (node.kind === 'export') module.exports.push(node);
      else {
        if (module.declarations.has(node.name) || node.name === 'control') {
          fail('RG202', `Duplicate or reserved declaration ${node.name}.`, node);
        }
        node.id = `${file}#${node.name}`;
        node.refs = new Set();
        node.typeRefs = new Set();
        node.effects = new Map();
        module.declarations.set(node.name, node);
        declarations.set(node.id, node);
        semantic?.define(node, node.kind);
      }
    }
    // `export Recipe to "..."` on an asset recipe that needs no arguments exports the mesh it makes.
    for (const item of module.exports) {
      const recipe = module.declarations.get(item.name);
      if (recipe?.kind !== 'asset' || recipe.params.some(parameter => !parameter.fallback)) continue;
      const made = { kind: 'const', name: item.name, loc: item.loc, id: `${file}#@made:${item.name}`, refs: new Set(), typeRefs: new Set(), effects: new Map(),
        value: { kind: 'call', callee: { kind: 'name', name: item.name, loc: item.nameLoc ?? item.loc }, args: [], loc: item.loc } };
      declarations.set(made.id, made);
      item.made = made;
    }
    visiting.delete(file);
    modules.set(file, module);
    return module;
  }

  const root = load(entry);
  const checked = new Set();
  const checking = new Set();
  const owner = decl => modules.get(decl.loc.file);
  function visibleNames(module) {
    const visible = new Map(module.declarations);
    const ambiguous = new Set();
    for (const imported of module.imports) for (const [name, decl] of imported.declarations) {
      if (!decl.pub || module.declarations.has(name)) continue;
      if (visible.has(name)) ambiguous.add(name);
      visible.set(name, decl);
    }
    for (const name of ambiguous) visible.delete(name);
    return visible;
  }
  if (semantic) for (const module of modules.values()) semantic.visible(module.file, visibleNames(module));

  // A checked const may call the function being checked. Recommending
  // it back to that function would introduce a circular dependency.
  function independent(decl) {
    const stack = [decl], seen = new Set();
    while (stack.length) {
      const next = stack.pop();
      if (seen.has(next)) continue;
      if (!next || !checked.has(next.id) || seen.size >= 256) return false;
      seen.add(next);
      for (const id of next.refs) stack.push(declarations.get(id));
    }
    return true;
  }

  // Diagnostics only. Never type-check later declarations for a hint.
  // An unchecked const may be another candidate unless the declared
  // result of an unshadowed constructor already rules it out.
  function candidate(ctx, type) {
    let match;
    for (const [name, actual] of ctx.locals) if (actual === type) {
      if (match) return;
      match = name;
    }
    for (const [name, decl] of visibleNames(ctx.module)) {
      if (ctx.locals.has(name) || decl === ctx.decl) continue;
      if (!decl.type && decl.kind === 'const') {
        const callee = decl.value?.callee;
        const id = callee?.kind === 'name' && callee.name;
        const result = id && available(owner(decl), id) && own(builtins, id)?.result;
        if (!result || result === type) return;
      }
      if (decl.type !== type) continue;
      if (match || !independent(decl)) return;
      match = name;
    }
    if (match && match.length <= 30 && match !== 'true' && match !== 'false') return match;
  }

  const nominal = (decl, args) => `${decl.kind === 'record' ? 'Record' : 'Enum'}<${decl.id}${args.length ? `;${args.join(',')}` : ''}>`;
  const ownType = decl => nominal(decl, (decl.typeParams ?? []).map(({ value }) => `Var<${value}>`));
  // What a field or payload annotation of a record or enum means in one use of it: its type parameters filled in.
  const filled = (type, outer) => {
    const decl = declarations.get(nominalId(type, outer));
    const content = inside(type, outer);
    const args = content.includes(';') ? genericArguments(content.slice(content.indexOf(';') + 1)) : [];
    const values = new Map((decl?.typeParams ?? []).map(({ value }, index) => [value, args[index]]));
    return annotation => values.size ? annotation.replace(/Var<(\w+)>/g, (variable, name) => values.get(name) ?? variable) : annotation;
  };

  function annotation(type, node, names, declaring) {
    const token = names?.next().value ?? node;
    if (declaring.typeParams?.some(parameter => parameter.value === type)) {
      semantic?.detail(token.loc, type);
      return `Var<${type}>`;
    }
    if (types.has(type)) {
      semantic?.detail(token.loc, type);
      return type;
    }
    const generic = type.split('<', 1)[0];
    if (genericArity.has(generic)) {
      semantic?.detail(token.loc, generic);
      const content = inside(type, generic);
      const params = content ? genericArguments(content) : [];
      if (params.length !== genericArity.get(generic)) {
        fail('RG203', `${generic} needs ${genericArity.get(generic)} type argument(s).`, node);
      }
      return `${generic}<${params.map(parameter => annotation(parameter, node, names, declaring)).join(',')}>`;
    }
    const decl = lookup(generic, owner(node), token);
    if (decl?.kind === 'record' || decl?.kind === 'enum') {
      semantic?.reference(decl, token.loc);
      declaring.typeRefs.add(decl.id);
      const content = inside(type, generic);
      const given = content ? genericArguments(content) : [];
      const wanted = decl.typeParams?.length ?? 0;
      if (given.length !== wanted) {
        fail('RG203', wanted ? `${generic} needs ${wanted} type argument(s), as in ${generic}<${decl.typeParams.map(({ value }) => value).join(', ')}>.`
          : `${generic} takes no type arguments.`, node);
      }
      return nominal(decl, given.map(parameter => annotation(parameter, node, names, declaring)));
    }
    fail('RG203', `Unknown type ${type}.`, token);
  }

  function checkAnnotation(node, property, declaring = node) {
    return annotation(node[property], node, node[`${property}Names`]?.values(), declaring);
  }

  function checkParameters(params, kind, declaring) {
    const names = new Set();
    for (const parameter of params) {
      parameter.annotation = checkAnnotation(parameter, 'annotation', declaring);
      semantic?.define(parameter, kind === 'event' || kind === 'record' ? 'field' : 'parameter');
      if (kind === 'fn') parameter.ofFunction = true;
      if (kind === 'event') {
        let type = parameter.annotation;
        let depth = 0;
        while (inside(type, 'List')) {
          type = inside(type, 'List');
          depth++;
        }
        if (!eventValues.has(type) || depth > 6) {
          fail('RG203', 'Event payloads use scalar values and up to six levels of lists.', parameter);
        }
      }
      if (names.has(parameter.name)) fail('RG202', `Duplicate parameter ${parameter.name}.`, parameter);
      names.add(parameter.name);
      if (parameter.fallback && ['event', 'rule', 'on', 'enum', 'system', 'message'].includes(kind)) {
        fail('RG203', `Defaults are unavailable for ${kind} parameters.`, parameter);
      }
    }
  }

  for (const decl of declarations.values()) {
    for (const [index, parameter] of (decl.typeParams ?? []).entries()) {
      const { value: name } = parameter;
      if (types.has(name) || genericArity.has(name) || name === 'Var' || decl.typeParams.findIndex(other => other.value === name) !== index ||
          lookup(name, owner(decl), parameter)) {
        fail('RG203', `Type parameter ${name} repeats an existing type or declaration name.`, parameter);
      }
      if (parameter.bound && parameter.bound.value !== 'Equal') {
        fail('RG203', `A type parameter can be limited to Equal, as in ${name}: Equal. ${parameter.bound.value} is not a limit.`, parameter.bound);
      }
    }
    if (decl.result) decl.result = checkAnnotation(decl, 'result');
    if (decl.annotation) decl.annotation = checkAnnotation(decl, 'annotation');
    checkParameters(decl.params ?? [], decl.kind, decl);
    if (['enum', 'record'].includes(decl.kind) && (types.has(decl.name) || genericArity.has(decl.name))) {
      fail('RG203', `${decl.name} is a built-in type name.`, decl);
    }
    if (decl.kind === 'record') decl.result = ownType(decl);
    if (decl.kind === 'message') {
      decl.result = 'Text';
      for (const parameter of decl.params) {
        if (!['Int', 'Float', 'String'].includes(parameter.annotation)) fail('RG203', 'A message takes Int, Float and String values.', parameter);
      }
      try {
        decl.parts = parseMessage(decl.template, new Map(decl.params.map(({ name, annotation }) => [name, annotation])));
      } catch (error) {
        fail('RG203', error.message, { loc: decl.templateLoc });
      }
    }
    if (decl.kind === 'enum') {
      if (!decl.variants.length) fail('RG203', 'An enum needs at least one variant.', decl);
      const names = new Set();
      for (const variant of decl.variants) {
        if (names.has(variant.name)) fail('RG202', `Duplicate variant ${variant.name}.`, variant);
        names.add(variant.name);
        checkParameters(variant.params, 'enum', decl);
        semantic?.define(variant, 'variant');
      }
    }
    if (decl.kind === 'asset' && decl.result !== 'Mesh') fail('RG203', 'An asset recipe returns Mesh.', decl);
    if (['rule', 'on'].includes(decl.kind)) decl.type = `Rule<${decl.params.map(item => item.annotation).join(',')}>`;
    if (decl.kind === 'video') decl.type = 'Video';
    if (decl.kind === 'game') decl.type = 'Game';
    if (decl.kind === 'sound') decl.type = 'Sound';
    if (decl.kind === 'input') {
      decl.type = decl.annotation ?? 'Take';
      if (!['Take', 'Media', 'Texture', 'Mesh', 'View3D', 'LightRig', 'Font', 'SubtitleTrack'].includes(decl.type)) {
        fail('RG203', 'An input must declare Take, Media, Texture, Mesh, View3D, LightRig, Font, or SubtitleTrack.', decl);
      }
    }
    if (decl.kind === 'const' && decl.annotation) decl.type = decl.annotation;
  }

  function available(module, id) {
    return !module.declarations.has(id) && !module.imports.some(m => m.declarations.get(id)?.pub);
  }

  function unshadowed(ctx, id) {
    return !ctx.locals.has(id) && available(ctx.module, id);
  }

  function sceneNote(ctx, node, wanted, found) {
    const name = node.kind === 'name' && node.name.length <= 30 ? node.name : undefined;
    if ((wanted === 'Node3D' && found === 'Mesh') ||
        (wanted === 'List<Node3D>' && (found === 'Mesh' || found === 'List<Mesh>'))) {
      const prefix = wanted === 'Node3D' ? '' : 'Build a list of nodes. ';
      const mesh = found === 'Mesh' ? name ?? 'the mesh' : 'each mesh';
      const point = candidate(ctx, 'Point3');
      return unshadowed(ctx, 'object3d')
        ? prefix + 'Call object3d with a unique quoted ID, then ' + mesh + ', then a Point3' +
          (point ? ' such as ' + point : '') + '.'
        : 'The built-in object3d is shadowed here. Each node needs a unique ID, a Mesh and a Point3.';
    } else if (wanted === 'Point3' && (found === 'Mesh' || found === 'Node3D')) {
      return unshadowed(ctx, 'point3') ? 'Give a position in metres. The origin is point3(0m, 0m, 0m).'
        : 'Give a position in metres. The built-in point3 is shadowed here.';
    } else if (wanted === 'Mesh' && found === 'List<Mesh>') {
      const list = node.kind === 'list' && node.items.length <= 4 && node.items.every(x => x.kind === 'name' && x.name.length <= 24)
        ? '[' + node.items.map(x => x.name).join(', ') + ']' : name;
      return !unshadowed(ctx, 'merge') ? 'The built-in merge is shadowed here. Supply a single Mesh.'
        : list && list.length <= 48 ? 'For a single mesh, use merge(' + list + ').'
        : 'For a single mesh, pass this list to merge.';
    } else if (wanted === 'Clip' && found === 'Scene3D') {
      return unshadowed(ctx, 'sceneShot') ? 'Call sceneShot with ' + (name ?? 'the scene') + ' and the desired duration in seconds.'
        : 'The built-in sceneShot is shadowed here. A clip needs a duration.';
    } else if (wanted === 'Clip' && found === 'Mesh') {
      return 'For a rotating view, call ' + (name ? name + '.turntable' : 'turntable on the mesh') + ' with a duration in seconds.';
    }
  }

  function requireType(actual, expected, node, ctx, describe, parameter) {
    // Any record can be a component. The evaluator tags the value with its record so a store can find it by type.
    const record = expected === 'Component' && declarations.get(nominalId(actual, 'Record'));
    if (record) {
      record.component = true;
      node.component = record.id;
      return;
    }
    if (!canAssign(actual, expected)) {
      const found = display(actual), wanted = display(expected);
      const details = { kind: 'type', expected: wanted, actual: found };
      const notes = [];
      if (describe) {
        Object.assign(details, describe(), { parameter: parameter.name });
        notes.push(`Argument ${parameter.name} in ${details.signature}.`);
      }
      const unit = own({ Length: 'm', Time: 's', Angle: 'deg', Pixels: 'px', Fps: 'fps' }, wanted);
      if (unit && node.kind === 'number' && !node.unit) {
        details.suggestion = `If the number is in ${unit}, write ${node.value}${unit}.`;
      } else if (ctx) {
        const advice = sceneNote(ctx, node, wanted, found);
        if (advice) details.suggestion = advice;
      }
      if (details.suggestion) notes.push(details.suggestion);
      fail('RG204', `Expected ${wanted}, found ${found}.`, node, notes, details);
    }
  }

  function lookup(name, module, node) {
    if (module.declarations.has(name)) return module.declarations.get(name);
    const matches = module.imports.map(imported => imported.declarations.get(name)).filter(decl => decl?.pub);
    if (matches.length > 1) fail('RG202', `Ambiguous imported declaration ${name}.`, node, matches.map(decl => decl.id));
    return matches[0];
  }

  function resolve(name, module, node, ctx, expected) {
    const decl = lookup(name, module, node);
    if (!decl) {
      const choice = ctx && ['Mesh', 'List<Mesh>', 'Point3', 'Scene3D'].includes(expected) && candidate(ctx, expected);
      const suggestion = choice && choice + ' has type ' + expected + '.';
      fail('RG205', `Unknown name ${name}.`, node, suggestion ? [suggestion] : undefined,
        suggestion ? { kind: 'unknown-name', expected, suggestion } : undefined);
    }
    return decl;
  }

  function reference(name, ctx, node, expected) {
    const decl = resolve(name, ctx.module, node, ctx, expected);
    ctx.decl.refs.add(decl.id);
    semantic?.reference(decl, node.genericLoc ?? node.nameLoc ?? node.loc);
    return decl;
  }

  function bind(node, signature, ctx, expected) {
    const used = new Set();
    let named = false;
    // A generic function is checked once against opaque type variables; each call infers them from its arguments.
    const variables = signature.typeParams?.length ? new Set(signature.typeParams.map(parameter => parameter.value)) : undefined;
    const found = new Map();
    const inferred = found;
    const substitute = type => type.replace(/Var<(\w+)>/g, (variable, name) => inferred.get(name) ?? variable);
    const open = type => [...type.matchAll(/Var<(\w+)>/g)].some(([, name]) => variables.has(name) && !inferred.has(name));
    const unify = (pattern, actual, inferred = found) => {
      const name = inside(pattern, 'Var');
      if (name && variables.has(name)) {
        if (!inferred.has(name) || (inferred.get(name) === 'Int' && actual === 'Float')) inferred.set(name, actual);
        return;
      }
      const outer = pattern.split('<', 1)[0];
      if (['Record', 'Enum'].includes(outer) && pattern.includes(';') && nominalId(actual, outer) === nominalId(pattern, outer)) {
        const parts = type => genericArguments(inside(type, outer).slice(inside(type, outer).indexOf(';') + 1));
        const actuals = parts(actual);
        for (const [index, part] of parts(pattern).entries()) unify(part, actuals[index], inferred);
        return;
      }
      if (!genericArity.has(outer) || !inside(actual, outer)) return;
      const actuals = genericArguments(inside(actual, outer));
      for (const [index, part] of genericArguments(inside(pattern, outer)).entries()) unify(part, actuals[index], inferred);
    };
    // Where the call's value is going says what a type parameter is only when no argument does: an empty list, a variant without a payload.
    const hints = new Map();
    if (variables && expected && !expected.includes('Var<')) unify(signature.result, expected, hints);
    const hinted = type => type.replace(/Var<(\w+)>/g, (variable, name) => inferred.get(name) ?? hints.get(name) ?? variable);
    // Format only when reporting an error. Keep the first "Takes" note for
    // clients that predate structured context.
    function describe() {
      const receiver = node.target?.type;
      const name = node.callee?.name ?? node.name ?? signature.name ?? 'call';
      const call = receiver ? display(receiver) + '.' + name : name;
      const params = signature.params.map(p => `${p.name}: ${display(p.annotation)}${p.fallback ? ' = …' : ''}`);
      const reference = node.builtin ?? (receiver && own(methods, receiver)?.[name] === signature ? call : undefined);
      return { call, signature: call + '(' + params.join(', ') + ')', ...(reference && { reference }) };
    }
    function badArgument(message, at, kind, extra = {}) {
      const context = { kind, ...describe(), ...extra };
      const notes = ['Takes ' + context.signature.slice(context.call.length) + '.'];
      if (context.suggestion) notes.push(context.suggestion);
      fail('RG206', message, at, notes, context);
    }
    node.bound = node.args.map(({ name, nameLoc, value }, position) => {
      if (name) named = true;
      else if (named) badArgument('Positional arguments must precede named arguments.', value, 'order',
        { suggestion: 'Give this value its parameter name or move it before all named arguments.' });
      const index = name ? signature.params.findIndex(parameter => parameter.name === name) : position;
      const parameter = signature.params[index];
      if (!parameter) {
        const free = signature.params.filter((_, i) => !used.has(i)).map(p => p.name);
        badArgument(name ? `Unknown argument ${name}.` : 'Too many arguments.', nameLoc ? { loc: nameLoc } : value,
          name ? 'unknown-argument' : 'extra-argument', name ? { actual: name, expected: free.join(', ') } : {});
      }
      if (used.has(index)) badArgument(`Repeated argument ${parameter.name}.`, nameLoc ? { loc: nameLoc } : value, 'repeated-argument',
        { parameter: parameter.name });
      used.add(index);
      if (nameLoc) semantic?.reference(parameter, nameLoc);
      if (!variables) {
        requireType(expression(value, ctx, parameter.annotation), parameter.annotation, value, ctx, describe, parameter);
      } else {
        const wanted = open(parameter.annotation) ? hinted(parameter.annotation) : substitute(parameter.annotation);
        const actual = expression(value, ctx, wanted.includes('Var<') ? undefined : wanted);
        unify(parameter.annotation, actual);
        requireType(actual, substitute(parameter.annotation), value, ctx, describe, parameter);
      }
      return { index, value };
    });
    for (const [index, parameter] of signature.params.entries()) {
      if (used.has(index)) continue;
      if (!parameter.fallback) {
        const details = { parameter: parameter.name, expected: display(parameter.annotation) };
        if (parameter.annotation === 'Point3' && !unshadowed(ctx, 'point3')) {
          // A project function with the same signature can compile yet return a different position.
          details.shadowed = 'point3';
          const point = node.builtin && parameter.name === 'at' &&
            signature.params.filter(p => p.annotation === 'Point3').length === 1 && candidate(ctx, 'Point3');
          details.suggestion = 'The built-in point3 is shadowed here. ' +
            (point && point !== 'point3' ? point + ' has type Point3.' : 'Supply a Point3 value.');
        } else if (parameter.name === 'at' && parameter.annotation === 'Point3') {
          details.suggestion = 'Choose the position in metres. Use at = point3(0m, 0m, 0m) for the origin.';
        }
        badArgument(`Missing argument ${parameter.name}.`, node, 'missing-argument', details);
      }
      if (parameter.fallback.kind === 'literal') node.bound.push({ index, value: parameter.fallback });
    }
    if (!variables) return signature.result;
    for (const [name, type] of hints) if (!inferred.has(name) || (inferred.get(name) === 'Int' && type === 'Float')) inferred.set(name, type);
    const unknown = signature.typeParams.find(parameter => !inferred.has(parameter.value));
    if (unknown) fail('RG203', `Cannot infer type ${unknown.value} from these arguments.`, node);
    for (const parameter of signature.typeParams) {
      if (parameter.bound && !comparable(inferred.get(parameter.value), ctx.decl)) {
        fail('RG207', `${parameter.value} must be a type that == can compare, and ${display(inferred.get(parameter.value))} is not.`, node);
      }
    }
    return substitute(signature.result);
  }

  // Types whose values == and != can tell apart: plain values, and lists, options, results, records and enums of them.
  function comparable(type, within, seen = new Set()) {
    if ([...scalars, ...quantities, 'String', 'Bool', 'EntityId', 'Entity', 'Fps'].includes(type)) return true;
    // A type parameter can be compared inside a function that asks for one that can.
    if (inside(type, 'Var')) return Boolean(within?.typeParams?.find(parameter => parameter.value === inside(type, 'Var'))?.bound);
    if (seen.has(type)) return true;
    seen.add(type);
    for (const outer of ['List', 'Option', 'Result']) {
      if (inside(type, outer) !== undefined) return genericArguments(inside(type, outer)).every(part => comparable(part, within, seen));
    }
    const record = declarations.get(nominalId(type, 'Record'));
    if (record?.kind === 'record') return record.params.every(field => comparable(filled(type, 'Record')(field.annotation), within, seen));
    if (declarations.get(nominalId(type, 'Enum'))?.kind === 'enum') {
      return enumVariants(type).every(variant => variant.params.every(field => comparable(field.annotation, within, seen)));
    }
    return false;
  }

  function binary(node, ctx) {
    const { op } = node;
    const left = expression(node.left, ctx);
    const whole = ['==', '!='].includes(op) && /^(List|Option|Result|Record|Enum|Var)</.test(left);
    const right = expression(node.right, ctx, whole ? left : undefined);
    if (whole && left === right && comparable(left, ctx.decl)) {
      node.whole = true;
      return 'Bool';
    }
    const scaleLeft = scalars.includes(left);
    const scaleRight = scalars.includes(right);
    const quantityLeft = quantities.includes(left);
    const quantityRight = quantities.includes(right);
    if (['&&', '||'].includes(op) && left === 'Bool' && right === 'Bool') return 'Bool';
    if (['==', '!='].includes(op) && ((left === right && [...scalars, ...quantities, 'String', 'Bool', 'EntityId', 'Entity', 'Fps'].includes(left)) || (scaleLeft && scaleRight))) return 'Bool';
    if (['<', '<=', '>', '>='].includes(op) && ((scaleLeft && scaleRight) || (quantityLeft && left === right))) return 'Bool';
    if (['+', '-', '*', '/', '%'].includes(op) && scaleLeft && scaleRight) {
      return op === '/' || left === 'Float' || right === 'Float' ? 'Float' : 'Int';
    }
    if (['+', '-'].includes(op) && quantityLeft && left === right) return left;
    if (op === '+' && left === 'String' && right === 'String') return 'String';
    if (op === '*' && quantityLeft && scaleRight) return left;
    if (op === '*' && scaleLeft && quantityRight) return right;
    if (op === '/' && quantityLeft && scaleRight) return left;
    if (op === '/' && quantityLeft && left === right) return 'Float';
    fail('RG207', `Operator ${op} cannot combine ${display(left)} and ${display(right)}.`, node, [
      `Left operand at ${node.left.loc.line}:${node.left.loc.column} has type ${left}.`,
      `Right operand at ${node.right.loc.line}:${node.right.loc.column} has type ${right}.`,
    ]);
  }

  function enumVariants(type) {
    const option = inside(type, 'Option');
    if (option) return [{ name: 'Some', params: [param('value', option)] }, { name: 'None', params: [] }];
    const result = inside(type, 'Result');
    if (result) {
      const [success, failure] = genericArguments(result);
      return [{ name: 'Ok', params: [param('value', success)] }, { name: 'Err', params: [param('error', failure)] }];
    }
    const decl = declarations.get(nominalId(type, 'Enum'));
    if (!decl?.typeParams?.length) return decl?.variants;
    const fill = filled(type, 'Enum');
    return decl.variants.map(variant => ({ ...variant, declared: variant, params: variant.params.map(parameter => ({ ...parameter, annotation: fill(parameter.annotation) })) }));
  }

  const filledVariant = (type, variant) => {
    const fill = filled(type, 'Enum');
    return variant.params.map(parameter => ({ ...parameter, annotation: fill(parameter.annotation) }));
  };

  function method(node, ctx, expected) {
    if (node.target.kind === 'name' && !ctx.locals.has(node.target.name)) {
      const name = node.target.name;
      const receiver = lookup(name, ctx.module, node);
      if (receiver?.kind === 'enum' || ['Option', 'Result'].includes(name) && !receiver) {
        const open = receiver?.typeParams?.length && !(expected && nominalId(expected, 'Enum') === receiver.id && !expected.includes('Var<'));
        if (open) {
          // No type to go by: the payload has to say what the enum's type parameters are.
          const variant = receiver.variants.find(variant => variant.name === node.name);
          if (!variant) fail('RG205', `${name} has no variant ${node.name}.`, node, [`${name} has: ${receiver.variants.map(({ name }) => name).join(', ')}.`]);
          ctx.decl.refs.add(receiver.id);
          semantic?.reference(receiver, node.target.loc);
          semantic?.reference(variant, node.loc);
          node.variant = variant.name;
          const generic = expected && nominalId(expected, 'Enum') === receiver.id;
          if (generic) return bind(node, { params: filledVariant(expected, variant), result: expected }, ctx);
          return bind(node, { params: variant.params, typeParams: receiver.typeParams, result: ownType(receiver) }, ctx, expected);
        }
        const type = receiver ? receiver.typeParams?.length ? expected : `Enum<${receiver.id}>` : expected;
        if (!type || !receiver && !inside(type, name)) {
          if (name === 'Option' && node.name === 'Some' && node.args.length === 1 &&
              (!node.args[0].name || node.args[0].name === 'value')) {
            const value = node.args[0].value;
            node.variant = 'Some';
            node.bound = [{ index: 0, value }];
            return `Option<${expression(value, ctx)}>`;
          }
          fail('RG203', `Give ${name}.${node.name} an explicit ${name} type.`, node);
        }
        const variant = enumVariants(type).find(variant => variant.name === node.name);
        if (!variant) fail('RG205', `${name} has no variant ${node.name}.`, node, [`${name} has: ${enumVariants(type).map(({ name }) => name).join(', ')}.`]);
        if (receiver) {
          ctx.decl.refs.add(receiver.id);
          semantic?.reference(receiver, node.target.loc);
          semantic?.reference(variant.declared ?? variant, node.loc);
        }
        node.variant = variant.name;
        return bind(node, { params: variant.params, result: type }, ctx);
      }
    }
    const target = expression(node.target, ctx);
    const item = inside(target, 'List');
    if (item) {
      const listMethods = {
        length: { params: [], result: 'Int' },
        at: { params: [param('index', 'Int')], result: `Option<${item}>` },
        append: { params: [param('value', item)], result: target },
        concat: { params: [param('items', target)], result: target },
        updated: { params: [param('index', 'Int'), param('value', item)], result: `Result<${target},String>` },
      };
      const signature = own(listMethods, node.name);
      if (signature) return bind(node, signature, ctx);
      if (node.name === 'map' || node.name === 'filter') {
        const each = node.args[0]?.value;
        if (node.args.length !== 1 || node.args[0].name || each.kind !== 'lambda') {
          fail('RG206', `${node.name} takes one function of an element.`, node,
            [node.name === 'map' ? 'For example: sizes.map(size => size * 2)' : 'For example: sizes.filter(size => size > 1m)']);
        }
        if (ctx.locals.has(each.name)) fail('RG202', `Repeated local ${each.name}.`, each);
        const locals = new Map(ctx.locals).set(each.name, item);
        const localSymbols = semantic && new Map(ctx.localSymbols).set(each.name, each);
        semantic?.define(each, 'parameter', item);
        const made = expression(each.body, { ...ctx, locals, localSymbols }, node.name === 'filter' ? 'Bool' : undefined);
        if (node.name === 'filter') requireType(made, 'Bool', each.body);
        each.type = `Each<${item}>`;
        node.bound = [{ index: 0, value: each }];
        return node.name === 'filter' ? target : `List<${made}>`;
      }
    }
    if (target === 'Take' && node.name === 'events') {
      if (!node.generic) fail('RG203', 'Select an event with events<EventName>().', node);
      const event = reference(node.generic, ctx, node);
      if (event.kind !== 'event') fail('RG203', `${node.generic} is not an event.`, node);
      node.binding = event.id;
      return bind(node, { params: [], result: `Events<${event.id}>` }, ctx);
    }
    if (inside(target, 'Event') && node.name === 'timeAt') {
      return bind(node, { params: [param('fraction', 'Float')], result: 'Time' }, ctx);
    }
    const event = inside(target, 'Events');
    if (event && node.name === 'where') {
      return bind(node, { params: [param('predicate', `Predicate<${event}>`)], result: target }, ctx);
    }
    if (event && node.name === 'length') {
      return bind(node, { params: [], result: 'Int' }, ctx);
    }
    if (event && node.name === 'exactlyOne') {
      return bind(node, { params: [], result: `Event<${event}>` }, ctx);
    }
    if (event && node.name === 'occurrence') {
      return bind(node, { params: [param('index', 'Int')], result: `Event<${event}>` }, ctx);
    }
    if (target === 'Entities' && own(entityQueries, node.name)) {
      const [count, most, params, result] = entityQueries[node.name];
      const names = node.generics ?? [];
      if (names.length < count || names.length > most) {
        fail('RG203', `Name ${count === most ? count === 1 ? 'one record' : `${count} records` : `1–${most} records`} with ${node.name}<Record>(…).`, node);
      }
      node.kinds = names.map(name => {
        const record = reference(name.value, ctx, name);
        if (record.kind !== 'record') fail('RG203', `${name.value} is not a record.`, name);
        record.component = true;
        return record.id;
      });
      if (new Set(node.kinds).size !== node.kinds.length) fail('RG203', `${node.name} names a record twice.`, node);
      return bind(node, { params, result: result.replace('$', `Record<${node.kinds[0]}>`) }, ctx);
    }
    if (node.generics) fail('RG203', `${display(target)}.${node.name} does not take record names.`, node);
    const signature = own(own(methods, target) ?? {}, node.name);
    if (!signature) {
      const known = Object.keys(own(methods, target) ?? {}).sort();
      fail('RG205', `${display(target)} has no method ${node.name}.`, node, known.length ? [`${display(target)} has: ${known.join(', ')}.`] : undefined);
    }
    return bind(node, signature, ctx);
  }

  function expression(node, ctx, expected) {
    let result;
    switch (node.kind) {
      case 'number':
        result = own(units, node.unit) ?? (node.value.includes('.') ? 'Float' : 'Int');
        if (!Number.isFinite(Number(node.value)) || (result === 'Int' && !Number.isSafeInteger(Number(node.value)))) {
          fail('RG203', 'Numeric literal is out of range.', node);
        }
        semantic?.detail(node.loc, result, node.unit);
        break;
      case 'bool': result = 'Bool'; break;
      case 'string': result = 'String'; break;
      case 'list': {
        let item = expected && inside(expected, 'List');
        for (const value of node.items) {
          const actual = expression(value, ctx, item);
          if (actual === 'Float' && item === 'Int' && !expected) item = 'Float';
          if (item) requireType(actual, item, value, ctx);
          else item = actual;
        }
        if (!item) fail('RG203', 'Give this empty list an explicit element type.', node, ['For example: var pieces: List<Mesh> = []']);
        result = `List<${item}>`;
        break;
      }
      case 'name': {
        if (ctx.locals.has(node.name)) {
          result = ctx.locals.get(node.name);
          semantic?.reference(ctx.localSymbols.get(node.name), node.loc);
        }
        else {
          const decl = reference(node.name, ctx, node, expected);
          if (!decl.type && decl.kind === 'const') check(decl);
          if (!decl.type && decl.kind === 'enum') {
            const bare = decl.variants.find(variant => !variant.params.length) ?? decl.variants[0];
            fail('RG203', `A variant of ${node.name} is written with parentheses, such as ${node.name}.${bare.name}(${bare.params.length ? '...' : ''}).`, node);
          }
          if (!decl.type) fail('RG203', `${node.name} needs a call or a typed event query here.`, node);
          node.binding = decl.id;
          result = decl.type;
        }
        break;
      }
      case 'unary': {
        const operand = expression(node.value, ctx);
        if (node.op === '!' && operand === 'Bool') result = operand;
        else if (node.op === '-' && [...scalars, ...quantities].includes(operand)) result = operand;
        else fail('RG207', `Operator ${node.op} cannot act on ${operand}.`, node);
        break;
      }
      case 'binary': result = binary(node, ctx); break;
      case 'call': {
        const name = node.callee.name;
        if (node.callee.kind !== 'name' || ctx.locals.has(name)) fail('RG203', 'Call a named function or recipe.', node);
        // A project's own declaration wins over a built-in of the same name, so a new built-in cannot break a project.
        const builtin = own(builtins, name) && !lookup(name, ctx.module, node) ? builtins[name] : undefined;
        if (builtin) {
          if (builtin.effect) ctx.decl.effects.set(builtin.effect, { name, loc: node.loc });
          node.builtin = name;
          semantic?.builtin(name, node.loc, builtin);
          result = bind(node, builtin, ctx);
        } else {
          const decl = reference(name, ctx, node);
          if (!decl.result || decl.kind === 'system') fail('RG203', `${name} is not callable here.`, node);
          node.binding = decl.id;
          result = bind(node, decl, ctx, expected);
        }
        break;
      }
      case 'method': result = method(node, ctx, expected); break;
      case 'field': {
        const target = expression(node.target, ctx);
        const event = declarations.get(inside(target, 'Event'));
        const record = declarations.get(nominalId(target, 'Record'));
        const member = (event ?? record)?.params.find(field => field.name === node.name);
        if (member) {
          result = record ? filled(target, 'Record')(member.annotation) : member.annotation;
          semantic?.reference(member, node.loc, record?.typeParams?.length ? result : undefined);
        }
        if (event && node.name === 'time') result = 'Time';
        if (target === 'GridInput' || target === 'WorldInput') {
          if (['up', 'down', 'left', 'right', 'action'].includes(node.name)) result = 'Bool';
          if (node.name === 'tick') result = 'Int';
          if (['axisX', 'axisY', 'pointerX', 'pointerY'].includes(node.name)) result = 'Float';
          if (['pointing', 'pointerDown', 'pointerPressed'].includes(node.name)) result = 'Bool';
          if (target === 'WorldInput' && ['time', 'dt'].includes(node.name)) result = 'Time';
        }
        if (target === 'Tile') {
          if (['x', 'y'].includes(node.name)) result = 'Int';
          if (node.name === 'color') result = 'String';
        }
        if (target === 'Point3' && ['x', 'y', 'z'].includes(node.name)) result = 'Length';
        if (target === 'Point2' && ['x', 'y'].includes(node.name)) result = 'Length';
        if (target === 'Entity' && node.name === 'id') result = 'EntityId';
        const fields = own(collisionFields, target);
        if (fields) result = own(fields, node.name);
        if (!result) {
          const known = (event ?? record)?.params.map(field => field.name) ?? Object.keys(fields ?? {});
          fail('RG205', `${display(target)} has no field ${node.name}.`, node, known.length ? [`${display(target)} has: ${known.join(', ')}.`] : undefined);
        }
        if (!member) semantic?.detail(node.loc, result);
        break;
      }
      case 'lambda': {
        const event = expected && inside(expected, 'Predicate');
        if (!event) fail('RG203', 'A predicate needs a typed event query.', node);
        const locals = new Map(ctx.locals).set(node.name, `Event<${event}>`);
        const localSymbols = semantic && new Map(ctx.localSymbols).set(node.name, node);
        semantic?.define(node, 'parameter', `Event<${event}>`);
        requireType(expression(node.body, { ...ctx, locals, localSymbols }), 'Bool', node.body);
        result = expected;
        break;
      }
      default: throw new Error(`Unknown expression ${node.kind}`);
    }
    node.type = result;
    return result;
  }

  function block(body, ctx) {
    const locals = new Map(ctx.locals);
    const writable = new Set(ctx.writable);
    const localSymbols = semantic && new Map(ctx.localSymbols);
    const scope = { ...ctx, locals, writable, localSymbols };
    let returns = false;
    for (const statement of body) {
      if (returns) fail('RG203', 'Unreachable statement after a return or sequence.', statement);
      switch (statement.kind) {
        case 'let':
        case 'var': {
          if (locals.has(statement.name)) fail('RG202', `Repeated local ${statement.name}.`, statement);
          if (statement.annotation) statement.annotation = checkAnnotation(statement, 'annotation', ctx.decl);
          const actual = expression(statement.value, scope, statement.annotation);
          if (statement.annotation) requireType(actual, statement.annotation, statement.value, scope);
          locals.set(statement.name, statement.annotation ?? actual);
          semantic?.define(statement, statement.kind, locals.get(statement.name));
          localSymbols?.set(statement.name, statement);
          if (statement.kind === 'var') writable.add(statement.name);
          break;
        }
        case 'assign': {
          if (!writable.has(statement.name)) fail('RG204', `${statement.name} is not a mutable local.`, statement);
          const type = locals.get(statement.name);
          semantic?.reference(localSymbols.get(statement.name), statement.loc, undefined, true);
          requireType(expression(statement.value, scope, type), type, statement.value, scope);
          break;
        }
        case 'if': {
          requireType(expression(statement.condition, scope), 'Bool', statement.condition);
          const thenReturns = block(statement.then, scope);
          const elseReturns = block(statement.otherwise, scope);
          returns = thenReturns && elseReturns;
          break;
        }
        case 'for': {
          const iterable = expression(statement.iterable, scope);
          const event = inside(iterable, 'Events');
          const item = event ? `Event<${event}>` : inside(iterable, 'List');
          if (!item) fail('RG203', 'A for loop expects a list or a recorded event query.', statement);
          if (locals.has(statement.name)) fail('RG202', `Repeated local ${statement.name}.`, statement);
          semantic?.define(statement, 'let', item);
          const symbols = semantic && new Map(localSymbols).set(statement.name, statement);
          block(statement.body, { ...scope, locals: new Map(locals).set(statement.name, item), localSymbols: symbols });
          break;
        }
        case 'while':
          requireType(expression(statement.condition, scope), 'Bool', statement.condition);
          block(statement.body, scope);
          break;
        case 'match': {
          const type = expression(statement.value, scope);
          const variants = enumVariants(type);
          if (!variants) fail('RG203', 'Match expects an enum, Option, or Result.', statement);
          const enumId = nominalId(type, 'Enum');
          if (enumId) scope.decl.refs.add(enumId);
          const seen = new Set();
          let complete = true;
          for (const arm of statement.arms) {
            const variant = variants.find(item => item.name === arm.name);
            if (!variant) fail('RG205', `${display(type)} has no variant ${arm.name}.`, arm, [`${display(type)} has: ${variants.map(({ name }) => name).join(', ')}.`]);
            if (seen.has(arm.name)) fail('RG202', `Repeated match arm ${arm.name}.`, arm);
            if (variant.params.length !== arm.bindings.length) {
              fail('RG206', `${arm.name} needs ${variant.params.length} payload binding(s).`, arm);
            }
            seen.add(arm.name);
            semantic?.reference(variant.declared ?? variant, arm.loc);
            const bindings = new Map(locals);
            const symbols = semantic && new Map(localSymbols);
            arm.bindings.forEach((name, index) => {
              if (name === '_') return;
              if (bindings.has(name)) fail('RG202', `Repeated local ${name}.`, arm);
              bindings.set(name, variant.params[index].annotation);
              if (semantic) {
                const binding = { name, loc: arm.bindingLocations[index], annotation: bindings.get(name) };
                semantic.define(binding, 'let');
                symbols.set(name, binding);
              }
            });
            if (!block(arm.body, { ...scope, locals: bindings, localSymbols: symbols })) complete = false;
          }
          const missing = variants.filter(variant => !seen.has(variant.name));
          if (missing.length) {
            const arms = missing.map(variant => `${variant.name}${variant.params.length ? `(${variant.params.map(({ name }) => name).join(', ')})` : ''} { }`);
            fail('RG209', `Match is missing ${missing.map(variant => variant.name).join(', ')}.`, statement, [`Arms to add: ${arms.join('; ')}.`]);
          }
          returns = complete;
          break;
        }
        case 'emit': {
          if (!['rule', 'on', 'system'].includes(ctx.decl.kind)) fail('RG208', 'Only tick rules and systems emit events.', statement);
          const event = reference(statement.name, scope, statement);
          if (event.kind !== 'event') fail('RG203', `${statement.name} is not an event.`, statement);
          statement.binding = event.id;
          bind(statement, event, scope);
          break;
        }
        case 'sound-cue': {
          if (ctx.decl.kind !== 'system') fail('RG208', 'Only gameplay systems can play sounds.', statement);
          if (statement.name === 'playSoundAt' && ctx.decl.params[1]?.annotation !== 'WorldInput') {
            fail('RG203', 'Spatial audio needs a 3D game system with WorldInput.', statement);
          }
          semantic?.builtin(statement.name, statement.loc, soundStatements[statement.name]);
          bind(statement, soundStatements[statement.name], scope);
          const source = statement.bound.find(({ index }) => index === 0).value;
          const sound = source.kind === 'name' && declarations.get(source.binding);
          if (sound?.kind !== 'sound') fail('RG203', 'Play a named sound declaration.', source);
          statement.binding = sound.id;
          statement.bound = statement.bound.filter(({ index }) => index !== 0);
          break;
        }
        case 'return':
          if (!ctx.decl.result) fail('RG203', 'Only functions, asset recipes, and systems return values.', statement);
          requireType(expression(statement.value, scope, ctx.decl.result), ctx.decl.result, statement.value, scope);
          returns = true;
          break;
        case 'sequence':
          if (ctx.decl.kind !== 'video') fail('RG203', 'Only a video declares a sequence.', statement);
          requireType(expression(statement.value, scope, 'List<Clip>'), 'List<Clip>', statement.value);
          returns = true;
          break;
      }
    }
    return returns;
  }

  function checkGameLayout(decl, ctx) {
    const required = ['initial', 'step', 'draw'];
    const fields = new Map();
    for (const field of decl.grid) {
      if (!required.includes(field.name) && !['width', 'height', 'tickRate', 'saveVersion', 'saveMigrations', 'instructions', 'hud', 'music', 'presentation', 'result'].includes(field.name)) {
        fail('RG205', `Unknown game field ${field.name}.`, field);
      }
      if (fields.has(field.name)) fail('RG202', `Repeated game field ${field.name}.`, field);
      fields.set(field.name, field.value);
    }
    for (const name of required) if (!fields.has(name)) fail('RG206', `Missing game field ${name}.`, decl);

    function declarationFor(field) {
      const value = fields.get(field);
      if (value.kind !== 'name') fail('RG203', `Game ${field} needs a named declaration.`, value);
      return reference(value.name, ctx, value);
    }

    const step = declarationFor('step');
    const draw = declarationFor('draw');
    const state = step.params?.[0]?.annotation;
    const spatial = draw.result === 'Scene3D';
    const controlType = spatial ? 'WorldInput' : 'GridInput';
    if (step.kind !== 'system' || step.params.length !== 2 || !inside(state, 'Record') ||
        step.params[1].annotation !== controlType || step.result !== state) {
      fail('RG203', `Game step needs a system with signature (State, ${controlType}) -> State and a record State.`, fields.get('step'));
    }
    if (draw.kind !== 'fn' || draw.params.length !== 1 || draw.params[0].annotation !== state ||
        !['List<Tile>', 'Scene3D'].includes(draw.result)) {
      fail('RG203', 'Game draw needs a function from State to List<Tile> or Scene3D.', fields.get('draw'));
    }
    const presentation = fields.get('presentation');
    if (presentation) requireType(expression(presentation, ctx, 'TitleScreen'), 'TitleScreen', presentation);
    const result = fields.has('result') ? declarationFor('result') : undefined;
    if (result && (result.kind !== 'fn' || result.params.length !== 1 || result.params[0].annotation !== state ||
        result.result !== 'Option<GameResult>')) {
      fail('RG203', 'Game result needs a function from State to Option<GameResult>.', fields.get('result'));
    }
    const hud = fields.has('hud') ? declarationFor('hud') : undefined;
    if (hud && (hud.kind !== 'fn' || hud.params.length !== 1 || hud.params[0].annotation !== state || hud.result !== 'List<HudItem>')) {
      fail('RG203', 'Game hud needs a function from State to List<HudItem>.', fields.get('hud'));
    }
    const music = fields.has('music') ? declarationFor('music') : undefined;
    if (music && (music.kind !== 'fn' || music.params.length !== 1 || music.params[0].annotation !== state || music.result !== 'List<MusicLayer>')) {
      fail('RG203', 'Game music needs a function from State to List<MusicLayer>.', fields.get('music'));
    }
    for (const name of ['width', 'height']) {
      if (spatial && fields.has(name)) fail('RG203', `A 3D game uses the camera to size the view. Remove the ${name} field.`, fields.get(name));
      if (!spatial && !fields.has(name)) fail('RG206', `Missing grid game field ${name}.`, decl);
    }
    for (const name of ['width', 'height', 'tickRate', 'saveVersion']) {
      const value = fields.get(name);
      if (value) requireType(expression(value, ctx, 'Int'), 'Int', value);
    }
    const initial = fields.get('initial');
    requireType(expression(initial, ctx, state), state, initial);
    const instructions = fields.get('instructions');
    if (instructions) requireType(expression(instructions, ctx, 'Text'), 'Text', instructions);
    const saveVersion = fields.get('saveVersion');
    const saveMigrations = fields.has('saveMigrations') ?
      checkSaveMigrations(fields.get('saveMigrations'), saveVersion, state, ctx) : undefined;
    decl.grid = {
      ...(spatial ? { spatial: true } : {}),
      width: fields.get('width'), height: fields.get('height'), tickRate: fields.get('tickRate'),
      saveVersion, saveMigrations,
      ...(presentation && { presentation }), ...(result && { result: result.id }),
      initial, instructions, step: step.id, draw: draw.id, ...(hud && { hud: hud.id }), ...(music && { music: music.id }),
    };
  }

  function checkSaveMigrations(list, saveVersion, state, ctx) {
    if (!saveVersion) fail('RG206', 'Game saveMigrations requires saveVersion.', list);
    if (list.kind !== 'list' || list.items.length > 16) {
      fail('RG203', 'Use a list of up to 16 saveMigration(from, to, handler) entries.', list);
    }
    function version(node) {
      const value = Number(node.value);
      if (node.kind !== 'number' || node.unit || node.value.includes('.') || !Number.isInteger(value) ||
          value < 1 || value > 2147483647) {
        fail('RG203', 'Save migration versions must be integer literals from 1 to 2147483647.', node);
      }
      semantic?.detail(node.loc, 'Int');
      return value;
    }
    const migrations = new Map();
    for (const node of list.items) {
      if (node.kind !== 'call' || node.callee.kind !== 'name' || node.callee.name !== 'saveMigration' ||
          node.args.length !== 3 || node.args.some(arg => arg.name)) {
        fail('RG203', 'Use saveMigration(from, to, handler) with three positional arguments.', node);
      }
      const [fromNode, toNode, handler] = node.args.map(({ value }) => value);
      const from = version(fromNode);
      const to = version(toNode);
      if (from >= to) fail('RG203', 'A save migration must increase the version.', toNode);
      if (migrations.has(from)) fail('RG202', `Duplicate migration from save version ${from}.`, fromNode);
      if (handler.kind !== 'name') fail('RG203', 'A save migration needs a named function.', handler);
      const fn = reference(handler.name, ctx, handler);
      const input = fn.params?.[0]?.annotation ?? '';
      const result = inside(fn.result ?? '', 'Result');
      const [target, error] = result ? genericArguments(result) : [fn.result ?? ''];
      if (fn.kind !== 'fn' || fn.params.length !== 1 || !inside(input, 'Record') || !inside(target, 'Record') ||
          result && error !== 'String') {
        fail('RG203', 'A save migration needs a function from a record to a record or Result<Record, String>.', handler);
      }
      migrations.set(from, { from, to, handler: fn.id, input, target, fallible: Boolean(result), loc: handler.loc });
    }
    for (const rule of migrations.values()) {
      const next = migrations.get(rule.to);
      if (rule.target !== (next?.input ?? state)) {
        fail('RG203', `Migration to save version ${rule.to} must return ${display(next?.input ?? state)}.`, rule);
      }
    }
    return [...migrations.values()].sort((a, b) => a.from - b.from);
  }

  function check(decl) {
    if (checked.has(decl.id)) return;
    if (checking.has(decl.id)) fail('RG201', `Circular value dependency at ${decl.name}.`, decl);
    checking.add(decl.id);
    const ctx = { decl, module: owner(decl), locals: new Map(), localSymbols: semantic && new Map() };
    for (const parameter of decl.params ?? []) {
      if (decl.kind === 'event' && ['time', 'tick', 'sequence'].includes(parameter.name)) {
        fail('RG203', `Event field ${parameter.name} is reserved for capture timing.`, parameter);
      }
      if (parameter.fallback) {
        requireType(expression(parameter.fallback, ctx, parameter.annotation), parameter.annotation, parameter.fallback, ctx);
      }
      ctx.locals.set(parameter.name, parameter.annotation);
      ctx.localSymbols?.set(parameter.name, parameter);
    }
    if (decl.value?.kind === 'call' && decl.value.callee.kind === 'name' && decl.value.callee.name === 'control') {
      checkControl(decl, ctx);
    } else if (decl.value) {
      const expected = decl.annotation ?? decl.type;
      const actual = expression(decl.value, ctx, expected);
      if (decl.type) requireType(actual, decl.type, decl.value, ctx);
      if (decl.annotation) requireType(actual, decl.annotation, decl.value, ctx);
      decl.type ??= actual;
    }
    if (decl.grid) checkGameLayout(decl, ctx);
    if (decl.body) {
      const complete = block(decl.body, ctx);
      if (!complete && (decl.result || decl.kind === 'video')) fail('RG203', `${decl.name} must produce a value on every path.`, decl);
    }
    checking.delete(decl.id);
    checked.add(decl.id);
  }

  function checkControl(decl, ctx) {
    const call = decl.value;
    const numeric = [...scalars, ...quantities].includes(decl.annotation);
    if (decl.kind !== 'const' || !numeric && !['Bool', 'String'].includes(decl.annotation)) {
      fail('RG429', 'A control needs an explicitly typed const of Int, Float, Length, Time, Angle, Pixels, Bool, or String.', call);
    }
    const [first, ...options] = call.args;
    if (!first || first.name) fail('RG429', 'Pass the control value as its first positional argument.', call);
    const entries = new Map();
    const supported = ['label', 'description', 'aliases'];
    if (numeric) supported.push('min', 'max', 'step');
    if (decl.annotation === 'String') supported.push('format');
    if (['Bool', 'Int', 'String'].includes(decl.annotation)) supported.push('choices');
    for (const option of options) {
      if (!supported.includes(option.name)) fail('RG429', 'Use a named control option: ' + supported.join(', ') + '.', option.value);
      if (entries.has(option.name)) fail('RG429', `Repeated control option ${option.name}.`, option.value);
      entries.set(option.name, option.value);
    }
    function literal(node, expected) {
      const value = node.kind === 'unary' && node.op === '-' && node.value.kind === 'number' ? node.value : node;
      const end = node.operandEnd ?? value.loc;
      if (!['number', 'bool', 'string'].includes(value.kind) || end.line !== node.loc.line) {
        fail('RG429', 'Use a single literal on one line for a control value or bound.', node);
      }
      requireType(expression(node, ctx, expected), expected, node);
      return {
        value: value.kind === 'number' ? Number(value.value) * (node === value ? 1 : -1) : value.value,
        unit: value.unit ?? '',
        location: { ...node.loc, length: end.column - node.loc.column + end.length },
      };
    }
    const { value, unit, location } = literal(first.value, decl.annotation);
    const text = (name, fallback, limit) => {
      const node = entries.get(name);
      if (!node) return fallback;
      const label = literal(node, 'String').value;
      if (label.length > limit) fail('RG429', `Control ${name} can contain up to ${limit} characters.`, node);
      return label;
    };
    const label = text('label', decl.name, 80).trim() || decl.name;
    const control = { kind: typeof value, value, unit, location, label, description: text('description', '', 320) };
    if (numeric) {
      const bound = name => {
        const node = entries.get(name);
        if (!node) fail('RG429', `Numeric controls require ${name}.`, call);
        const bound = literal(node, decl.annotation);
        if (bound.unit !== unit) fail('RG429', 'Use the same unit in a control and its bounds.', node);
        return bound.value;
      };
      const min = bound('min');
      const max = bound('max');
      const step = bound('step');
      if (!(min < max) || step <= 0 || step > max - min || value < min || value > max) {
        fail('RG429', 'A control needs an increasing range, a positive step within the range, and a value within its bounds.', call);
      }
      Object.assign(control, { min, max, step });
    } else if (typeof value === 'string' && value.length > 4096) {
      fail('RG429', 'Control text is limited to 4096 characters.', first.value);
    }
    if (entries.has('format')) {
      const node = entries.get('format');
      if (literal(node, 'String').value !== 'hex6') fail('RG429', 'Use format = "hex6" for a six-digit color.', node);
      if (!isHex6(value)) fail('RG429', 'Use a #RRGGBB color for a hex6 control.', first.value);
      control.format = 'hex6';
    }

    // Metadata is static. A choice is syntax inside this option only, never a call to a user function.
    function list(key) {
      const node = entries.get(key);
      if (node.kind !== 'list' || !node.items.length || node.items.length > 12) {
        fail('RG429', `Supply a list of 1 to 12 control ${key}.`, node);
      }
      return node.items;
    }
    function distinctNames() {
      const used = new Set();
      return node => {
        const raw = literal(node, 'String').value;
        if (raw.length > 64) fail('RG429', 'Use at most 64 characters for a control alias or preset name.', node);
        const name = raw.trim().replace(/\s+/gu, ' ');
        const key = controlKey(name);
        if (!/[^\s\p{Default_Ignorable_Code_Point}]/u.test(key) || /[\p{Cc}\p{Cs}\p{Bidi_Control}]/u.test(name)) {
          fail('RG429', 'Use a visible control alias or preset name without control characters.', node);
        }
        if (used.has(key)) fail('RG429', 'Repeated control alias or preset name.', node);
        used.add(key);
        return name;
      };
    }
    if (entries.has('aliases')) control.aliases = list('aliases').map(distinctNames());
    if (entries.has('choices')) {
      const choiceName = distinctNames();
      control.choices = list('choices').map(node => {
        if (node.kind !== 'call' || node.callee.kind !== 'name' || node.callee.name !== 'choice' ||
            node.args.length !== 2 || node.args.some(arg => arg.name)) {
          fail('RG429', 'Use choice("label", literal) for a control preset.', node);
        }
        const label = choiceName(node.args[0].value);
        const preset = node.args[1].value;
        const choice = literal(preset, decl.annotation).value;
        if (typeof choice === 'number' && (choice < control.min || choice > control.max)) {
          fail('RG429', 'A preset must be within the control bounds.', preset);
        }
        if (typeof choice === 'string' && choice.length > 128) fail('RG429', 'A preset can contain up to 128 characters.', preset);
        if (control.format === 'hex6' && !isHex6(choice)) fail('RG429', 'Use a #RRGGBB color for a hex6 preset.', preset);
        return { label, value: choice };
      });
    }
    decl.control = control;
    decl.value = first.value;
  }

  for (const decl of declarations.values()) check(decl);
  const exports = new Map();
  const paths = new Set();
  for (const item of root.exports) {
    const decl = item.made ?? resolve(item.name, root, item);
    semantic?.reference(item.made ? resolve(item.name, root, item) : decl, item.nameLoc);
    if (!['Mesh', 'Video', 'Game'].includes(decl.type)) {
      fail('RG203', `${decl.name} is not an exportable asset, game or video.`, item, decl.kind === 'asset' || decl.kind === 'fn'
        ? [`${decl.name} needs arguments. Export a value made by calling it: const ${decl.name}Model = ${decl.name}(...) and then export ${decl.name}Model to "${item.path}".`] : undefined);
    }
    if (exports.has(item.name) || paths.has(item.path)) fail('RG202', 'Duplicate export name or path.', item);
    if (item.path.split('/').some(part => !/^[A-Za-z0-9_-][A-Za-z0-9_.-]*$/.test(part) || part.endsWith('.'))) {
      fail('RG203', 'Export paths must be relative and use portable filenames.', item);
    }
    if (item.path.split('/')[0].toLowerCase() === '_batches') {
      fail('RG203', 'The _batches directory is reserved for batch film delivery.', item);
    }
    const extension = { Mesh: '.glb', Video: '.mp4', Game: '.html' }[decl.type];
    if (!item.path.endsWith(extension)) fail('RG203', `${decl.type} exports use ${extension}.`, item);
    if (item.fps) {
      if (decl.type !== 'Video') fail('RG203', 'Only video exports accept a frame rate.', item);
      const settings = { ...item, value: item.fps, id: `@export:${item.name}`, refs: new Set(), effects: new Map() };
      requireType(expression(item.fps, { decl: settings, module: root, locals: new Map(), localSymbols: semantic && new Map() }), 'Fps', item.fps);
      declarations.set(settings.id, settings);
      item.settings = settings.id;
    }
    paths.add(item.path);
    exports.set(item.name, { ...item, id: decl.id, type: decl.type });
  }

  const visited = new Set();
  function visit(decl, ancestors = []) {
    if (ancestors.includes(decl.id)) {
      // Functions and recipes may call themselves and each other: their types are written, and the evaluation budget ends every run.
      const cycle = ancestors.slice(ancestors.indexOf(decl.id));
      const callable = id => ['fn', 'asset'].includes(declarations.get(id).kind);
      if (cycle.every(callable)) return;
      fail('RG201', `Circular declaration dependency through ${[...ancestors, decl.id].join(' → ')}.`, decl,
        cycle.some(callable) ? ['Only functions and recipes may depend on themselves; every declaration in the circle must be a fn or an asset.'] : undefined);
    }
    if (visited.has(decl.id)) return;
    for (const ref of decl.refs) visit(declarations.get(ref), [...ancestors, decl.id]);
    visited.add(decl.id);
  }
  for (const decl of declarations.values()) visit(decl);

  function effects(decl, rootDecl, chain = [], seen = new Set()) {
    if (seen.has(decl.id)) return;
    seen.add(decl.id);
    if (decl.kind === 'input' && decl !== rootDecl) {
      if (rootDecl.kind === 'video' || ['Texture', 'Mesh', 'View3D', 'LightRig'].includes(decl.type)) return;
      if (rootDecl.kind === 'input' && rootDecl.type === 'Mesh' && decl.type === 'Font') return;
      fail('RG208', 'Only a video may read a declared take, media or subtitle input. A font also works in a Mesh input.', rootDecl, [[...chain, decl.name].join(' → ')]);
    }
    if (decl.kind === 'sound' && decl !== rootDecl) {
      if (['sound', 'game', 'system', 'video'].includes(rootDecl.kind)) return;
      fail('RG208', 'Sound declarations are available to games and videos.', rootDecl, [[...chain, decl.name].join(' → ')]);
    }
    if (decl.kind === 'video' && decl !== rootDecl) {
      fail('RG208', 'Video targets cannot be evaluated inside another declaration.', rootDecl, [[...chain, decl.name].join(' → ')]);
    }
    for (const [effect, call] of decl.effects) {
      if (effect === 'input' && rootDecl.kind === 'input' && !['Texture', 'Mesh', 'View3D', 'LightRig'].includes(rootDecl.type)) continue;
      if (effect === 'mesh-input' && rootDecl.kind === 'input' && rootDecl.type === 'Mesh') continue;
      if (effect === 'lights-input' && rootDecl.kind === 'input' && rootDecl.type === 'LightRig') continue;
      if (effect === 'view-input' && rootDecl.kind === 'input' && rootDecl.type === 'View3D') continue;
      if (effect === 'texture-input' && rootDecl.kind === 'input' && rootDecl.type === 'Texture') continue;
      if (effect === 'audio-levels') {
        if (rootDecl.kind === 'video') continue;
        fail('RG208', 'Only a video can measure a clip with audioLevels().', rootDecl, [[...chain, decl.name, call.name].join(' → ')]);
      }
      if (effect === 'sound-input' && rootDecl.kind === 'sound') continue;
      fail('RG208', `${rootDecl.name} reaches a prohibited host operation.`, rootDecl, [
        [...chain, decl.name, call.name].join(' → '),
        `Host call at ${call.loc.file}:${call.loc.line}:${call.loc.column}.`,
      ]);
    }
    for (const ref of decl.refs) effects(declarations.get(ref), rootDecl, [...chain, decl.name], seen);
  }
  for (const decl of declarations.values()) if (!['fn', 'event'].includes(decl.kind)) effects(decl, decl);
  for (const decl of declarations.values()) {
    for (const migration of decl.grid?.saveMigrations ?? []) {
      const handler = declarations.get(migration.handler);
      effects(handler, handler);
    }
  }
  return { declarations, exports };
}

export function reachable(project, ...ids) {
  const result = new Map();
  function add(id) {
    if (!id || result.has(id)) return;
    const decl = project.declarations.get(id);
    result.set(id, decl);
    for (const ref of decl.refs) add(ref);
    for (const ref of decl.typeRefs ?? []) add(ref);
  }
  for (const id of ids) add(id);
  return result;
}
