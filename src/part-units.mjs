// Numeric controls write the shortest decimal spelling of a Number. Keep
// its digits exact, including the exponent of a small existing control.
function decimal(text) {
  const [mantissa, exponent = 0] = text.split('e');
  const [whole, fraction = ''] = mantissa.split('.');
  return { digits: BigInt(whole + fraction), places: fraction.length - Number(exponent) };
}

const atScale = (value, places) => value.digits * 10n ** BigInt(places - value.places);
const safe = value => Number.isFinite(value) && Math.abs(value) <= Number.MAX_SAFE_INTEGER;

// A single ASCII measurement in m, cm or mm. With from (in metres) the
// sign is mandatory. Range checks for a particular control stay with it.
export function partMetres(text, options = {}) {
  if (typeof text !== 'string' || text.length > 64 || !options || typeof options !== 'object' || Array.isArray(options)) return;
  const match = /^([+-]?)(\d+(?:\.\d+)?|\.\d+) ?(m|cm|mm)$/.exec(text);
  if (!match) return;
  const [, sign, amount, unit] = match;
  const { diameter = false, from } = options;
  if (typeof diameter !== 'boolean' || (from !== undefined && (!sign || !safe(from)))) return;

  const base = decimal(String(from ?? 0));
  const delta = decimal(sign + amount);
  delta.places += { m: 0, cm: 2, mm: 3 }[unit];
  if (diameter) {
    delta.digits *= 5n;
    delta.places++;
  }
  return exactSum(base, delta);
}

// Start angles also need an exact decimal sum, even at an inclusive bound.
// Reject any value that would lose a degree or a fractional digit on write.
export function offsetDegrees(from, degrees) {
  if (!safe(from) || !Number.isSafeInteger(degrees)) return;
  return exactSum(decimal(String(from)), decimal(String(degrees)));
}

function exactSum(base, delta) {
  const places = Math.max(0, base.places, delta.places);
  const sum = atScale(base, places) + atScale(delta, places);
  const result = Number(`${sum}e-${places}`);
  if (!safe(result)) return;
  const written = decimal(String(result));
  if (written.places <= places && atScale(written, places) === sum) return result;
}
