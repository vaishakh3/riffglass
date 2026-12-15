import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { checkSource } from 'riffglass';
import { partContacts } from '../src/part-contact.mjs';
import { core, loadProject } from '../src/project.mjs';
import { compactReference, quickGuide } from '../src/reference.mjs';

test('the placement guide builds a centered row and independently editable opposite faces', () => {
  const { guide } = compactReference('placement');
  assert.ok(Buffer.byteLength(guide) < 1200);
  assert.deepEqual(checkSource(guide), []);
  for (const query of ['layout', 'relative placement', 'pair', 'supports']) assert.equal(compactReference(query).guide, guide);
  assert.ok(compactReference('place').signatures[0].startsWith('Mesh.place('));
  assert.ok(compactReference('Mesh.row').signatures[0].startsWith('Mesh.row('));
  assert.match(quickGuide(), /placement/);
  const root = fileURLToPath(new URL('../templates/asset/', import.meta.url));
  function measure(source) {
    const p = loadProject(root, new Map(), { overlay: new Map([['main.rg', source]]) });
    const model = p.plan(p.target('Model')).value;
    const { value, fps } = p.plan(p.target('Film'));
    const film = core.timeline(value);
    assert.equal(core.show(film.duration), '2');
    assert.equal(core.show(fps), '24');
    assert.deepEqual(film.sample(core.frameTime(0, fps)).objects[0].mesh, model);
    const contacts = partContacts(model, true);
    assert.equal(contacts.unchecked, 0);
    assert.deepEqual(contacts.counts, { touch: 4, gap: 6 });
    const touching = contacts.shown.filter(p => p.kind === 'touch');
    const axis = key => touching.find(p => p.parts.includes(key) && p.parts.includes('deck')).touchAxes;
    for (const id of ['copy1/foot', 'copy2/foot']) assert.deepEqual(axis(id), ['y']);
    for (const id of ['left', 'right']) assert.deepEqual(axis(id), ['x']);
    return model;
  }
  const initial = measure(guide);
  const tinted = measure(guide.replace('#f59472', '#ff0022'));
  assert.deepEqual(tinted, initial.map(p => p.key === 'left' ? { ...p, color: '#ff0022' } : p));
  measure(guide.replace('1.2m, 0.12m', '1.5m, 0.16m'));
});
