// Both factories are also embedded in standalone browser builds.
export function createGameSaveCodec(declarations, game, core, evaluator = core.createEvaluator(declarations)) {
  const fail = (message, location) => { throw Object.assign(new Error(message), { code: 'RG423', location }); };
  const maxBytes = 64 * 1024;
  const utf8 = new TextEncoder();
  const integer = (value, low, high) => Number.isSafeInteger(value) && value >= low && value <= high;
  if (!integer(game.saveVersion, 1, 2 ** 31 - 1)) fail('saveVersion must be an integer from 1 to 2147483647.');
  const format = 'riffglass.save/1';
  const definitions = new Map(declarations);
  const root = definitions.get(game.step).params[0].annotation;
  const scalar = new Set(['Entity', 'Int', 'Float', 'Length', 'Angle', 'Pixels', 'Bool', 'String', 'EntityId', 'Time', 'Fps']);
  const byName = (a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
  const hasShape = (value, keys) => value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
  const migrations = new Map((game.saveMigrations ?? []).map(rule => [rule.from, rule]));

  // Built-in value types a state may hold, stored field by field like an authored record.
  const builtinRecords = {
    Point3: { x: 'Length', y: 'Length', z: 'Length' },
    ScreenPoint: { x: 'Float', y: 'Float', depth: 'Length', inside: 'Bool' },
    SurfaceHit: {
      id: 'String', part: 'String', triangle: 'Int', at: 'Point3', distance: 'Length', front: 'Bool',
      normalX: 'Float', normalY: 'Float', normalZ: 'Float', u: 'Float', v: 'Float',
      weightA: 'Float', weightB: 'Float', weightC: 'Float',
    },
    TerrainHit: { at: 'Point3', distance: 'Length', normalX: 'Float', normalY: 'Float', normalZ: 'Float', slope: 'Angle' },
    SphereBody: {
      id: 'String', at: 'Point3', radius: 'Length', velocity: 'Point3', mass: 'Float', bounce: 'Float', friction: 'Float',
      rolling: 'Float', spinX: 'Angle', spinY: 'Angle', spinZ: 'Angle', grounded: 'Bool',
      contacts: 'List<String>', triggers: 'List<String>', impacts: 'List<SphereImpact>',
      qx: 'Float', qy: 'Float', qz: 'Float', qw: 'Float',
    },
    SphereHit: {
      id: 'String', at: 'Point3', point: 'Point3', distance: 'Length', fraction: 'Float',
      normalX: 'Float', normalY: 'Float', normalZ: 'Float',
    },
    SphereImpact: {
      id: 'String', point: 'Point3', speed: 'Float', impulse: 'Float', fraction: 'Float',
      normalX: 'Float', normalY: 'Float', normalZ: 'Float',
    },
    Body: {
      id: 'String', at: 'Point3', half: 'Point3', velocity: 'Point3', carry: 'Point3', mass: 'Float', bounce: 'Float', friction: 'Float',
      grounded: 'Bool', contacts: 'List<String>', triggers: 'List<String>',
    },
    Cell: { x: 'Int', y: 'Int' },
    Entities: { next: 'Int', rows: 'List<EntityRow>' },
    EntityRow: { id: 'Entity', parts: 'List<Component>' },
    TileKind: { symbol: 'String', color: 'String', solid: 'Bool' },
    Tilemap: { width: 'Int', height: 'Int', rows: 'List<String>', kinds: 'List<TileKind>' },
    Walker: {
      at: 'Point3', half: 'Point3', velocity: 'Point3', carry: 'Point3', speed: 'Length', jump: 'Length', step: 'Length',
      grounded: 'Bool', contacts: 'List<String>', triggers: 'List<String>', air: 'Float', wish: 'Float', held: 'Bool',
    },
  };

  function topLevel(text) {
    const parts = [];
    let depth = 0;
    let start = 0;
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

  function describe(root, location) {
    const schema = new Map();
    function add(type) {
      if (schema.has(type)) return type;
      if (schema.size >= 256) fail('Save state exceeds the 256-type schema limit.', location);
      schema.set(type, {});
      const angle = type.indexOf('<');
      const kind = angle < 0 ? type : type.slice(0, angle);
      const args = type.slice(angle + 1, -1);
      const split = ['Record', 'Enum'].includes(kind) ? args.indexOf(';') : -1;
      const def = definitions.get(split < 0 ? args : args.slice(0, split));
      // A record or enum with type arguments stores each field as the type that argument gives it.
      const given = split < 0 ? [] : topLevel(args.slice(split + 1));
      const names = new Map((def?.typeParams ?? []).map(({ value }, index) => [value, given[index]]));
      const fill = annotation => annotation.replace(/Var<(\w+)>/g, (variable, name) => names.get(name) ?? variable);
      let shape;
      if (scalar.has(type)) shape = { kind };
      else if (builtinRecords[type]) shape = { kind: 'Record', fields: Object.entries(builtinRecords[type]).sort().map(([name, field]) => [name, add(field)]) };
      else if (kind === 'Record' && def) {
        shape = { kind, fields: [...def.params].sort(byName).map(field => [field.name, add(fill(field.annotation))]) };
      } else if (kind === 'Enum' && def) {
        shape = { kind, variants: [...def.variants].sort(byName).map(variant =>
          [variant.name, variant.params.map(param => add(fill(param.annotation)))]) };
      } else if (type === 'Component') {
        // A stored part is one of the records the program uses as a component, named by its declaration.
        shape = { kind: 'Enum', variants: [...definitions].filter(([, decl]) => decl.kind === 'record' && decl.component)
          .map(([id]) => [id, [add(`Record<${id}>`)]]).sort(([left], [right]) => left < right ? -1 : 1) };
      } else if (kind === 'List') shape = { kind, element: add(args) };
      else if (kind === 'Option') shape = { kind: 'Enum', variants: [['None', []], ['Some', [add(args)]]] };
      else if (kind === 'Result') {
        let depth = 0;
        const separator = [...args].findIndex(char => {
          if (char === '<') depth++;
          if (char === '>') depth--;
          return char === ',' && depth === 0;
        });
        shape = { kind: 'Enum', variants: [['Ok', [add(args.slice(0, separator))]], ['Err', [add(args.slice(separator + 1))]]] };
      } else fail(`Game saves cannot store state type ${type}.`, location);
      schema.set(type, shape);
      return type;
    }
    add(root);
    return schema;
  }
  const schema = describe(root);
  const stamp = JSON.stringify([...schema]);
  const schemas = new Map([[root, schema]]);
  for (const rule of migrations.values()) {
    if (rule.to > game.saveVersion || rule.to !== game.saveVersion && !migrations.has(rule.to)) {
      fail(`Migration from save version ${rule.from} does not reach version ${game.saveVersion}.`, rule.loc);
    }
    if (!schemas.has(rule.input)) schemas.set(rule.input, describe(rule.input, rule.loc));
  }

  // Only explicitly migrated versions can match a structurally equivalent schema with renamed types.
  function sameLegacySchema(text, expected, root) {
    if (typeof text !== 'string') return false;
    let entries;
    try { entries = JSON.parse(text); } catch { return false; }
    if (!Array.isArray(entries) || entries.length !== expected.size) return false;
    const actual = new Map();
    for (const entry of entries) {
      if (!Array.isArray(entry) || entry.length !== 2 || typeof entry[0] !== 'string' || actual.has(entry[0])) return false;
      actual.set(...entry);
    }
    const matched = new Map();
    const claimed = new Set();
    function match(actualId, expectedId) {
      if (matched.has(actualId)) return matched.get(actualId) === expectedId;
      if (claimed.has(expectedId)) return false;
      const found = actual.get(actualId);
      const wanted = expected.get(expectedId);
      if (!wanted || found?.kind !== wanted.kind || !hasShape(found, Object.keys(wanted))) return false;
      matched.set(actualId, expectedId);
      claimed.add(expectedId);
      if (wanted.element) return match(found.element, wanted.element);
      for (const [key, rows] of [['fields', wanted.fields], ['variants', wanted.variants]]) {
        if (!rows) continue;
        if (!Array.isArray(found[key]) || found[key].length !== rows.length) return false;
        for (const [index, [name, payload]] of rows.entries()) {
          const row = found[key][index];
          if (!Array.isArray(row) || row.length !== 2 || row[0] !== name) return false;
          if (key === 'fields') {
            if (!match(row[1], payload)) return false;
          } else if (!Array.isArray(row[1]) || row[1].length !== payload.length ||
              !payload.every((arg, index) => match(row[1][index], arg))) return false;
        }
      }
      return true;
    }
    return match(entries[0][0], root) && matched.size === actual.size;
  }

  function transform(state, reading, type = root) {
    const schema = schemas.get(type);
    let visits = 0;
    let stringSize = 0;
    function walk(type, value, depth) {
      if (depth > 32 || ++visits > 32768) fail('Save state exceeds its complexity limit.');
      const shape = schema.get(type);
      switch (shape.kind) {
        case 'Record': {
          if (!hasShape(value, shape.fields.map(([name]) => name))) break;
          return Object.fromEntries(shape.fields.map(([name, fieldType]) => [name, walk(fieldType, value[name], depth + 1)]));
        }
        case 'Enum': {
          if (!hasShape(value, ['variant', 'values']) || !Array.isArray(value.values)) break;
          const variant = shape.variants.find(([name]) => name === value.variant);
          if (!variant || variant[1].length !== value.values.length) break;
          return { variant: value.variant, values: variant[1].map((arg, index) => walk(arg, value.values[index], depth + 1)) };
        }
        case 'List':
          if (Array.isArray(value) && value.length <= 4096) return value.map(item => walk(shape.element, item, depth + 1));
          break;
        case 'Time':
        case 'Fps': {
          const text = reading ? value : typeof value?.n === 'bigint' && typeof value.d === 'bigint' ? core.show(value) : undefined;
          if (typeof text !== 'string' || !/^-?\d{1,512}(?:\/[1-9]\d{0,511})?$/.test(text)) break;
          if ((stringSize += text.length) > maxBytes) fail('Save files are limited to 64 KiB.');
          if (!reading) return text;
          const [n, d = '1'] = text.split('/');
          return core.fraction(BigInt(n), BigInt(d));
        }
        case 'String':
        case 'EntityId':
          if (typeof value !== 'string') break;
          if ((stringSize += value.length) > maxBytes) fail('Save files are limited to 64 KiB.');
          return value;
        case 'Bool':
          if (typeof value === 'boolean') return value;
          break;
        default:
          if (reading && value === '-0') return -0;
          if (shape.kind === 'Int' ? !Number.isSafeInteger(value) : !Number.isFinite(value)) break;
          return !reading && Object.is(value, -0) ? '-0' : value;
      }
      fail(`Save state does not match ${type}.`);
    }
    return walk(type, state, 0);
  }

  function checkTick(tick) {
    if (!integer(tick, 0, Number.MAX_SAFE_INTEGER)) fail('The save does not contain a valid tick.');
  }
  function checkSize(text) {
    if (text.length > maxBytes || utf8.encode(text).length > maxBytes) fail('Save files are limited to 64 KiB.');
  }

  function encode({ tick, state }) {
    checkTick(tick);
    const text = JSON.stringify({
      format, game: game.id, version: game.saveVersion, tickRate: game.tickRate, schema: stamp, tick,
      state: transform(state, false),
    });
    checkSize(text);
    return text;
  }

  function read(text) {
    if (typeof text !== 'string') fail('Expected a Riffglass save file.');
    checkSize(text);
    let entry;
    try { entry = JSON.parse(text); } catch { fail('This save contains invalid JSON.'); }
    if (!hasShape(entry, ['format', 'game', 'version', 'tickRate', 'schema', 'tick', 'state']) ||
        entry.format !== format) fail('This file is not a supported Riffglass save.');
    if (entry.game !== game.id) fail('The save belongs to a different game.');
    const incompatible = 'The save is incompatible with this version of the game.';
    if (entry.tickRate !== game.tickRate) fail(incompatible);
    checkTick(entry.tick);
    const { tick, version, state: previousState } = entry;
    if (version === game.saveVersion) {
      if (entry.schema !== stamp) fail(incompatible);
      return { snapshot: { tick, state: transform(previousState, true) }, fromVersion: version, previousState, previousSchema: entry.schema };
    }

    let rule = migrations.get(version);
    if (!rule || !sameLegacySchema(entry.schema, schemas.get(rule.input), rule.input)) fail(incompatible);
    let state = transform(previousState, true, rule.input);
    while (rule) {
      try {
        const migrated = evaluator.migrateState(rule.handler, state);
        if (rule.fallible && migrated.variant === 'Err') fail(migrated.values[0]);
        state = rule.fallible ? migrated.values[0] : migrated;
        const serialized = transform(state, false, rule.target);
        checkSize(JSON.stringify(serialized));
        state = transform(serialized, true, rule.target);
      } catch (error) {
        fail(`Save migration ${rule.from} → ${rule.to} failed. ${error.message}`, error.location ?? rule.loc);
      }
      rule = migrations.get(rule.to);
    }
    const snapshot = { tick, state };
    encode(snapshot);
    try { core.makeAuthoredGame(game, evaluator, snapshot); } catch (error) {
      fail(`Upgraded save cannot be restored. ${error.message}`, error.location);
    }
    return { snapshot, fromVersion: version, previousState, previousSchema: entry.schema };
  }

  return { maxBytes, encode, read, decode(text) { return read(text).snapshot; } };
}

export function createGameSaveSlot(storageProvider, key, codec) {
  const previous = `${key}.previous`;
  const storageError = () => new Error('Browser storage is unavailable or full. You can use a save file instead.');
  const noSave = () => new Error('There is no compatible save in this browser.');

  return {
    write(snapshot) {
      const text = codec.encode(snapshot);
      try {
        const storage = storageProvider();
        const current = storage.getItem(key);
        if (current !== null) {
          let valid = false;
          try { codec.decode(current); valid = true; } catch (error) {
            if (error.code !== 'RG423') throw error;
          }
          if (valid) storage.setItem(previous, current);
        }
        storage.setItem(key, text);
      } catch { throw storageError(); }
    },
    read() {
      let entries;
      try {
        const storage = storageProvider();
        entries = [storage.getItem(key), storage.getItem(previous)];
      } catch { throw storageError(); }
      for (const [index, text] of entries.entries()) {
        if (text === null) continue;
        try {
          const { snapshot, fromVersion } = codec.read(text);
          return { snapshot, fromVersion, recovered: index === 1 };
        } catch (error) {
          if (error.code !== 'RG423') throw error;
        }
      }
      throw noSave();
    },
  };
}
