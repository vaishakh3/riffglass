// Only independently reviewed public fields may reach a prompt or grammar.
// Both decoders must leave the same decisions to the model.
import assert from 'node:assert/strict';
import { seed } from '../layout-trials/cards.mjs';
import { nextColor, normal, parse, schema } from '../layout-trials/cases.mjs';
import { json } from '../literal/records.mjs';
import { sha } from '../repair-trials/feedback.mjs';

export const system = 'Build the requested assembly using the reviewed inventory. Give only the constrained reply.';
export const rules = [
  'Start with submit and a newline. If the request is impossible, give only decline.',
  'Use one single root. Center each other group on the stated face of one single support. No cycles.',
  'Use left/right (x), below/above (y), back/front (z). A row needs a box support and an axis x, y or z along its face.',
  'Mounts must touch. All other pairs must have a gap. Keep every detail.',
  'The decoder fixes inventory order and one of two formats. Choose the root, faces, supports and row axes.',
  'For lines use id root or id face support with axis last on rows.',
  'For JSON give height and parts. Append side then on (support ID) for attachments, then axis for rows.',
].join('\n');

const prefix = 'submit\n';
const sorted = parts => parts.toSorted((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
const fixed = ({ id, shape, color, proportion, count }) =>
  ({ id, shape, color, proportion, ...(count !== undefined && { count }) });

export function inventoryOf({ height, parts }) {
  return { height, parts: sorted(parts).map(fixed) };
}

export function deck(entries) {
  assert.ok(Array.isArray(entries) && entries.length === 8);
  const seen = new Set();
  return entries.map(entry => {
    assert.deepEqual(Object.keys(entry).sort(), ['instruction', 'inventory']);
    const { instruction, inventory } = entry;
    assert.ok(typeof instruction === 'string' && instruction.trim() && instruction.isWellFormed() &&
      Buffer.byteLength(instruction) <= 512 && !/[\0{}\[\]`]|<\||\|>/u.test(instruction), 'Use plain English');
    assert.ok(!seen.has(instruction.trim()), 'Repeated instruction');
    seen.add(instruction.trim());
    const { height, parts } = inventory;
    assert.ok(height >= 0.1 && height <= 5 && Number.isFinite(height) && +height.toFixed(6) === height);
    assert.ok(Array.isArray(parts) && parts.length >= 4 && parts.length <= 5);
    assert.equal(new Set(parts.map(p => p.id)).size, parts.length);
    const words = new Set(instruction.match(/[a-zA-Z0-9_]+/g));
    for (const p of parts) {
      assert.ok(words.has(p.id) && p.id.length <= 12 && p.color !== nextColor, 'Check IDs, names and colors');
      if ('count' in p) assert.ok(Number.isInteger(p.count) && p.count >= 2 && p.count <= 8);
    }
    assert.ok(parts.filter(p => p.count).length <= 1);
    const canonical = inventoryOf(inventory);
    assert.deepEqual({ ...inventory, parts: sorted(parts) }, canonical, 'Inventory must contain only fixed fields');
    assert.equal(schema('layout', { height, parts: parts.map(({ count, ...p }) => p) }), 'model');
    return { instruction, inventory: canonical };
  });
}

export function table({ height, parts }) {
  return [`Height ${height} m`, 'id shape color proportion count',
    ...parts.map(p => [p.id, p.shape, p.color, p.proportion, p.count ?? 1].join(' '))].join('\n');
}

// A finite grammar in each arm. needN still needs one root and usedN
// has already seen it. No unbounded whitespace or model-written literals.
export function grammar(arm, { height, parts }) {
  assert.ok(arm === 'json' || arm === 'links');
  const full = arm === 'json', q = JSON.stringify;
  const menu = values => values.map(v => q(v)).join(' | ');
  const start = prefix + (full ? '{"height":' + height + ',"parts":[' : '');
  const lines = [
    `root ::= "decline" | ${q(start)} need0${full ? ' "]}"' : ''}`,
    'face ::= ' + menu(Object.keys(normal)), 'support ::= ' + menu(parts.map(p => p.id)),
    'axis ::= "x" | "y" | "z"',
  ];
  for (const [i, p] of parts.entries()) {
    const lead = full ? (i ? ',' : '') + q(p).slice(0, -1) : (i ? '\n' : '') + p.id + ' ';
    const mount = full ?
      q(',"side":"') + ' face ' + q('","on":"') + ' support ' + (p.count ? q('","axis":"') + ' axis ' : '') + q('"}') :
      'face " " support' + (p.count ? ' " " axis' : '');
    const next = i + 1, used = next === parts.length ? '' : ' used' + next;
    if (i) lines.push(`used${i} ::= ${q(lead)} ${mount}${used}`);
    const choices = [];
    if (!p.count) choices.push(q(full ? '}' : 'root') + used);
    if (parts.slice(next).some(item => !item.count)) choices.push(mount + ' need' + next);
    if (choices.length) lines.push(`need${i} ::= ${q(lead)} (${choices.join(' | ')})`);
  }
  return lines.join('\n');
}

export function sequence(entries, digest) {
  const publicDeck = deck(entries);
  assert.equal(sha(json(publicDeck)), digest, 'Public deck mismatch');
  const schedule = [], inputs = [];
  for (const [i, { instruction, inventory }] of publicDeck.entries()) {
    const id = 'item-' + String(i + 1).padStart(2, '0');
    const prompt = [rules, table(inventory), 'Request\n' + instruction].join('\n\n');
    for (const arm of i % 2 ? ['links', 'json'] : ['json', 'links']) {
      const decoder = grammar(arm, inventory);
      schedule.push({ id, kind: 'turn', arm, seed, system: sha(system), prompt: sha(prompt), grammar: sha(decoder) });
      inputs.push({ system, prompt, grammar: decoder, seed });
    }
  }
  return { schedule, inputs, requestsSha256: digest, references: new Map(),
    score: () => ({ status: 'recorded' }),
    summarize: (slots, rows) => ({ scheduled: slots.length, recorded: rows.length }) };
}

// For private controls and exact round trips only. Never called by sequence.
export function reply(arm, { height, parts }) {
  const ordered = sorted(parts);
  if (arm === 'links') return prefix + ordered.map(p => p.id + ' ' +
    (p.on ? p.side + ' ' + p.on + (p.count ? ' ' + p.axis : '') : 'root')).join('\n');
  assert.equal(arm, 'json');
  return prefix + JSON.stringify({ height, parts: ordered.map(p => ({ ...fixed(p),
    ...(p.on && { side: p.side, on: p.on }), ...(p.axis && { axis: p.axis }) })) });
}

// The SDK allows many more inputs. Score only the exact study subset,
// including the submission marker, root count, inventory and field order.
export function parseReply(arm, inventory, text) {
  if (text === 'decline') return null;
  assert.ok(typeof text === 'string' && text.startsWith(prefix) && text.length <= 4096);
  const body = text.slice(prefix.length);
  let layout;
  if (arm === 'json') layout = parse(body);
  else {
    assert.equal(arm, 'links');
    const lines = body.split('\n');
    assert.equal(lines.length, inventory.parts.length);
    const parts = inventory.parts.map((p, i) => {
      const [, side, on, axis] = lines[i].split(' ');
      return { ...p, ...(side !== 'root' && { side, on }), ...(axis && { axis }) };
    });
    layout = { height: inventory.height, parts };
  }
  assert.equal(schema('layout', layout), 'model');
  assert.deepEqual(inventoryOf(layout), inventory);
  assert.equal(layout.parts.filter(p => !p.on).length, 1);
  for (const p of layout.parts) if (p.on) assert.ok(layout.parts.some(item => item.id === p.on));
  assert.equal(reply(arm, layout), text, 'Expected canonical reply');
  return { body, layout };
}
