import { posix } from 'node:path';
import { parse } from './parser.mjs';
import { Diagnostic } from './diagnostic.mjs';
import { builtins, methods } from './builtins.mjs';

const scalars = ['Int', 'Float'];
const quantities = ['Length', 'Time', 'Angle', 'Pixels'];
const units = { m: 'Length', s: 'Time', ms: 'Time', deg: 'Angle', px: 'Pixels', fps: 'Fps' };
const eventValues = new Set([...scalars, ...quantities, 'Fps', 'String', 'Bool', 'EntityId']);
const types = new Set([
  ...scalars, ...quantities, 'Fps', 'String', 'Bool', 'EntityId', 'Entity', 'Mesh',
  'Track', 'Game', 'Take', 'Clip', 'Camera', 'Video',
]);
const functions = ['fn', 'asset', 'rule', 'on', 'event'];
const canAssign = (actual, expected) => actual === expected || (actual === 'Int' && expected === 'Float');
const inside = (type, outer) => type.startsWith(`${outer}<`) ? type.slice(outer.length + 1, -1) : undefined;
const fail = (code, message, node, notes) => { throw new Diagnostic(code, message, node.loc, notes); };
const own = (object, key) => Object.hasOwn(object, key) ? object[key] : undefined;
const param = (name, annotation) => ({ name, annotation });

