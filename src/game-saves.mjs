// Both factories are also embedded in standalone browser builds.
export function createGameSaveCodec(declarations, game, core) {
  const fail = message => { throw Object.assign(new Error(message), { code: 'RG423' }); };
  const maxBytes = 64 * 1024;
  const utf8 = new TextEncoder();
  const integer = (value, low, high) => Number.isSafeInteger(value) && value >= low && value <= high;
  if (!integer(game.saveVersion, 1, 2 ** 31 - 1)) fail('saveVersion must be an integer from 1 to 2147483647.');
  const format = 'riffglass.save/1';
  const definitions = new Map(declarations);
  const root = definitions.get(game.step).params[0].annotation;
  const schema = new Map();
  const scalar = new Set(['Int', 'Float', 'Length', 'Angle', 'Pixels', 'Bool', 'String', 'EntityId', 'Time', 'Fps']);
  const byName = (a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0;

  function describe(type) {
    if (schema.has(type)) return type;
    if (schema.size >= 256) fail('Save state exceeds the 256-type schema limit.');
    schema.set(type, {});
    const angle = type.indexOf('<');
    const kind = angle < 0 ? type : type.slice(0, angle);
    const args = type.slice(angle + 1, -1);
    const def = definitions.get(args);
    let shape;
    if (scalar.has(type)) shape = { kind };
    else if (kind === 'Record' && def) {
      shape = { kind, fields: [...def.params].sort(byName).map(field => [field.name, describe(field.annotation)]) };
    } else if (kind === 'Enum' && def) {
      shape = { kind, variants: [...def.variants].sort(byName).map(variant =>
        [variant.name, variant.params.map(param => describe(param.annotation))]) };
    } else if (kind === 'List') shape = { kind, element: describe(args) };
    else if (kind === 'Option') shape = { kind: 'Enum', variants: [['None', []], ['Some', [describe(args)]]] };
    else if (kind === 'Result') {
      let depth = 0;
      const separator = [...args].findIndex(char => {
        if (char === '<') depth++;
        if (char === '>') depth--;
        return char === ',' && depth === 0;
      });
      shape = { kind: 'Enum', variants: [['Ok', [describe(args.slice(0, separator))]], ['Err', [describe(args.slice(separator + 1))]]] };
    } else fail(`Game saves cannot store state type ${type}.`);
    schema.set(type, shape);
    return type;
  }
  describe(root);
  const stamp = JSON.stringify([...schema]);
  const hasShape = (value, keys) => value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));

  function transform(state, reading) {
    let visits = 0;
    let stringSize = 0;
    function walk(type, value, depth) {
      if (depth > 32 || ++visits > 4096) fail('Save state exceeds its complexity limit.');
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
    return walk(root, state, 0);
  }

  function checkTick(tick) {
    if (!integer(tick, 0, Number.MAX_SAFE_INTEGER)) fail('The save does not contain a valid tick.');
  }
  function checkSize(text) {
    if (text.length > maxBytes || utf8.encode(text).length > maxBytes) fail('Save files are limited to 64 KiB.');
  }

  return {
    maxBytes,
    encode({ tick, state }) {
      checkTick(tick);
      const text = JSON.stringify({
        format, game: game.id, version: game.saveVersion, tickRate: game.tickRate, schema: stamp, tick,
        state: transform(state, false),
      });
      checkSize(text);
      return text;
    },
    decode(text) {
      if (typeof text !== 'string') fail('Expected a Riffglass save file.');
      checkSize(text);
      let entry;
      try { entry = JSON.parse(text); } catch { fail('This save contains invalid JSON.'); }
      if (!hasShape(entry, ['format', 'game', 'version', 'tickRate', 'schema', 'tick', 'state']) ||
          entry.format !== format) fail('This file is not a supported Riffglass save.');
      if (entry.game !== game.id) fail('The save belongs to a different game.');
      if (entry.version !== game.saveVersion || entry.schema !== stamp || entry.tickRate !== game.tickRate) {
        fail('The save is incompatible with this version of the game.');
      }
      checkTick(entry.tick);
      return { tick: entry.tick, state: transform(entry.state, true) };
    },
  };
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
        try { return { snapshot: codec.decode(text), recovered: index === 1 }; } catch (error) {
          if (error.code !== 'RG423') throw error;
        }
      }
      throw noSave();
    },
  };
}
