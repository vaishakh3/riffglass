import { Diagnostic } from './diagnostic.mjs';

const precedence = new Map([
  ['||', 1], ['&&', 2], ['==', 3], ['!=', 3], ['<', 4], ['<=', 4], ['>', 4], ['>=', 4],
  ['+', 5], ['-', 5], ['*', 6], ['/', 6], ['%', 6],
]);

function tokenize(file, source) {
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
    if (/^\s|^\/\//.test(value)) continue;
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

export function parse(file, source) {
  const tokens = tokenize(file, source);
  let index = 0;
  const current = () => tokens[index];
  const kinds = new Set(['number', 'name', 'string', 'eof']);
  const is = (value, offset = 0) => {
    const token = tokens[index + offset];
    return token && (token.kind === value || (!kinds.has(value) && token.kind === 'name' && token.value === value));
  };
  const take = value => is(value) ? tokens[index++] : undefined;
  function expect(value) {
    const token = take(value);
    if (!token) throw new Diagnostic('RG101', `Expected ${value}, found ${JSON.stringify(current().value)}.`, current().loc);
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

  function type() {
    const name = expect('name').value;
    if (!take('<')) return name;
    return `${name}<${commaList('>', type).join(',')}>`;
  }

  function parameter() {
    const { value: name, loc } = expect('name');
    expect(':');
    const annotation = type();
    const fallback = take('=') ? expression() : undefined;
    return { name, loc, annotation, fallback };
  }

  function args() {
    return commaList(')', () => {
      const name = is('name') && is('=', 1) ? expect('name').value : undefined;
      if (name) expect('=');
      return { name, value: expression() };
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
    if (operator) return { kind: 'unary', op: operator.value, value: prefix(), loc: operator.loc };
    let left = atom();
    while (true) {
      if (take('(')) left = { kind: 'call', callee: left, args: args(), loc: left.loc };
      else if (take('.')) {
        const { value: name, loc } = expect('name');
        let generic;
        if (name === 'events' && take('<')) {
          generic = expect('name').value;
          expect('>');
        }
        left = take('(')
          ? { kind: 'method', target: left, name, generic, args: args(), loc }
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
      switch (word) {
        case 'let':
        case 'var': {
          const name = expect('name').value;
          const annotation = take(':') ? type() : undefined;
          expect('=');
          body.push({ kind: word, name, annotation, value: expression(), loc });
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
          const name = expect('name').value;
          expect('in');
          const iterable = expression();
          body.push({ kind: 'for', name, iterable, body: block(), loc });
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
            const bindings = take('(') ? commaList(')', () => expect('name').value) : [];
            arms.push({ name, loc, bindings, body: block() });
            take(',');
          }
          body.push({ kind: word, value, arms, loc });
          break;
        }
        case 'emit': {
          const name = expect('name').value;
          expect('(');
          body.push({ kind: 'emit', name, args: args(), loc });
          break;
        }
        default:
          if (!take('=')) throw new Diagnostic('RG101', `Unknown statement ${word}.`, loc);
          body.push({ kind: 'assign', name: word, value: expression(), loc });
      }
      take(';');
    }
    return body;
  }

  const declarations = [];
  while (!is('eof')) {
    const pub = Boolean(take('pub'));
    const { value: kind, loc } = expect('name');
    if (kind === 'use') declarations.push({ kind, path: expect('string').value, loc });
    else if (kind === 'export') {
      const name = expect('name').value;
      expect('to');
      const path = expect('string').value;
      const fps = take('at') ? expression() : undefined;
      declarations.push({ kind, name, path, fps, loc });
    } else {
      const name = expect('name').value;
      const decl = { kind, name, pub, loc };
      if (['asset', 'fn', 'rule', 'on', 'event', 'record', 'system'].includes(kind)) {
        expect('(');
        decl.params = commaList(')', parameter);
        if (['asset', 'fn', 'system'].includes(kind)) {
          expect('->');
          decl.result = type();
        }
        if (!['event', 'record'].includes(kind)) decl.body = block();
      } else if (kind === 'enum') {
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
      else if (['const', 'input', 'game'].includes(kind)) {
        decl.annotation = take(':') ? type() : undefined;
        expect('=');
        decl.value = expression();
      } else throw new Diagnostic('RG101', `Unknown declaration ${kind}.`, loc);
      declarations.push(decl);
    }
    take(';');
  }
  return declarations;
}
