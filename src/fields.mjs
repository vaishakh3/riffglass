// A Field is one scalar expression. ColorField groups three in linear
// RGB. A Surface compiles to a compact, serializable instruction array.
// This file runs unchanged inside a standalone browser game.
export function createFields() {
  const limit = 96;
  const inputs = ['u', 'v', 'x', 'y', 'z', 'nx', 'ny', 'nz', 'time', 'facing'];
  const arity = { abs: 1, fract: 1, wave: 1, smooth: 1, saturate: 1,
    add: 2, subtract: 2, multiply: 2, min: 2, max: 2, power: 2, noise: 3, mix: 3 };
  const clamp = value => Math.min(1, Math.max(0, value));
  const cap = 65504;
  const bounded = value => Math.fround(Math.max(-cap, Math.min(cap, value)));
  const fail = (message, location) => { throw Object.assign(new Error(message), { code: 'RG302', location }); };

  const expression = (op, ...args) => ({ op, args });
  function constant(value, loc) {
    if (!Number.isFinite(value) || Math.abs(value) > cap) fail('Field constants range from -65504 to 65504.', loc);
    return expression('value', Math.fround(value));
  }
  function input(name, loc) {
    if (!inputs.includes(name)) fail(`A field input is one of ${inputs.join(', ')}.`, loc);
    return expression(name);
  }
  function color(hex) {
    return [1, 3, 5].map(i => {
      const x = parseInt(hex.slice(i, i + 2), 16) / 255;
      return constant(x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4);
    });
  }
  function operate(type, target, name, [a, b], loc) {
    if (type === 'Surface') {
      const channel = { withMetallic: 'metallic', withRoughness: 'roughness', withEmission: 'emission' }[name];
      return { ...target, [channel]: a };
    }
    if (type === 'ColorField') {
      if (name === 'red') return target[0];
      if (name === 'green') return target[1];
      if (name === 'blue') return target[2];
      return target.map((channel, i) => name === 'multiply' ? expression('multiply', channel, a)
        : name === 'mix' ? expression('mix', channel, a[i], b) : expression(name === 'tint' ? 'multiply' : name, channel, a[i]));
    }
    switch (name) {
      case 'scale': {
        const scaled = a === 1 ? target : expression('multiply', target, constant(a, loc));
        return b ? expression('add', scaled, constant(b, loc)) : scaled;
      }
      case 'smoothstep': {
        if (!(b > a && Number.isFinite(b - a))) fail('smoothstep() needs two increasing edges.', loc);
        const offset = a ? expression('subtract', target, constant(a, loc)) : target;
        return expression('smooth', b - a === 1 ? offset : expression('multiply', offset, constant(1 / (b - a), loc)));
      }
      case 'oneMinus': return expression('subtract', constant(1), target);
      case 'power':
        if (!(a > 0 && a <= 64)) fail('A field exponent must be above zero and at most 64.', loc);
        return expression('power', target, constant(a, loc));
      default: return expression(name, target, ...(a === undefined ? [] : b === undefined ? [a] : [a, b]));
    }
  }
  function noise(x, y, seed, loc) {
    if (!Number.isInteger(seed) || seed < 0 || seed > 65504) fail('A field noise seed is an integer from 0 to 65504.', loc);
    return expression('noise', x, y, constant(seed));
  }

  // Merge shared subexpressions by both identity and value. A repeated
  // expression such as a.add(a) never expands to a tree of copies.
  const programs = new WeakMap();
  function compile(surface, loc) {
    if (programs.has(surface)) return programs.get(surface);
    const code = [], byKey = new Map(), byNode = new Map();
    function emit(node, level = 0) {
      if (!node) return -1;
      if (byNode.has(node)) return byNode.get(node);
      if (level >= limit) fail(`A surface can use up to ${limit} field instructions.`, loc);
      const row = node.op === 'value' ? [node.op, node.args[0]] : [node.op, ...node.args.map(child => emit(child, level + 1))];
      const key = row.join(',');
      if (!byKey.has(key)) {
        if (code.length >= limit) fail(`A surface can use up to ${limit} field instructions.`, loc);
        byKey.set(key, code.push(row) - 1);
      }
      byNode.set(node, byKey.get(key));
      return byKey.get(key);
    }
    const out = [...surface.color, surface.metallic, surface.roughness, ...surface.emission ?? [null, null, null]].map(node => emit(node));
    const program = { code, out };
    if (!valid(program)) fail('Emission fields can depend on UV, position and time. Keep normals and facing in the surface color or material controls.', loc);
    programs.set(surface, program);
    return program;
  }

  // Files can come from another process. Check opcodes, arity, backward
  // references, constant bounds and result types before GPU compilation.
  function valid(program) {
    const { code, out } = program ?? {};
    if (!Array.isArray(code) || !code.length || code.length > limit || !Array.isArray(out) || out.length !== 8) return false;
    const dependent = [];
    for (let i = 0; i < code.length; i++) {
      const row = code[i];
      if (!Array.isArray(row) || !row.length || row.length > 4 || typeof row[0] !== 'string') return false;
      const [op, ...args] = row;
      if (op === 'value') {
        if (args.length !== 1 || !Number.isFinite(args[0]) || Math.abs(args[0]) > cap) return false;
      } else if (inputs.includes(op)) {
        if (args.length) return false;
        dependent[i] = ['facing', 'nx', 'ny', 'nz'].includes(op);
      } else {
        if (!Object.hasOwn(arity, op) || args.length !== arity[op] || !args.every(ref => Number.isInteger(ref) && ref >= 0 && ref < i)) return false;
        if (op === 'power' && !(code[args[1]][0] === 'value' && code[args[1]][1] > 0 && code[args[1]][1] <= 64)) return false;
        if (op === 'noise' && !(code[args[2]][0] === 'value' && Number.isInteger(code[args[2]][1]) && code[args[2]][1] >= 0)) return false;
        dependent[i] = args.some(ref => dependent[ref]);
      }
    }
    return out.every((n, i) => Number.isInteger(n) && n >= (i < 3 ? 0 : -1) && n < code.length &&
      (i < 5 || (n === -1) === (out[5] === -1) && !dependent[n]));
  }

  // The same unsigned integer hash runs in JS, GLSL and WGSL. The top
  // 24 bits map exactly to a single-precision fraction in [0,1).
  function lattice(x, y, seed) {
    let h = Math.imul(x, 0x9e3779b1) ^ Math.imul(y, 0x85ebca77) ^ Math.imul(seed, 0xc2b2ae3d);
    h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
    h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
    return ((h ^ (h >>> 16)) >>> 8) / 16777216;
  }
  const smooth = t => t * t * (3 - 2 * t);
  const mix = (a, b, f) => a + f * (b - a);
  function valueNoise(x, y, seed) {
    const u = Math.floor(x), v = Math.floor(y);
    const fx = smooth(x - u), fy = smooth(y - v);
    return mix(mix(lattice(u, v, seed), lattice(u + 1, v, seed), fx),
      mix(lattice(u, v + 1, seed), lattice(u + 1, v + 1, seed), fx), fy);
  }
  const samplers = new WeakMap();
  function sampler(program) {
    if (samplers.has(program)) return samplers.get(program);
    if (!valid(program)) fail('Invalid field program.');
    const { code, out } = program;
    const values = new Float32Array(code.length);
    const zero = [0, 0, 0];
    function sample(u, v, time = 0, point = zero, normal = zero, facing = 1) {
      for (let i = 0; i < code.length; i++) {
        const row = code[i];
        const a = values[row[1]], b = values[row[2]];
        let result;
        switch (row[0]) {
          case 'value': result = row[1]; break;
          case 'u': result = u; break;
          case 'v': result = v; break;
          case 'time': result = time; break;
          case 'x': result = point[0]; break;
          case 'y': result = point[1]; break;
          case 'z': result = point[2]; break;
          case 'nx': result = normal[0]; break;
          case 'ny': result = normal[1]; break;
          case 'nz': result = normal[2]; break;
          case 'facing': result = clamp(facing); break;
          case 'abs': result = Math.abs(a); break;
          case 'fract': result = a - Math.floor(a); break;
          case 'saturate': result = clamp(a); break;
          case 'smooth': result = smooth(clamp(a)); break;
          case 'wave': result = 0.5 + 0.5 * Math.sin((a - Math.floor(a)) * 2 * Math.PI); break;
          case 'power': result = Math.max(0, a) ** b; break;
          case 'add': result = a + b; break;
          case 'subtract': result = a - b; break;
          case 'multiply': result = a * b; break;
          case 'min': result = Math.min(a, b); break;
          case 'max': result = Math.max(a, b); break;
          case 'mix': result = mix(a, b, clamp(values[row[3]])); break;
          case 'noise': result = valueNoise(a, b, values[row[3]]); break;
        }
        values[i] = bounded(result);
      }
      return {
        color: [clamp(values[out[0]]), clamp(values[out[1]]), clamp(values[out[2]])],
        ...(out[3] >= 0 && { metallic: clamp(values[out[3]]) }),
        ...(out[4] >= 0 && { roughness: clamp(values[out[4]]) }),
        ...(out[5] >= 0 && { emission: [Math.max(0, values[out[5]]), Math.max(0, values[out[6]]), Math.max(0, values[out[7]])] }),
      };
    }
    samplers.set(program, sample);
    return sample;
  }

  function flat(program) {
    return program.code.every(([op]) => !inputs.includes(op) || op === 'u' || op === 'v' || op === 'time');
  }
  function bakeKey(program, size, map, time, loc) {
    if (!flat(program)) fail('A baked surface can depend only on u, v and time.', loc);
    if (!['color', 'surface', 'glow'].includes(map)) fail('Select color, surface or glow for a baked surface.', loc);
    if (map === 'glow' && program.out[5] < 0) fail('A baked glow map needs withEmission().', loc);
    if (![16, 32, 64, 128, 256, 512, 1024].includes(size)) fail('A baked field image needs a power of two from 16 to 1024.', loc);
    let a = 2166136261, b = 0x9e3779b9;
    const text = JSON.stringify([program, map, size, Math.fround(time)]);
    for (let i = 0; i < text.length; i++) {
      a = Math.imul(a ^ text.charCodeAt(i), 16777619);
      b = Math.imul(b ^ text.charCodeAt(i), 0x85ebca77);
    }
    return 'baked/field-' + (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0');
  }
  const encoded = v => Math.round(255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * clamp(v) ** (1 / 2.4) - 0.055));
  function bake(program, size, map, time) {
    const sample = sampler(program);
    const pixels = new Uint8Array(4 * size * size);
    for (let row = 0, at = 0; row < size; row++) {
      for (let col = 0; col < size; col++, at += 4) {
        const value = sample((col + 0.5) / size, (row + 0.5) / size, time);
        if (map === 'surface') {
          pixels[at] = 255;
          pixels[at + 1] = Math.round(255 * (value.roughness ?? 1));
          pixels[at + 2] = Math.round(255 * (value.metallic ?? 1));
        } else {
          const rgb = map === 'glow' ? value.emission : value.color;
          for (let c = 0; c < 3; c++) pixels[at + c] = encoded(rgb[c]);
        }
        pixels[at + 3] = 255;
      }
    }
    return pixels;
  }

  return { constant, input, color, noise, operate, compile, valid, sampler, flat, bake, bakeKey };
}