export function compile(entry, read) {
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
        const resolved = posix.normalize(posix.join(posix.dirname(file), node.path));
        if (node.path.startsWith('/') || node.path.includes('\\') || resolved.startsWith('../') || !resolved.endsWith('.rg')) {
          fail('RG201', 'Module imports must resolve to a project-relative .rg file.', node);
        }
        const imported = load(resolved, node);
        if (!module.imports.includes(imported)) module.imports.push(imported);
      } else if (node.kind === 'export') module.exports.push(node);
      else {
        if (module.declarations.has(node.name) || own(builtins, node.name)) {
          fail('RG202', `Duplicate or reserved declaration ${node.name}.`, node);
        }
        node.id = `${file}#${node.name}`;
        node.refs = new Set();
        node.effects = new Map();
        module.declarations.set(node.name, node);
        declarations.set(node.id, node);
      }
    }
    visiting.delete(file);
    modules.set(file, module);
    return module;
  }

  const root = load(entry);
  const checked = new Set();
  const checking = new Set();
  const owner = decl => modules.get(decl.loc.file);

  function annotation(type, node) {
    if (!types.has(type) && !inside(type, 'List')) fail('RG203', `Unknown type ${type}.`, node);
    if (inside(type, 'List')) annotation(inside(type, 'List'), node);
  }

  for (const decl of declarations.values()) {
    if (decl.result) annotation(decl.result, decl);
    if (decl.annotation) annotation(decl.annotation, decl);
    const names = new Set();
    for (const parameter of decl.params ?? []) {
      annotation(parameter.annotation, parameter);
      if (decl.kind === 'event') {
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
      if (parameter.fallback && ['event', 'rule', 'on'].includes(decl.kind)) {
        fail('RG203', `Defaults are unavailable for ${decl.kind} parameters.`, parameter);
      }
    }
    if (decl.kind === 'asset' && decl.result !== 'Mesh') fail('RG203', 'An asset recipe returns Mesh.', decl);
    if (['rule', 'on'].includes(decl.kind)) decl.type = `Rule<${decl.params.map(item => item.annotation).join(',')}>`;
    if (decl.kind === 'video') decl.type = 'Video';
    if (decl.kind === 'game') decl.type = 'Game';
    if (decl.kind === 'input') decl.type = 'Take';
    if (decl.kind === 'const' && decl.annotation) decl.type = decl.annotation;
  }

  function requireType(actual, expected, node) {
    if (!canAssign(actual, expected)) fail('RG204', `Expected ${expected}, found ${actual}.`, node);
  }

  function resolve(name, module, node) {
    if (module.declarations.has(name)) return module.declarations.get(name);
    const matches = module.imports.map(imported => imported.declarations.get(name)).filter(decl => decl?.pub);
    if (matches.length > 1) fail('RG202', `Ambiguous imported declaration ${name}.`, node, matches.map(decl => decl.id));
    if (!matches.length) fail('RG205', `Unknown name ${name}.`, node);
    return matches[0];
  }

  function reference(name, ctx, node) {
    const decl = resolve(name, ctx.module, node);
    ctx.decl.refs.add(decl.id);
    return decl;
  }

  function bind(node, signature, ctx) {
    const used = new Set();
    let named = false;
    node.bound = node.args.map(({ name, value }, position) => {
      if (name) named = true;
      else if (named) fail('RG206', 'Positional arguments must precede named arguments.', value);
      const index = name ? signature.params.findIndex(parameter => parameter.name === name) : position;
      const parameter = signature.params[index];
      if (!parameter) fail('RG206', name ? `Unknown argument ${name}.` : 'Too many arguments.', value);
      if (used.has(index)) fail('RG206', `Repeated argument ${parameter.name}.`, value);
      used.add(index);
      requireType(expression(value, ctx, parameter.annotation), parameter.annotation, value);
      return { index, value };
    });
    for (const [index, parameter] of signature.params.entries()) {
      if (used.has(index)) continue;
      if (!parameter.fallback) fail('RG206', `Missing argument ${parameter.name}.`, node);
      if (parameter.fallback.kind === 'literal') node.bound.push({ index, value: parameter.fallback });
    }
    return signature.result;
  }

  function binary(node, ctx) {
    const left = expression(node.left, ctx);
    const right = expression(node.right, ctx);
    const { op } = node;
    const scaleLeft = scalars.includes(left);
    const scaleRight = scalars.includes(right);
    const quantityLeft = quantities.includes(left);
    const quantityRight = quantities.includes(right);
    if (['&&', '||'].includes(op) && left === 'Bool' && right === 'Bool') return 'Bool';
    if (['==', '!='].includes(op) && ((left === right && [...scalars, ...quantities, 'String', 'Bool', 'EntityId', 'Fps'].includes(left)) || (scaleLeft && scaleRight))) return 'Bool';
    if (['<', '<=', '>', '>='].includes(op) && ((scaleLeft && scaleRight) || (quantityLeft && left === right))) return 'Bool';
    if (['+', '-', '*', '/', '%'].includes(op) && scaleLeft && scaleRight) {
      return op === '/' || left === 'Float' || right === 'Float' ? 'Float' : 'Int';
    }
    if (['+', '-'].includes(op) && quantityLeft && left === right) return left;
    if (op === '*' && quantityLeft && scaleRight) return left;
    if (op === '*' && scaleLeft && quantityRight) return right;
    if (op === '/' && quantityLeft && scaleRight) return left;
    if (op === '/' && quantityLeft && left === right) return 'Float';
    fail('RG207', `Operator ${op} cannot combine ${left} and ${right}.`, node, [
      `Left operand at ${node.left.loc.line}:${node.left.loc.column} has type ${left}.`,
      `Right operand at ${node.right.loc.line}:${node.right.loc.column} has type ${right}.`,
    ]);
  }

  function method(node, ctx) {
    const target = expression(node.target, ctx);
    if (target === 'Take' && node.name === 'events') {
      if (!node.generic) fail('RG203', 'Select an event with events<EventName>().', node);
      const event = reference(node.generic, ctx, node);
      if (event.kind !== 'event') fail('RG203', `${node.generic} is not an event.`, node);
      node.binding = event.id;
      return bind(node, { params: [], result: `Events<${event.id}>` }, ctx);
    }
    const event = inside(target, 'Events');
    if (event && node.name === 'where') {
      return bind(node, { params: [param('predicate', `Predicate<${event}>`)], result: target }, ctx);
    }
    if (event && node.name === 'exactlyOne') {
      return bind(node, { params: [], result: `Event<${event}>` }, ctx);
    }
    if (event && node.name === 'occurrence') {
      return bind(node, { params: [param('index', 'Int')], result: `Event<${event}>` }, ctx);
    }
    const signature = own(own(methods, target) ?? {}, node.name);
    if (!signature) fail('RG205', `${target} has no method ${node.name}.`, node);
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
        break;
      case 'bool': result = 'Bool'; break;
      case 'string': result = 'String'; break;
      case 'list': {
        let item = expected && inside(expected, 'List');
        for (const value of node.items) {
          const actual = expression(value, ctx, item);
          if (actual === 'Float' && item === 'Int' && !expected) item = 'Float';
          if (item) requireType(actual, item, value);
          else item = actual;
        }
        if (!item) fail('RG203', 'Give this empty list an explicit element type.', node);
        result = `List<${item}>`;
        break;
      }
      case 'name': {
        if (ctx.locals.has(node.name)) result = ctx.locals.get(node.name);
        else {
          const decl = reference(node.name, ctx, node);
          if (!decl.type && decl.kind === 'const') check(decl);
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
        const builtin = own(builtins, name);
        if (builtin) {
          if (builtin.effect) ctx.decl.effects.set(builtin.effect, { name, loc: node.loc });
          node.builtin = name;
          result = bind(node, builtin, ctx);
        } else {
          const decl = reference(name, ctx, node);
          if (!decl.result) fail('RG203', `${name} is not a function or a recipe.`, node);
          node.binding = decl.id;
          result = bind(node, decl, ctx);
        }
        break;
      }
      case 'method': result = method(node, ctx); break;
      case 'field': {
        const target = expression(node.target, ctx);
        const event = declarations.get(inside(target, 'Event'));
        if (event) result = node.name === 'time' ? 'Time' : event.params.find(field => field.name === node.name)?.annotation;
        if (target === 'Entity' && node.name === 'id') result = 'EntityId';
        if (!result) fail('RG205', `${target} has no field ${node.name}.`, node);
        break;
      }
      case 'lambda': {
        const event = expected && inside(expected, 'Predicate');
        if (!event) fail('RG203', 'A predicate needs a typed event query.', node);
        const locals = new Map(ctx.locals).set(node.name, `Event<${event}>`);
        requireType(expression(node.body, { ...ctx, locals }), 'Bool', node.body);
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
    const scope = { ...ctx, locals };
    let returns = false;
    for (const statement of body) {
      if (returns) fail('RG203', 'Unreachable statement after a return or sequence.', statement);
      switch (statement.kind) {
        case 'let': {
          if (locals.has(statement.name)) fail('RG202', `Repeated local ${statement.name}.`, statement);
          if (statement.annotation) annotation(statement.annotation, statement);
          const actual = expression(statement.value, scope, statement.annotation);
          if (statement.annotation) requireType(actual, statement.annotation, statement.value);
          locals.set(statement.name, statement.annotation ?? actual);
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
          const item = inside(iterable, 'List');
          if (!item) fail('RG203', 'A for loop expects a List.', statement);
          block(statement.body, { ...scope, locals: new Map(locals).set(statement.name, item) });
          break;
        }
        case 'emit': {
          if (!['rule', 'on'].includes(ctx.decl.kind)) fail('RG208', 'Only tick rules emit events.', statement);
          const event = reference(statement.name, scope, statement);
          if (event.kind !== 'event') fail('RG203', `${statement.name} is not an event.`, statement);
          statement.binding = event.id;
          bind(statement, event, scope);
          break;
        }
        case 'return':
          if (!ctx.decl.result) fail('RG203', 'Only functions and asset recipes return values.', statement);
          requireType(expression(statement.value, scope, ctx.decl.result), ctx.decl.result, statement.value);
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

  function check(decl) {
    if (checked.has(decl.id)) return;
    if (checking.has(decl.id)) fail('RG201', `Circular value dependency at ${decl.name}.`, decl);
    checking.add(decl.id);
    const ctx = { decl, module: owner(decl), locals: new Map() };
    for (const parameter of decl.params ?? []) {
      if (decl.kind === 'event' && ['time', 'tick', 'sequence'].includes(parameter.name)) {
        fail('RG203', `Event field ${parameter.name} is reserved for capture timing.`, parameter);
      }
      if (parameter.fallback) {
        requireType(expression(parameter.fallback, ctx, parameter.annotation), parameter.annotation, parameter.fallback);
      }
      ctx.locals.set(parameter.name, parameter.annotation);
    }
    if (decl.value) {
      const expected = decl.annotation ?? decl.type;
      const actual = expression(decl.value, ctx, expected);
      if (decl.type) requireType(actual, decl.type, decl.value);
      if (decl.annotation) requireType(actual, decl.annotation, decl.value);
      decl.type ??= actual;
    }
    if (decl.body) {
      const complete = block(decl.body, ctx);
      if (!complete && (decl.result || decl.kind === 'video')) fail('RG203', `${decl.name} must produce a value on every path.`, decl);
    }
    checking.delete(decl.id);
    checked.add(decl.id);
  }

  for (const decl of declarations.values()) check(decl);
  const exports = new Map();
  const paths = new Set();
  for (const item of root.exports) {
    const decl = resolve(item.name, root, item);
    if (!['Mesh', 'Video', 'Game'].includes(decl.type)) fail('RG203', `${decl.name} is not an exportable asset, game or video.`, item);
    if (exports.has(item.name) || paths.has(item.path)) fail('RG202', 'Duplicate export name or path.', item);
    if (item.path.split('/').some(part => !/^[A-Za-z0-9_-][A-Za-z0-9_.-]*$/.test(part) || part.endsWith('.'))) {
      fail('RG203', 'Export paths must be relative and use portable filenames.', item);
    }
    const extension = { Mesh: '.glb', Video: '.mp4', Game: '.html' }[decl.type];
    if (!item.path.endsWith(extension)) fail('RG203', `${decl.type} exports use ${extension}.`, item);
    if (item.fps) {
      if (decl.type !== 'Video') fail('RG203', 'Only video exports accept a frame rate.', item);
      const settings = { ...item, value: item.fps, id: `@export:${item.name}`, refs: new Set(), effects: new Map() };
      requireType(expression(item.fps, { decl: settings, module: root, locals: new Map() }), 'Fps', item.fps);
      declarations.set(settings.id, settings);
      item.settings = settings.id;
    }
    paths.add(item.path);
    exports.set(item.name, { ...item, id: decl.id, type: decl.type });
  }

  const visited = new Set();
  function visit(decl, ancestors = []) {
    if (ancestors.includes(decl.id)) fail('RG201', `Circular declaration dependency through ${[...ancestors, decl.id].join(' → ')}.`, decl);
    if (visited.has(decl.id)) return;
    for (const ref of decl.refs) visit(declarations.get(ref), [...ancestors, decl.id]);
    visited.add(decl.id);
  }
  for (const decl of declarations.values()) visit(decl);

  function effects(decl, rootDecl, chain = [], seen = new Set()) {
    if (seen.has(decl.id)) return;
    seen.add(decl.id);
    if (decl.kind === 'input' && decl !== rootDecl) {
      if (rootDecl.kind === 'video') return;
      fail('RG208', 'Only a video may read a declared take input.', rootDecl, [[...chain, decl.name].join(' → ')]);
    }
    if (decl.kind === 'video' && decl !== rootDecl) {
      fail('RG208', 'Video targets cannot be evaluated inside another declaration.', rootDecl, [[...chain, decl.name].join(' → ')]);
    }
    for (const [effect, call] of decl.effects) {
      if (effect === 'input' && rootDecl.kind === 'input') continue;
      fail('RG208', `${rootDecl.name} reaches a prohibited host operation.`, rootDecl, [
        [...chain, decl.name, call.name].join(' → '),
        `Host call at ${call.loc.file}:${call.loc.line}:${call.loc.column}.`,
      ]);
    }
    for (const ref of decl.refs) effects(declarations.get(ref), rootDecl, [...chain, decl.name], seen);
  }
  for (const decl of declarations.values()) if (!['fn', 'event'].includes(decl.kind)) effects(decl, decl);
  return { declarations, exports };
}

export function reachable(project, ...ids) {
  const result = new Map();
  function add(id) {
    if (!id || result.has(id)) return;
    const decl = project.declarations.get(id);
    result.set(id, decl);
    for (const ref of decl.refs) add(ref);
  }
  for (const id of ids) add(id);
  return result;
}
