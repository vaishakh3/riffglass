import { Diagnostic } from './diagnostic.mjs';

const precedence = new Map([
  ['||', 1], ['&&', 2], ['==', 3], ['!=', 3], ['<', 4], ['<=', 4], ['>', 4], ['>=', 4],
  ['+', 5], ['-', 5], ['*', 6], ['/', 6], ['%', 6],
]);

export function tokenize(file, source, includeComments = false) {
  const pattern = /[ \t\r\n]+|\/\/[^\n]*|"(?:[^"\\\r\n]|\\.)*"|\d+(?:\.\d+)?(?:[A-Za-z_]\w*)?|[A-Za-z_][\w]*|->|=>|==|!=|<=|>=|&&|\|\||[(){}\[\],:.;=+*/%<>!-]|[^]/gyu;
  const result = [];
  let line = 1;
  let column = 1;
  for (const match of source.matchAll(pattern)) {
    const value = match[0];
    const loc = { file, line, column, length: value.length };
    const lines = value.split('\n');
    line += lines.length - 1;
    column = lines.length > 1 ? lines.at(-1).length + 1 : column + value.length;
    if (/^\s/.test(value)) continue;
    if (value.startsWith('//')) {
      if (includeComments) result.push({ kind: 'comment', value, loc });
      continue;
    }
    if (value.startsWith('"')) {
      try {
        result.push({ kind: 'string', value: JSON.parse(value), loc });
      } catch {
        throw new Diagnostic('RG100', 'Invalid string escape.', loc);
      }
    } else if (/^\d/.test(value)) {
      if (!/^\d+(?:\.\d+)?(?:fps|ms|deg|px|m|s)?$/.test(value)) {
        throw new Diagnostic('RG100', `Invalid numeric literal ${value}.`, loc);
      }
      result.push({ kind: 'number', value, loc });
    }
    else if (/^[A-Za-z_]/.test(value)) result.push({ kind: 'name', value, loc });
    else if (/^(?:->|=>|==|!=|<=|>=|&&|\|\||[(){}\[\],:.;=+*/%<>!-])$/.test(value)) {
      result.push({ kind: value, value, loc });
    } else throw new Diagnostic('RG100', `Unexpected character ${JSON.stringify(value)}.`, loc);
  }
  result.push({ kind: 'eof', value: '<end of file>', loc: { file, line, column, length: 1 } });
  return result;
}

