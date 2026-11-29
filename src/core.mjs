// This factory also runs verbatim in the standalone browser package.
export function createCore() {
  function fault(code, message, location, notes = []) {
    throw Object.assign(new Error(message), { code, location, notes });
  }

  function fraction(n, d = 1n) {
    if (d === 0n) fault('RG301', 'Division by zero.');
    if (d < 0n) [n, d] = [-n, -d];
    let a = n < 0n ? -n : n;
    let b = d;
    while (b !== 0n) [a, b] = [b, a % b];
    return { n: n / a, d: d / a };
  }

  function decimal(value) {
    const [whole, exponent = '0'] = String(value).toLowerCase().split('e');
    const places = (whole.split('.')[1]?.length ?? 0) - Number(exponent);
    const digits = BigInt(whole.replace('.', ''));
    return places > 0 ? fraction(digits, 10n ** BigInt(places)) : fraction(digits * 10n ** BigInt(-places));
  }

  const add = (a, b) => fraction(a.n * b.d + b.n * a.d, a.d * b.d);
  const neg = value => fraction(-value.n, value.d);
  const sub = (a, b) => add(a, neg(b));
  const mul = (a, b) => fraction(a.n * b.n, a.d * b.d);
  const div = (a, b) => fraction(a.n * b.d, a.d * b.n);
  const compare = (a, b) => {
    const diff = a.n * b.d - b.n * a.d;
    return diff < 0n ? -1 : diff > 0n ? 1 : 0;
  };
  const asNumber = ({ n, d }) => Number(n) / Number(d);
  const show = ({ n, d }) => d === 1n ? String(n) : `${n}/${d}`;
  const zero = fraction(0n);
  const one = fraction(1n);
  const ceil = ({ n, d }) => n / d + (n % d > 0n ? 1n : 0n);
  const frameTime = (frame, fps) => div(fraction(BigInt(frame)), fps);
  const tickTime = (tick, rate) => fraction(BigInt(tick), BigInt(rate));
  const truth = (op, cmp) => {
    switch (op) {
      case '==': return cmp === 0;
      case '!=': return cmp !== 0;
      case '<': return cmp < 0;
      case '<=': return cmp <= 0;
      case '>': return cmp > 0;
      case '>=': return cmp >= 0;
    }
  };

  function random(seed, index) {
    let value = (seed + Math.imul(index + 1, 0x9e3779b9)) >>> 0;
    value = Math.imul(value ^ (value >>> 16), 0x21f0aaad);
    value = Math.imul(value ^ (value >>> 15), 0x735a2d97);
    return ((value ^ (value >>> 15)) >>> 0) / 4294967296;
  }

  const decimalTypes = ['Time', 'Fps'];
  function payload(value, type, encode) {
    if (type.startsWith('List<')) return value.map(item => payload(item, type.slice(5, -1), encode));
    if (!decimalTypes.includes(type)) return value;
    if (encode) return show(value);
    const [n, d = '1'] = value.split('/');
    return fraction(BigInt(n), BigInt(d));
  }
  const defaultColor = '#cbff65';
  function part(kind, size, sides) {
    if (size.some(value => !Number.isFinite(value) || value < 0.001 || value > 1000)) {
      fault('RG302', 'Mesh dimensions must be between 0.001m and 1000m.');
    }
    return [{ kind, size, center: [0, 0, 0], color: defaultColor, ...(sides ? { sides } : {}) }];
  }

  function track(gates, width, finish, seed) {
    if (!(width >= 2 && width <= 60) || !(finish >= 3 && finish <= 2000) || gates.length < 1 || gates.length > 64) {
      fault('RG302', 'A track needs 1–64 gates, width 2–60m and finish 3–2000m.');
    }
    if (gates.some((gate, index) => gate <= (gates[index - 1] ?? 0) || gate >= finish)) {
      fault('RG302', 'Gates must be in increasing order between the start and finish.');
    }
    gates = gates.map(gate => Math.round(gate * 1000));
    if (gates.some((gate, index) => gate <= (gates[index - 1] ?? 0) || gate >= Math.round(finish * 1000))) {
      fault('RG302', 'Gates must remain distinct after millimeter quantization.');
    }
    const obstacles = [];
    for (let z = 4800, index = 0; z < finish * 1000 - 700; z += 3350, index++) {
      const x = Math.round(width * (0.28 + random(seed, index) * 0.14) * 1000) * (index % 2 ? 1 : -1);
      if (gates.every(gate => Math.abs(gate - z) > 700)) obstacles.push([x, z]);
    }
    return { gates, width: Math.round(width * 1000), finish: Math.round(finish * 1000), seed, obstacles };
  }

  function calculate(node, left, right) {
    if (node.op === '&&' || node.op === '||') return right;
    const rational = decimalTypes.includes(node.left.type) || decimalTypes.includes(node.right.type);
    if (['==', '!=', '<', '<=', '>', '>='].includes(node.op)) {
      const cmp = rational ? compare(left, right) : left === right ? 0 : left < right ? -1 : 1;
      return truth(node.op, cmp);
    }
    if (rational) {
      const a = decimalTypes.includes(node.left.type) ? left : decimal(left);
      const b = decimalTypes.includes(node.right.type) ? right : decimal(right);
      if (node.op === '+') return add(a, b);
      if (node.op === '-') return sub(a, b);
      if (node.op === '*') return mul(a, b);
      const quotient = div(a, b);
      return node.type === 'Time' ? quotient : asNumber(quotient);
    }
    switch (node.op) {
      case '+': return left + right;
      case '-': return left - right;
      case '*': return left * right;
      case '/': return left / right;
      case '%': return left % right;
    }
  }

  function createEvaluator(declarations, host = {}) {
    const plans = new Map(declarations);
    const cache = new Map();
    let budget = 0;
    const empty = () => Object.create(null);
    const child = locals => Object.create(locals);
    const schema = id => plans.get(id).params.map(({ name, annotation }) => ({ name, type: annotation }));

    function args(node, locals) {
      const values = [];
      for (const { index, value } of node.bound) values[index] = expr(value, locals);
      return values;
    }

    function invoke(id, values, emit) {
      const decl = plans.get(id);
      const locals = empty();
      for (const [index, parameter] of decl.params.entries()) {
        locals[parameter.name] = values[index] === undefined ? expr(parameter.fallback, locals) : values[index];
      }
      if (decl.kind === 'record') return Object.fromEntries(decl.params.map(({ name }) => [name, locals[name]]));
      return statements(decl.body, locals, emit)?.value;
    }

    function value(id) {
      if (cache.has(id)) return cache.get(id);
      const decl = plans.get(id);
      let result;
      if (decl.kind === 'rule' || decl.kind === 'on') result = id;
      else if (decl.kind === 'video') result = statements(decl.body, empty()).value;
      else if (decl.grid) {
        const { width, height, tickRate, initial, step, draw, instructions } = decl.grid;
        result = {
          kind: 'grid', name: decl.name, step, draw,
          width: expr(width, empty()), height: expr(height, empty()),
          tickRate: tickRate ? expr(tickRate, empty()) : 10, initial: expr(initial, empty()),
          instructions: instructions ? expr(instructions, empty()) : '',
        };
      }
      else result = expr(decl.value, empty());
      cache.set(id, result);
      return result;
    }

    function statements(body, locals, emit) {
      for (const node of body) {
        let returned;
        switch (node.kind) {
          case 'let':
          case 'var': locals[node.name] = expr(node.value, locals); break;
          case 'assign': {
            let owner = locals;
            while (!Object.hasOwn(owner, node.name)) owner = Object.getPrototypeOf(owner);
            owner[node.name] = expr(node.value, locals);
            break;
          }
          case 'return':
          case 'sequence': return { value: expr(node.value, locals) };
          case 'emit': emit(node.binding, args(node, locals)); break;
          case 'if': {
            const branch = expr(node.condition, locals) ? node.then : node.otherwise;
            returned = statements(branch, child(locals), emit);
            break;
          }
          case 'for': {
            for (const item of expr(node.iterable, locals)) {
              if (--budget < 0) fault('RG303', 'Evaluation budget exhausted.', node.loc);
              returned = statements(node.body, Object.assign(child(locals), { [node.name]: item }), emit);
              if (returned) break;
            }
            break;
          }
          case 'while':
            while (expr(node.condition, locals)) {
              returned = statements(node.body, child(locals), emit);
              if (returned) break;
            }
            break;
          case 'match': {
            const value = expr(node.value, locals);
            const arm = node.arms.find(({ name }) => name === value.variant);
            const bindings = child(locals);
            arm.bindings.forEach((name, index) => {
              if (name !== '_') bindings[name] = value.values[index];
            });
            returned = statements(arm.body, bindings, emit);
            break;
          }
        }
        if (returned) return returned;
      }
    }

    function builtin(name, values, loc) {
      const [a, b, c, d, e, f, g] = values;
      switch (name) {
        case 'box': return part('box', [a, b, c]);
        case 'wheel':
          if (c < 6 || c > 64) fault('RG302', 'Wheel sides must be between 6 and 64.');
          return part('wheel', [b, a * 2, a * 2], c);
        case 'merge': {
          const size = a.reduce((sum, mesh) => sum + mesh.length, 0);
          if (!size || size > 512) fault('RG302', 'A merged mesh must have 1–512 parts.');
          return a.flat();
        }
        case 'range':
          if (a < 0 || a > 4096) fault('RG302', 'range() accepts 0–4096 elements.');
          return Array.from({ length: a }, (_, index) => index);
        case 'seeded': return random(a, b);
        case 'track': return track(a, b, c, d);
        case 'rally':
          if (!['top', 'chase'].includes(d)) fault('RG302', 'Rally view must be "top" or "chase".');
          if (e < 15 || e > 240) fault('RG302', 'Rally tick rate must be between 15 and 240 Hz.');
          return { mesh: a, course: b, trigger: c, view: d, tickRate: e, gameMesh: f, arch: g };
        case 'takeFile':
          if (!host.readTake) fault('RG304', 'Take I/O is only available from the project host.');
          return host.readTake(a, loc);
        case 'mediaFile':
          if (!host.readMedia) fault('RG304', 'Media I/O is only available from the project host.');
          return host.readMedia(a, loc);
        case 'follow':
          if (b < 1 || b > 40) fault('RG302', 'Camera distance must be between 1m and 40m.');
          return { binding: a.id, distance: b, angle: c % 360 };
        case 'card':
          if (compare(c, zero) <= 0) fault('RG302', 'Card duration must be positive.');
          return { kind: 'card', title: a, subtitle: b, duration: c };
        case 'showcase':
          if (compare(b, zero) <= 0) fault('RG302', 'Showcase duration must be positive.');
          return { kind: 'showcase', mesh: a, duration: b };
        case 'compose':
          if (!a.length) fault('RG307', 'A composition needs at least one clip.');
          return { kind: 'composition', clips: a, duration: a.reduce((duration, clip) => add(duration, clip.duration), zero) };
        case 'footage':
          if (a.kind !== 'video') fault('RG307', 'footage() needs an imported MP4 source.');
          return { kind: 'footage', media: a, sound: b, duration: tickTime(a.frames, a.frameRate) };
        case 'still':
          if (a.kind !== 'image') fault('RG307', 'still() needs an imported PNG or JPEG source.');
          if (compare(b, zero) <= 0) fault('RG307', 'A still needs a positive duration.');
          return { kind: 'still', media: a, duration: b };
        case 'tile':
          if (!/^#[\da-f]{6}$/i.test(c)) fault('RG302', 'Use a six-digit tile color such as "#caff69".');
          return { x: a, y: b, color: c.toLowerCase() };
        case 'rate':
          if (a <= 0 || b <= 0 || a / b > 240 || a > 1_000_000 || b > 1_000_000) {
            fault('RG302', 'Frame rate must be positive and at most 240 fps.');
          }
          return fraction(BigInt(a), BigInt(b));
        case 'seconds':
          if (compare(b, zero) <= 0) fault('RG302', 'Frame rate must be positive.');
          return frameTime(a, b);
      }
      fault('RG304', `Host operation ${name} is unavailable.`);
    }

    function method(node, target, values) {
      const [a, b, c, d] = values;
      if (node.target.type.startsWith('List<')) {
        switch (node.name) {
          case 'length': return target.length;
          case 'at': return a >= 0 && a < target.length ? { variant: 'Some', values: [target[a]] } : { variant: 'None', values: [] };
          case 'append':
            if (target.length >= 4096) fault('RG302', 'Appending is limited to 4096 list elements.');
            if ((budget -= target.length) < 0) fault('RG303', 'Evaluation budget exhausted.', node.loc);
            return [...target, a];
          case 'updated':
            if (a < 0 || a >= target.length) return { variant: 'Err', values: [`List index ${a} is out of bounds.`] };
            if (target.length > 4096) return { variant: 'Err', values: ['Updating is limited to 4096 list elements.'] };
            if ((budget -= target.length) < 0) fault('RG303', 'Evaluation budget exhausted.', node.loc);
            return { variant: 'Ok', values: [target.with(a, b)] };
        }
      }
      switch (node.name) {
        case 'at':
          if ([a, b, c].some(coordinate => Math.abs(coordinate) > 10000)) fault('RG302', 'Mesh translation exceeds 10,000m.');
          return target.map(part => ({ ...part, center: part.center.map((coordinate, index) => coordinate + [a, b, c][index]) }));
        case 'paint':
          if (!/^#[\da-f]{6}$/i.test(a)) fault('RG302', 'Use a six-digit hex color such as "#bcff62".');
          return target.map(part => ({ ...part, color: a.toLowerCase() }));
        case 'entity':
          if (target.binding.name !== a) fault('RG305', `Take has no entity binding named ${a}.`, undefined, [`Available binding: ${target.binding.name}.`]);
          return target.binding;
        case 'events': {
          const id = node.binding;
          const name = plans.get(id).name;
          const recorded = target.schemas.find(entry => entry.id === id);
          if (!recorded || JSON.stringify(recorded.fields) !== JSON.stringify(schema(id))) {
            fault('RG305', `Take event schema for ${name} is missing or incompatible.`);
          }
          const entries = target.events.filter(event => event.id === id).map(event => Object.fromEntries([
            ...recorded.fields.map(({ name, type }) => [name, payload(event.fields[name], type, false)]),
            ['time', tickTime(event.tick, target.tickRate)],
          ]));
          return { name, entries, candidates: entries };
        }
        case 'where':
          return { ...target, entries: target.entries.filter(a) };
        case 'exactlyOne':
          if (target.entries.length === 1) return target.entries[0];
          fault('RG306', `Expected exactly one ${target.name} after filters, found ${target.entries.length}.`, undefined, [
            `Matching times: ${target.entries.map(event => `${show(event.time)}s`).join(', ') || 'none'}.`,
            `Available times: ${target.candidates.slice(0, 16).map(event => `${show(event.time)}s`).join(', ') || 'none'}${target.candidates.length > 16 ? ', …' : ''}.`,
            'Use occurrence(index) to select a repeated match.',
          ]);
          break;
        case 'occurrence':
          if (a >= 0 && a < target.entries.length) return target.entries[a];
          fault('RG306', `${target.name} occurrence ${a} is outside the ${target.entries.length} matching events.`);
          break;
        case 'window': {
          const start = tickTime(target.startTick, target.tickRate);
          const end = tickTime(target.endTick, target.tickRate);
          if (compare(a, start) < 0 || compare(b, end) > 0 || compare(a, b) >= 0) {
            fault('RG307', `Requested take window [${show(a)}s, ${show(b)}s) must fit inside [${show(start)}s, ${show(end)}s).`);
          }
          return { kind: 'take', take: target, start: a, end: b, duration: sub(b, a) };
        }
        case 'withCamera':
          if (target.kind !== 'take' || target.take.binding.id !== a.binding) {
            fault('RG305', 'Camera binding does not belong to this take clip.');
          }
          if (target.take.format === 'riffglass.grid-take/1') fault('RG305', 'Grid footage uses its captured board view.');
          return { ...target, camera: a };
        case 'withCaption': return { ...target, caption: a };
        case 'narrate':
          if (a.kind !== 'audio') fault('RG307', 'Narration needs an imported WAV source.');
          if (compare(b, zero) < 0 || compare(b, target.duration) >= 0) {
            fault('RG307', `Narration start must be in [0s, ${show(target.duration)}s).`);
          }
          if (!Number.isFinite(c) || c < 0 || c > 4 || !Number.isFinite(d) || d < -1 || d > 1) {
            fault('RG307', 'Narration gain must be between 0 and 4, and pan between -1 and 1.');
          }
          return { kind: 'narration', clip: target, media: a, at: b, gain: c, pan: d, duration: target.duration };
        case 'trim':
          if (compare(a, zero) < 0 || compare(b, target.duration) > 0 || compare(a, b) >= 0) {
            fault('RG307', `Trim [${show(a)}s, ${show(b)}s) must fit inside [0s, ${show(target.duration)}s).`);
          }
          return { kind: 'trim', clip: target, start: a, duration: sub(b, a) };
        case 'retime': {
          if (a < 1 || b < 1 || a > 100_000 || b > 100_000) {
            fault('RG307', 'Retiming needs positive integer terms no larger than 100,000.');
          }
          const ratio = fraction(BigInt(a), BigInt(b));
          const speed = mul(target.speed ?? one, ratio);
          if (compare(speed, fraction(1n, 20n)) < 0 || compare(speed, fraction(20n)) > 0) {
            fault('RG307', 'Combined clip speed must be between 1/20× and 20×.');
          }
          return { ...target, speed, duration: div(target.duration, ratio) };
        }
      }
    }

    function expr(node, locals) {
      if (--budget < 0) fault('RG303', 'Evaluation budget exhausted.', node.loc);
      let result;
      try {
        switch (node.kind) {
          case 'string':
          case 'bool':
          case 'literal': result = node.value; break;
          case 'number':
            result = decimalTypes.includes(node.type) ? decimal(node.value) : Number(node.value);
            if (node.unit === 'ms') result = div(result, fraction(1000n));
            break;
          case 'name': result = node.binding ? value(node.binding) : locals[node.name]; break;
          case 'list': result = node.items.map(item => expr(item, locals)); break;
          case 'lambda': result = item => expr(node.body, Object.assign(child(locals), { [node.name]: item })); break;
          case 'field': result = expr(node.target, locals)[node.name]; break;
          case 'unary': {
            const operand = expr(node.value, locals);
            result = node.op === '!' ? !operand : node.type === 'Time' ? neg(operand) : -operand;
            break;
          }
          case 'binary': {
            const left = expr(node.left, locals);
            if ((node.op === '&&' && !left) || (node.op === '||' && left)) return left;
            result = calculate(node, left, expr(node.right, locals));
            break;
          }
          case 'call': {
            const values = args(node, locals);
            result = node.builtin ? builtin(node.builtin, values, node.loc) : invoke(node.binding, values);
            break;
          }
          case 'method':
            result = node.variant ? { variant: node.variant, values: args(node, locals) } : method(node, expr(node.target, locals), args(node, locals));
            break;
        }
        if (typeof result === 'number' && (!Number.isFinite(result) || (node.type === 'Int' && !Number.isSafeInteger(result)))) {
          fault('RG301', 'Arithmetic result is out of range or divides by zero.');
        }
        return result;
      } catch (error) {
        if (error.code?.startsWith('RG') && !error.location) error.location = node.loc;
        throw error;
      }
    }

    return {
      evaluate(id) { budget = 500_000; return value(id); },
      stepRule(id, values, emit) { budget = 20_000; invoke(id, values, emit); },
      stepSystem(id, state, input, emit) { budget = 20_000; return invoke(id, [state, input], emit); },
      drawGrid(id, state) { budget = 120_000; return invoke(id, [state]); },
      schemas: [...plans]
        .filter(([, decl]) => decl.kind === 'event')
        .map(([id]) => ({ id, fields: schema(id) })),
    };
  }

  function makeGridGame(game, evaluator) {
    if (game.width < 2 || game.width > 64 || game.height < 2 || game.height > 64 || game.tickRate < 1 || game.tickRate > 120) {
      fault('RG302', 'A grid game needs 2–64 cells per axis and a tick rate of 1–120 Hz.');
    }
    let state = game.initial;
    let tick = 0;
    let events = [];
    function draw(state) {
      const tiles = evaluator.drawGrid(game.draw, state);
      if (tiles.length > 8_192 || tiles.some(({ x, y }) => x < 0 || x >= game.width || y < 0 || y >= game.height)) {
        fault('RG302', 'A grid frame must contain at most 8192 tiles inside the board.');
      }
      return tiles;
    }
    let tiles = draw(state);
    const snapshot = () => ({ state, tick, tiles, events });
    function step(input) {
      const nextEvents = [];
      const controls = { tick: tick + 1 };
      for (const key of ['up', 'down', 'left', 'right', 'action']) controls[key] = Boolean(input?.[key]);
      const next = evaluator.stepSystem(game.step, state, controls, (id, values) => {
        if (nextEvents.length >= 256) fault('RG303', 'A grid tick can emit at most 256 events.');
        const schema = evaluator.schemas.find(entry => entry.id === id);
        const fields = Object.fromEntries(schema.fields.map(({ name, type }, index) => [name, payload(values[index], type, true)]));
        nextEvents.push({ id, tick: controls.tick, sequence: nextEvents.length, fields });
      });
      // Commit the tick only after the authored layout also succeeds.
      const nextTiles = draw(next);
      state = next;
      tiles = nextTiles;
      tick = controls.tick;
      events = nextEvents;
      return snapshot();
    }
    return { snapshot, step };
  }

  const idle = [0, 0, 0];
  function makeRace(game, evaluator) {
    let tick = 0;
    let x = 0;
    let z = 0;
    let next = 1;
    let finishTick = null;
    const { course, tickRate } = game;
    const binding = { name: 'Scout', id: `${game.id}/scout` };
    const events = [];
    const samples = [[0, 0, 0]];
    const inputs = [];
    const checkpoints = [];
    const extent = Math.max(...game.gameMesh.map(({ center, size }) => Math.abs(center[0]) + size[0] / 2));
    const halfWidth = Math.max(0, Math.floor(course.width / 2 - extent * 1000 - 90));
    const snapshot = () => ({ tick, x, z, next, finishTick });
    const hashState = () => {
      let hash = 2166136261;
      for (const value of [tick, x, z, next, finishTick ?? 0, events.length]) {
        hash = Math.imul(hash ^ value, 16777619) >>> 0;
      }
      return hash.toString(16).padStart(8, '0');
    };

    function step(input = idle) {
      if (tick >= 72_000) return snapshot();
      const [throttle, steer, boost] = input;
      tick++;
      inputs.push([...input]);
      if (finishTick === null) {
        const dx = Math.round(steer * 2.4 / tickRate);
        const dz = Math.round(throttle * (boost ? 6 : 3) / tickRate);
        x = Math.max(-halfWidth, Math.min(halfWidth, x + dx));
        const proposed = Math.max(0, Math.min(course.finish, z + dz));
        const blocked = course.obstacles.some(([ox, oz]) =>
          Math.abs(ox - x) < 340 + extent * 1000 && Math.abs(oz - proposed) < 510);
        const previous = z;
        if (!blocked) z = proposed;
        for (const [index, gate] of course.gates.entries()) {
          if (previous >= gate || z < gate) continue;
          evaluator.stepRule(game.trigger, [binding.id, index + 1, next], (id, fields) => {
            const schema = evaluator.schemas.find(entry => entry.id === id);
            events.push({
              id, tick, sequence: events.length,
              fields: Object.fromEntries(schema.fields.map(({ name, type }, field) => [
                name, payload(fields[field], type, true),
              ])),
            });
          });
          if (next === index + 1) next++;
        }
        if (z === course.finish && next === course.gates.length + 1) finishTick = tick;
      }
      samples.push([x, z, steer]);
      if (tick % tickRate === 0) checkpoints.push([tick, hashState()]);
      return snapshot();
    }

    function take() {
      const encoded = Object.fromEntries(['mesh', 'gameMesh', 'arch', 'course'].map(key => [key, game[key]]));
      return {
        format: 'riffglass.take/1', game: game.id, version: game.version, tickRate, startTick: 0, endTick: tick,
        binding, schemas: evaluator.schemas, samples: samples.map(row => [...row]), events: events.map(event => ({ ...event })),
        scene: encoded,
      };
    }

    function replay() {
      return {
        format: 'riffglass.replay/1', game: game.id, version: game.version, tickRate,
        inputs: inputs.map(row => [...row]), checkpoints: [...checkpoints], final: [tick, hashState()],
      };
    }

    return { step, snapshot, take, replay, hashState };
  }

  function firstAfter(items, within) {
    let low = 0;
    let high = items.length;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      if (within(items[middle])) low = middle + 1;
      else high = middle;
    }
    return low;
  }

  function timeline(clips) {
    let duration = zero;
    const segments = [];
    const audio = [];
    let nodes = 0;
    const minimum = (a, b) => compare(a, b) <= 0 ? a : b;
    const maximum = (a, b) => compare(a, b) >= 0 ? a : b;

    function addAudio(media, at, from, until, speed, gain = 1, pan = 0) {
      if (!media.samples || !gain) return;
      const first = maximum(from, at);
      const last = minimum(until, add(at, tickTime(media.samples, media.sampleRate)));
      if (compare(first, last) >= 0) return;
      const start = add(duration, div(sub(first, from), speed));
      audio.push({
        media, start, end: add(start, div(sub(last, first), speed)), sourceStart: sub(first, at), speed, gain, pan,
      });
    }

    function flatten(clip, from, until, outerSpeed, caption, depth) {
      if (++nodes > 100_000 || depth > 64) fault('RG307', 'The composition exceeds its nesting or segment budget.');
      const speed = clip.speed ?? one;
      const effectiveSpeed = mul(outerSpeed, speed);
      const sourceStart = mul(from, speed);
      const sourceEnd = mul(until, speed);
      const inheritedCaption = caption ?? clip.caption;
      if (clip.kind === 'trim') {
        flatten(clip.clip, add(clip.start, sourceStart), add(clip.start, sourceEnd), effectiveSpeed, inheritedCaption, depth + 1);
        return;
      }
      if (clip.kind === 'narration') {
        addAudio(clip.media, clip.at, sourceStart, sourceEnd, effectiveSpeed, clip.gain, clip.pan);
        flatten(clip.clip, sourceStart, sourceEnd, effectiveSpeed, inheritedCaption, depth + 1);
        return;
      }
      if (clip.kind === 'composition') {
        let childStart = zero;
        for (const child of clip.clips) {
          const childEnd = add(childStart, child.duration);
          const first = maximum(sourceStart, childStart);
          const last = minimum(sourceEnd, childEnd);
          if (compare(first, last) < 0) {
            flatten(child, sub(first, childStart), sub(last, childStart), effectiveSpeed, inheritedCaption, depth + 1);
          }
          if (compare(childEnd, sourceEnd) >= 0) break;
          childStart = childEnd;
        }
        return;
      }

      const outputDuration = div(sub(until, from), outerSpeed);
      const leaf = { ...clip, duration: outputDuration, caption: inheritedCaption };
      if (clip.kind === 'take') {
        leaf.start = add(clip.start, sourceStart);
        leaf.end = add(clip.start, sourceEnd);
        leaf.speed = effectiveSpeed;
      } else if (clip.kind === 'footage' || clip.kind === 'still') {
        leaf.start = sourceStart;
        leaf.speed = effectiveSpeed;
        if (clip.kind === 'footage' && clip.sound) addAudio(clip.media, zero, sourceStart, sourceEnd, effectiveSpeed);
      } else {
        const sourceDuration = mul(clip.duration, speed);
        leaf.progressOffset = div(sourceStart, sourceDuration);
        leaf.progressRate = div(effectiveSpeed, sourceDuration);
      }
      const start = duration;
      duration = add(duration, outputDuration);
      segments.push({ clip: leaf, start, end: duration });
    }

    if (!clips.length) fault('RG307', 'A video needs at least one clip.');
    for (const clip of clips) flatten(clip, zero, clip.duration, one, undefined, 0);
    return {
      duration, segments, audio,
      sample(time) {
        const segment = segments[firstAfter(segments, ({ end }) => compare(end, time) <= 0)];
        if (!segment || compare(time, segment.start) < 0) {
          fault('RG307', `Sample time ${show(time)}s falls outside [0s, ${show(duration)}s).`);
        }
        const { clip, start } = segment;
        const local = sub(time, start);
        if (clip.kind === 'footage' || clip.kind === 'still') {
          const exact = mul(add(clip.start, mul(local, clip.speed)), fraction(BigInt(clip.media.frameRate)));
          const index = clip.kind === 'still' ? 0 : Number(exact.n / exact.d);
          return { kind: 'media', picture: clip.media.picture(index), caption: clip.caption };
        }
        if (clip.kind !== 'take') {
          return { ...clip, progress: asNumber(add(clip.progressOffset, mul(local, clip.progressRate))) };
        }
        const speed = clip.speed ?? one;
        const takeTime = add(clip.start, mul(local, speed));
        const { take } = clip;
        const exact = mul(takeTime, fraction(BigInt(take.tickRate)));
        const index = Number(exact.n / exact.d) - take.startTick;
        if (take.format === 'riffglass.grid-take/1') {
          return { kind: 'grid', width: take.scene.width, height: take.scene.height, tiles: take.samples[index], caption: clip.caption };
        }
        const mix = Number(exact.n % exact.d) / Number(exact.d);
        const before = take.samples[index];
        const after = take.samples[index + 1] ?? before;
        const [x, z, steer] = before.map((coordinate, axis) => coordinate + (after[axis] - coordinate) * mix);
        const tick = index + take.startTick;
        const latest = take.events[firstAfter(take.events, event => event.tick <= tick) - 1];
        const next = take.scene.course.gates.filter(gate => z >= gate).length + 1;
        return {
          kind: 'race', game: { ...take.scene, view: 'chase' }, state: { x, z, steer, next, tick },
          camera: clip.camera, caption: clip.caption,
          eventAge: latest ? (asNumber(exact) - latest.tick) / (take.tickRate * asNumber(speed)) : Infinity,
        };
      },
    };
  }

  return { createEvaluator, makeRace, makeGridGame, timeline, fraction, decimal, zero, one, add, sub, mul, div, asNumber, show, compare, ceil, frameTime, tickTime, random };
}
