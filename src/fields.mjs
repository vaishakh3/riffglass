// A Field is one scalar expression. ColorField groups three in linear
// RGB. A Surface compiles to a compact, serializable instruction array.
// This file runs unchanged inside a standalone browser game.
export function createFields() {
  const limit = 96, bakeLimit = 512;
  const inputs = ['u', 'v', 'x', 'y', 'z', 'nx', 'ny', 'nz', 'time', 'facing'];
  const arity = { abs: 1, fract: 1, wave: 1, smooth: 1, saturate: 1,
    add: 2, subtract: 2, multiply: 2, divide: 2, hypot: 2, atan2: 2, min: 2, max: 2, power: 2, noise: 3, mix: 3 };
  const clamp = value => Math.min(1, Math.max(0, value));
  const divide = (a, b) => Math.abs(b) < 1e-20 ? 0 : a / b;
  const angle = (y, x) => y === 0 ? (x < 0 ? Math.PI : 0) : Math.atan2(y, x);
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
  function compile(surface, loc, baking = false) {
    const max = baking ? bakeLimit : limit;
    function tooLarge() {
      fail(baking ? `A texture bake can use up to ${max} field instructions.` :
        `A live surface can use up to ${max} field instructions. Use bakeSurface() for a larger UV pattern.`, loc);
    }
    const saved = programs.get(surface);
    if (saved) {
      if (saved.code.length > max) tooLarge();
      return saved;
    }
    const code = [], byKey = new Map(), byNode = new Map();
    function emit(node, level = 0) {
      if (!node) return -1;
      if (byNode.has(node)) return byNode.get(node);
      if (level >= max) tooLarge();
      const row = node.op === 'value' ? [node.op, node.args[0]] : [node.op, ...node.args.map(child => emit(child, level + 1))];
      const key = row.join(',');
      if (!byKey.has(key)) {
        if (code.length >= max) tooLarge();
        byKey.set(key, code.push(row) - 1);
      }
      byNode.set(node, byKey.get(key));
      return byKey.get(key);
    }
    const out = [...surface.color, surface.metallic, surface.roughness, ...surface.emission ?? [null, null, null]].map(node => emit(node));
    const program = { code, out };
    if (!checked(program, max)) fail('Emission fields can depend on UV, position and time. Keep normals and facing in the surface color or material controls.', loc);
    programs.set(surface, program);
    return program;
  }

  // Files can come from another process. Check opcodes, arity, backward
  // references, constant bounds and result types before GPU compilation.
  const valid = program => checked(program, limit);
  function checked(program, max) {
    const { code, out } = program ?? {};
    if (!Array.isArray(code) || !code.length || code.length > max || !Array.isArray(out) || out.length !== 8) return false;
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
    function sample(u, v, time = 0, point = zero, normal = zero, facing = 1, signed = false) {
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
          case 'divide': result = divide(a, b); break;
          case 'hypot': result = Math.hypot(a, b); break;
          case 'atan2': result = angle(a, b); break;
          case 'min': result = Math.min(a, b); break;
          case 'max': result = Math.max(a, b); break;
          case 'mix': result = mix(a, b, clamp(values[row[3]])); break;
          case 'noise': result = valueNoise(a, b, values[row[3]]); break;
        }
        values[i] = bounded(result);
      }
      if (signed) return [values[out[0]], values[out[1]], values[out[2]]];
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

  // GL multiplies the primary UVs in its vertex shader. Independent
  // layouts already include repeat scale in their per-corner coordinates.
  const placed = new WeakMap();
  function forPart(part) {
    if (placed.has(part)) return placed.get(part);
    const read = sampler(part.fields);
    const times = !part.placements && part.repeat;
    const sample = !times ? read : (u, v, time, point, normal, facing) =>
      read(u * times[0], v * times[1], time, point, normal, facing);
    placed.set(part, sample);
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
  // Bake one scanline at a time, up to 512 × 1024 floats. Each
  // instruction runs a tight contiguous loop, with a float store at
  // every step just like sampler(). Reuse expressions independent of
  // v for the entire image. No generated JS or extra GPU uniforms.
  function bake(program, size, map, time = 0) {
    if (!checked(program, bakeLimit) || !flat(program)) fail('Invalid texture field program.');
    const { code, out } = program;
    const data = code.map(() => new Float32Array(size));
    const rows = [], varying = [];
    for (const [i, [op, a, b, c]] of code.entries()) {
      const x = data[a], y = data[b], z = data[c], dest = data[i];
      varying[i] = op === 'v' || (op !== 'value' && !!(varying[a] || varying[b] || varying[c]));
      if (varying[i]) rows.push(i);
      // Keep the scalar and vector paths bit-identical, including
      // saturation *before* storage and IEEE rounding to f32.
      if (op === 'value') dest.fill(a);
      else if (op === 'time') dest.fill(bounded(time));
      else if (op === 'u') for (let j = 0; j < size; j++) dest[j] = (j + 0.5) / size;
      else if (!varying[i]) run(op, dest, x, y, z);
    }
    function run(op, dest, x, y, z) {
      switch (op) {
        case 'abs': for (let j = 0; j < size; j++) dest[j] = Math.abs(x[j]); break;
        case 'fract': for (let j = 0; j < size; j++) dest[j] = x[j] - Math.floor(x[j]); break;
        case 'saturate': for (let j = 0; j < size; j++) dest[j] = clamp(x[j]); break;
        case 'smooth': for (let j = 0; j < size; j++) dest[j] = smooth(clamp(x[j])); break;
        case 'wave': for (let j = 0; j < size; j++) dest[j] = 0.5 + 0.5 * Math.sin((x[j] - Math.floor(x[j])) * 2 * Math.PI); break;
        case 'power': for (let j = 0; j < size; j++) dest[j] = bounded(Math.max(0, x[j]) ** y[j]); break;
        case 'add': for (let j = 0; j < size; j++) dest[j] = bounded(x[j] + y[j]); break;
        case 'subtract': for (let j = 0; j < size; j++) dest[j] = bounded(x[j] - y[j]); break;
        case 'multiply': for (let j = 0; j < size; j++) dest[j] = bounded(x[j] * y[j]); break;
        case 'divide': for (let j = 0; j < size; j++) dest[j] = bounded(divide(x[j], y[j])); break;
        case 'hypot': for (let j = 0; j < size; j++) dest[j] = bounded(Math.hypot(x[j], y[j])); break;
        case 'atan2': for (let j = 0; j < size; j++) dest[j] = angle(x[j], y[j]); break;
        case 'min': for (let j = 0; j < size; j++) dest[j] = Math.min(x[j], y[j]); break;
        case 'max': for (let j = 0; j < size; j++) dest[j] = Math.max(x[j], y[j]); break;
        case 'mix': for (let j = 0; j < size; j++) dest[j] = bounded(mix(x[j], y[j], clamp(z[j]))); break;
        case 'noise': for (let j = 0; j < size; j++) dest[j] = valueNoise(x[j], y[j], z[j]); break;
      }
    }
    const pixels = new Uint8Array(4 * size * size);
    const base = map === 'glow' ? 5 : 0;
    for (let row = 0, at = 0; row < size; row++) {
      for (const i of rows) {
        const [op, a, b, c] = code[i];
        if (op === 'v') data[i].fill((row + 0.5) / size);
        else run(op, data[i], data[a], data[b], data[c]);
      }
      for (let col = 0; col < size; col++, at += 4) {
        if (map === 'surface') {
          pixels[at] = 255;
          pixels[at + 1] = out[4] < 0 ? 255 : Math.round(255 * clamp(data[out[4]][col]));
          pixels[at + 2] = out[3] < 0 ? 255 : Math.round(255 * clamp(data[out[3]][col]));
        } else {
          for (let c = 0; c < 3; c++) pixels[at + c] = encoded(clamp(data[out[base + c]][col]));
        }
        pixels[at + 3] = 255;
      }
    }
    return pixels;
  }

  const layouts = new WeakMap();
  function layout(program) {
    if (layouts.has(program)) return layouts.get(program);
    if (!valid(program)) fail('Invalid field program.');
    const data = new Float32Array(limit);
    let count = 0;
    const rows = program.code.map(row => {
      if (row[0] !== 'value') return row;
      data[count] = row[1];
      return ['value', count++];
    });
    const result = { data, rows, out: program.out, key: JSON.stringify([rows, program.out]) };
    layouts.set(program, result);
    return result;
  }

  function shaderCode(variants, dialect) {
    const wg = dialect === 'wgsl';
    const v2 = wg ? 'vec2f' : 'vec2', v3 = wg ? 'vec3f' : 'vec3';
    const float = wg ? 'f32' : 'float', uint = wg ? 'u32' : 'uint';
    const decl = wg ? 'let' : 'float';
    const lines = [wg ? 'struct FieldSample { color: vec3f, factors: vec2f, emission: vec3f }' :
      'precision highp int; struct FieldSample { vec3 color; vec2 factors; vec3 emission; }; uniform vec4 fieldValues[24]; uniform int fieldIndex; uniform float fieldClock;'];
    if (variants.some(({ rows }) => rows.some(([op]) => op === 'noise'))) {
      lines.push(wg ? 'fn fieldHash(p: vec2f, seed: f32) -> f32 { var h = (bitcast<u32>(i32(p.x)) * 0x9e3779b1u) ^ (bitcast<u32>(i32(p.y)) * 0x85ebca77u) ^ (u32(seed) * 0xc2b2ae3du);' :
        'float fieldHash(vec2 p, float seed) { uint h = uint(int(p.x)) * 0x9e3779b1u ^ uint(int(p.y)) * 0x85ebca77u ^ uint(seed) * 0xc2b2ae3du;',
      'h = (h ^ (h >> 16u)) * 0x7feb352du;',
      'h = (h ^ (h >> 15u)) * 0x846ca68bu;',
      `return ${float}((h ^ (h >> 16u)) >> 8u) / 16777216.0; }`,
      wg ? 'fn fieldNoise(x: f32, y: f32, seed: f32) -> f32 {' : 'float fieldNoise(float x, float y, float seed) {',
      `${wg ? 'let' : v2} pos = ${v2}(x, y);`,
      `${wg ? 'let' : v2} base = floor(pos);`,
      `${wg ? 'let' : v2} f = smoothstep(${v2}(0.0), ${v2}(1.0), fract(pos));`,
      `return mix(mix(fieldHash(base, seed), fieldHash(base + ${v2}(1.0, 0.0), seed), f.x),`,
      `mix(fieldHash(base + ${v2}(0.0, 1.0), seed), fieldHash(base + ${v2}(1.0), seed), f.x), f.y); }`);
    }
    if (variants.some(({ rows }) => rows.some(([op]) => op === 'divide'))) {
      lines.push(wg ? 'fn fieldDivide(a: f32, b: f32) -> f32 {' : 'float fieldDivide(float a, float b) {',
        'if (abs(b) < 1e-20) { return 0.0; } return a / b; }');
    }
    if (variants.some(({ rows }) => rows.some(([op]) => op === 'atan2'))) {
      // Range reduction to ±π/8 keeps the degree 17 series within 4e-9
      // before rounding. Native atan(y, x) also leaves x = 0 undefined in GLSL.
      const series = Array.from({ length: 9 }, (_, i) => (i % 2 ? -1 : 1) / (2 * i + 1))
        .reduceRight((tail, value) => `${value.toFixed(12)} + q * (${tail})`);
      lines.push(wg ? 'fn fieldAtan2(y: f32, x: f32) -> f32 {' : 'float fieldAtan2(float y, float x) {',
        'if (y == 0.0) { if (x < 0.0) { return 3.14159265359; } return 0.0; }',
        'if (x == 0.0) { return sign(y) * 1.57079632679; }',
        `${decl} r = min(abs(x), abs(y)) / max(abs(x), abs(y));`,
        `${decl} t = (r - 0.41421356237) / (1.0 + 0.41421356237 * r);`,
        `${decl} q = t * t;`,
        `${wg ? 'var' : 'float'} angle = 0.39269908170 + t * (${series});`,
        'if (abs(y) > abs(x)) { angle = 1.57079632679 - angle; }',
        'if (x < 0.0) { angle = 3.14159265359 - angle; } return sign(y) * angle; }');
    }
    if (variants.some(({ rows }) => rows.some(([op]) => op === 'wave'))) {
      // Software GPU sine approximations can move a smooth threshold by
      // 1e-4. Fold to a quarter-cycle and evaluate sin to degree 13.
      lines.push(wg ? 'fn fieldWave(turn: f32) -> f32 {' : 'float fieldWave(float turn) {',
        `${decl} x = 6.28318530718 * (0.25 - abs(fract(fract(turn) + 0.25) - 0.5));`,
        `${decl} q = x * x;`,
        'return 0.5 + (0.5 * x) * (1.0 + q * (-0.16666666667 + q * (0.008333333333 + q * (-0.0001984126984 +',
        'q * (0.00000275573192 + q * (-0.0000000250521084 + q * 0.000000000160590438)))))); }');
    }
    lines.push(wg ?
      'fn fieldAt(slot: u32, uv: vec2f, point: vec3f, axis: vec3f, facing: f32, seconds: f32, factors: vec2f, glow: vec3f, fieldValues: array<vec4f, 24>) -> FieldSample {' :
      'FieldSample fieldAt(int slot, vec2 uv, vec3 point, vec3 axis, float facing, float seconds, vec2 factors, vec3 glow) {');
    const coordinates = { u: 'uv.x', v: 'uv.y', x: 'point.x', y: 'point.y', z: 'point.z',
      nx: 'axis.x', ny: 'axis.y', nz: 'axis.z', facing: 'clamp(facing, 0.0, 1.0)', time: 'seconds' };
    const read = i => 'f' + i;
    const unit = i => `clamp(f${i}, 0.0, 1.0)`;
    const formula = ([op, a, b, c]) => {
      if (Object.hasOwn(coordinates, op)) return coordinates[op];
      switch (op) {
        case 'value': return `fieldValues[${a >> 2}].${'xyzw'[a & 3]}`;
        case 'abs': case 'fract': return `${op}(f${a})`;
        case 'smooth': return `smoothstep(0.0, 1.0, f${a})`;
        case 'saturate': return unit(a);
        case 'wave': return `fieldWave(f${a})`;
        case 'power': return `pow(max(0.0, f${a}), f${b})`;
        case 'add': return `f${a} + f${b}`;
        case 'subtract': return `f${a} - f${b}`;
        case 'multiply': return `f${a} * f${b}`;
        case 'divide': return `fieldDivide(f${a}, f${b})`;
        case 'hypot': return `length(${v2}(f${a}, f${b}))`;
        case 'atan2': return `fieldAtan2(f${a}, f${b})`;
        case 'min': case 'max': return `${op}(f${a}, f${b})`;
        case 'mix': return `mix(f${a}, f${b}, ${unit(c)})`;
        case 'noise': return `fieldNoise(f${a}, f${b}, f${c})`;
      }
    };
    for (let i = 0; i < variants.length; i++) {
      const { rows, out } = variants[i];
      lines.push(`if (slot == ${wg ? uint + '(' + (i + 1) + ')' : i + 1}) {`);
      for (let j = 0; j < rows.length; j++) lines.push(`${decl} f${j} = clamp(${formula(rows[j])}, -65504.0, 65504.0);`);
      const metal = out[3] < 0 ? 'factors.x' : unit(out[3]);
      const rough = out[4] < 0 ? 'factors.y' : unit(out[4]);
      const glow = out[5] < 0 ? 'glow' : `max(${v3}(0.0), ${v3}(${out.slice(5).map(read).join(', ')}))`;
      lines.push(`return FieldSample(${v3}(${out.slice(0, 3).map(unit).join(', ')}), ${v2}(${metal}, ${rough}), ${glow}); }`);
    }
    lines.push(`return FieldSample(${v3}(1.0), factors, glow); }`);
    return lines.join('\n');
  }

  // Keep numeric parameters in one small uniform block. A different time
  // or palette can use the same shader pipeline and change only the data.
  function shader(programs, dialect) {
    if (!['glsl', 'wgsl'].includes(dialect)) fail('Choose a GLSL or WGSL field shader.');
    const parameters = new Map();
    const variants = new Map();
    for (const program of programs) {
      if (!program || parameters.has(program)) continue;
      const shape = layout(program);
      if (!variants.has(shape.key)) variants.set(shape.key, shape);
      parameters.set(program, shape);
    }
    const keys = [...variants.keys()].sort();
    const bindings = new Map();
    for (const [program, shape] of parameters) bindings.set(program, { slot: keys.indexOf(shape.key) + 1, data: shape.data });
    return { key: keys.join('/'), bindings, source: () => shaderCode(keys.map(key => variants.get(key)), dialect) };
  }

  return { constant, input, color, noise, operate, compile, valid, sampler, forPart, flat, bake, bakeKey, shader };
}