export function parse(file, source, onDeclaration) {
  const tokens = tokenize(file, source);
  let index = 0;
  const current = () => tokens[index];
  const kinds = new Set(['number', 'name', 'string', 'eof']);
  const is = (value, offset = 0) => {
    const token = tokens[index + offset];
    return token && (token.kind === value || (!kinds.has(value) && token.kind === 'name' && token.value === value));
  };
  const take = value => is(value) ? tokens[index++] : undefined;
  function expect(value, note) {
    const token = take(value);
    if (!token) {
      const actual = current();
      const context = { kind: 'syntax', expected: value, actual: String(actual.value).slice(0, 120) };
      if (note) context.suggestion = note;
      throw new Diagnostic('RG101', `Expected ${value}, found ${JSON.stringify(actual.value)}.`, actual.loc, note ? [note] : [], context);
    }
    return token;
  }

  function commaList(end, item) {
    const values = [];
    while (!is(end)) {
      values.push(item());
      if (!take(',')) break;
    }
    expect(end);
    return values;
  }

  function type(names) {
    const { value: name, loc } = expect('name');
    names.push({ name, loc });
    if (!take('<')) return name;
    const args = [];
    do args.push(type(names)); while (take(','));
    // `List<Int>=[]` reads `>=` as one token; in a type it is a closing bracket and then an equals sign.
    if (is('>=')) {
      const { loc } = current();
      tokens[index] = { kind: '=', value: '=', loc: { ...loc, column: loc.column + 1, length: 1 } };
    } else expect('>');
    return `${name}<${args.join(',')}>`;
  }

  function attachType(node, key) {
    const typeNames = [];
    node[key] = type(typeNames);
    node[`${key}Names`] = typeNames;
  }

  function parameter() {
    const { value: name, loc } = expect('name');
    expect(':');
    const parameter = { name, loc };
    attachType(parameter, 'annotation');
    parameter.fallback = take('=') ? expression() : undefined;
    return parameter;
  }

  // A whole, short list of numeric labels demonstrates the call syntax.
  // Never copy strings or the beginning of a longer expression into a note.
  function callNote() {
    const labels = new Map();
    let at = index, example = '', typed = is('name', 2) && is('=', 3);
    while (tokens[index - 1]?.kind === '(' && labels.size < 4) {
      const key = tokens[at++], op = tokens[at++];
      if (key?.kind !== 'name' || ![':', '='].includes(op?.kind) || labels.has(key.value)) break;
      if (op.kind === ':' && tokens[at]?.kind === 'name' && tokens[at + 1]?.kind === '=') {
        typed = true;
        at += 2;
      }
      const value = tokens[at++], end = tokens[at++];
      if (value?.kind !== 'number' || key.value.length + value.value.length > 40) break;
      labels.set(key.value, value.value);
      if (end?.kind === ')') {
        const list = [...labels].map(([name, number]) => name + ' = ' + number).join(', ');
        if (list.length <= 52) example = ', e.g. ' + list;
      }
      if (end?.kind !== ',') break;
    }
    return (typed ? 'Omit types. ' : '') + 'Calls use name = value' + example + '. Declarations use name: Type.';
  }

  function args() {
    return commaList(')', () => {
      if (is('name') && is(':', 1)) {
        const parameter = current().value.slice(0, 120);
        const suggestion = callNote();
        throw new Diagnostic('RG101', 'Expected ), found ":".', tokens[index + 1].loc, [suggestion],
          { kind: 'argument-label', parameter, actual: ':', expected: '=', suggestion });
      }
      const label = is('name') && is('=', 1) ? expect('name') : undefined;
      if (label) expect('=');
      return { name: label?.value, nameLoc: label?.loc, value: expression() };
    });
  }

  function atom() {
    const token = current();
    const { loc } = token;
    if (take('(')) {
      const result = expression();
      expect(')');
      return result;
    }
    if (take('[')) return { kind: 'list', items: commaList(']', expression), loc };
    if (take('number')) {
      const [, value, unit] = /^(\d+(?:\.\d+)?)(.*)$/.exec(token.value);
      return { kind: 'number', value, unit, loc };
    }
    if (take('string')) return { kind: 'string', value: token.value, loc };
    if (take('true') || take('false')) return { kind: 'bool', value: token.value === 'true', loc };
    const name = expect('name').value;
    if (take('=>')) return { kind: 'lambda', name, body: expression(), loc };
    return { kind: 'name', name, loc };
  }

  function prefix() {
    const operator = take('-') ?? take('!');
    if (operator) {
      const value = prefix();
      const node = { kind: 'unary', op: operator.value, value, loc: operator.loc };
      // Parentheses disappear from the AST. Keep the closing token in -(1)
      // so a signed control literal can be replaced as a balanced unit.
      const last = tokens[index - 1];
      if (node.op === '-' && value.kind === 'number' && last.kind === ')') node.operandEnd = last.loc;
      return node;
    }
    let left = atom();
    while (true) {
      if (take('(')) left = { kind: 'call', callee: left, args: args(), loc: left.loc };
      else if (take('.')) {
        const { value: name, loc } = expect('name');
        let generic;
        let genericLoc;
        let generics;
        if (name === 'events' && take('<')) {
          ({ value: generic, loc: genericLoc } = expect('name'));
          expect('>');
        } else if (is('<')) {
          // `store.with<A, B>(` names record types. Anything else after `<` is a comparison.
          let end = 1;
          while (tokens[index + end]?.kind === 'name' && is(',', end + 1)) end += 2;
          if (tokens[index + end]?.kind === 'name' && is('>', end + 1) && is('(', end + 2)) {
            index++;
            generics = commaList('>', () => expect('name'));
          }
        }
        left = take('(')
          ? { kind: 'method', target: left, name, generic, genericLoc, ...(generics && { generics }), args: args(), loc }
          : { kind: 'field', target: left, name, loc };
      } else return left;
    }
  }

  function expression(min = 0) {
    let left = prefix();
    while (precedence.has(current().value) && current().kind === current().value && precedence.get(current().value) >= min) {
      const { value: op, loc } = tokens[index++];
      left = { kind: 'binary', op, loc, left, right: expression(precedence.get(op) + 1) };
    }
    return left;
  }

  function block() {
    expect('{');
    const body = [];
    while (!take('}')) {
      const loc = current().loc;
      const word = expect('name').value;
      if (['playSound', 'playSoundAt'].includes(word) && take('(')) {
        body.push({ kind: 'sound-cue', name: word, args: args(), loc });
        take(';');
        continue;
      }
      switch (word) {
        case 'let':
        case 'var': {
          const { value: name, loc: nameLoc } = expect('name');
          const binding = { kind: word, name, nameLoc, loc };
          if (take(':')) attachType(binding, 'annotation');
          expect('=');
          binding.value = expression();
          body.push(binding);
          break;
        }
        case 'return':
        case 'sequence':
          body.push({ kind: word, value: expression(), loc });
          break;
        case 'if': {
          const condition = expression();
          const then = block();
          const otherwise = take('else') ? block() : [];
          body.push({ kind: 'if', condition, then, otherwise, loc });
          break;
        }
        case 'for': {
          const { value: name, loc: nameLoc } = expect('name');
          expect('in');
          const iterable = expression();
          body.push({ kind: 'for', name, nameLoc, iterable, body: block(), loc });
          break;
        }
        case 'while': {
          const condition = expression();
          body.push({ kind: word, condition, body: block(), loc });
          break;
        }
        case 'match': {
          const value = expression();
          expect('{');
          const arms = [];
          while (!take('}')) {
            const { value: name, loc } = expect('name');
            const bindings = take('(') ? commaList(')', () => expect('name')) : [];
            arms.push({ name, loc, bindings: bindings.map(binding => binding.value),
              bindingLocations: bindings.map(binding => binding.loc), body: block() });
            take(',');
          }
          body.push({ kind: word, value, arms, loc });
          break;
        }
        case 'emit': {
          const { value: name, loc: nameLoc } = expect('name');
          expect('(');
          body.push({ kind: 'emit', name, nameLoc, args: args(), loc });
          break;
        }
        default:
          if (word === 'const' && is('name') && (is('=', 1) || is(':', 1))) {
            const name = current().value;
            const start = name.length <= 30 ? 'let ' + name : 'let';
            const suggestion = 'Use ' + start + ' here. Keep const at module level.';
            throw new Diagnostic('RG101', 'Unknown statement const.', loc, [suggestion],
              { kind: 'local-binding', actual: word, expected: 'let', suggestion });
          }
          if (!take('=')) throw new Diagnostic('RG101', `Unknown statement ${word}.`, loc);
          body.push({ kind: 'assign', name: word, value: expression(), loc });
      }
      take(';');
    }
    return body;
  }

  const declarations = [];
  while (!is('eof')) {
    const start = current().loc;
    const pub = Boolean(take('pub'));
    const { value: kind, loc } = expect('name');
    if ((kind === 'import' || kind === 'include') && is('string')) {
      const suggestion = 'Write use "parts.rg" and mark shared declarations pub in that module.';
      throw new Diagnostic('RG101', `Unknown declaration ${kind}.`, loc, [suggestion],
        { kind: 'module', expected: 'use', actual: kind, suggestion });
    }
    if (kind === 'use') declarations.push({ kind, path: expect('string').value, loc });
    else if (kind === 'export') {
      const { value: name, loc: nameLoc } = expect('name');
      if (is('(') && is(')', 1) && is('to', 2)) {
        const suggestion = 'Export a name without parentheses. Call a recipe that needs arguments in a separate const.';
        throw new Diagnostic('RG101', 'Expected to, found "(".', current().loc, [suggestion],
          { kind: 'export', expected: 'to', actual: '()', suggestion });
      }
      expect('to', 'Write export Name to "model.glb" or export Film to "film.mp4" at 24fps.');
      const path = expect('string').value;
      const fps = take('at') ? expression() : undefined;
      declarations.push({ kind, name, nameLoc, path, fps, loc });
    } else {
      const { value: name, loc: nameLoc } = expect('name');
      const decl = { kind, name, nameLoc, pub, loc };
      if (['asset', 'fn', 'rule', 'on', 'event', 'record', 'system', 'message'].includes(kind)) {
        if (['fn', 'record'].includes(kind) && take('<')) {
          decl.typeParams = commaList('>', () => {
            const parameter = expect('name');
            // fn same<T: Equal>(…) asks for a type that == can compare.
            return kind === 'fn' && take(':') ? { ...parameter, bound: expect('name') } : parameter;
          });
        }
        expect('(');
        decl.params = commaList(')', parameter);
        if (['asset', 'fn', 'system'].includes(kind)) {
          expect('->');
          attachType(decl, 'result');
        }
        if (kind === 'message') {
          expect('=');
          const { value, loc: textLoc } = expect('string');
          Object.assign(decl, { template: value, templateLoc: textLoc });
        } else if (!['event', 'record'].includes(kind)) decl.body = block();
      } else if (kind === 'enum') {
        if (take('<')) decl.typeParams = commaList('>', () => expect('name'));
        expect('{');
        decl.variants = commaList('}', () => {
          const { value: name, loc } = expect('name');
          return { name, loc, params: take('(') ? commaList(')', parameter) : [] };
        });
      } else if (kind === 'game' && take('{')) {
        decl.grid = [];
        while (!take('}')) {
          const { value: name, loc } = expect('name');
          expect('=');
          decl.grid.push({ name, loc, value: expression() });
          take(';');
        }
      } else if (kind === 'video') decl.body = block();
      else if (['const', 'input', 'game', 'sound'].includes(kind)) {
        if (take(':')) attachType(decl, 'annotation');
        expect('=');
        decl.value = expression();
      } else throw new Diagnostic('RG101', `Unknown declaration ${kind}.`, loc);
      declarations.push(decl);
    }
    take(';');
    // Tooling needs exact spans (including pub and any terminator). Keep
    // this trivia out of the AST, executable program and fingerprints.
    onDeclaration?.(declarations.at(-1), start, tokens[index - 1].loc);
  }
  return declarations;
}
