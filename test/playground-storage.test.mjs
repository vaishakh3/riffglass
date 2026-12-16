import assert from 'node:assert/strict';
import test from 'node:test';
import { workSaver } from '../playground/storage.mjs';

// The test controls transaction completion independently of put() returning.
function fixture() {
  const states = [], writes = [];
  const save = workSaver({
    transaction(store, mode) {
      assert.deepEqual([store, mode], ['work', 'readwrite']);
      const ops = [];
      const tx = {
        ops, abort() { this.onabort(); },
        objectStore: () => ({
          put(value, key) { ops.push(['put', key, structuredClone(value)]); },
          delete(key) { ops.push(['delete', key]); },
          clear() { ops.push(['clear']); },
        }),
      };
      writes.push(tx);
      return tx;
    },
  }, state => states.push(state));
  return { save, states, writes };
}

test('a slow save coalesces newer edits while keeping every affected file', () => {
  const { save, states, writes } = fixture();
  save([['text', 'first']]);
  save([['text', 'second'], ['file:side.rg', { text: 'value' }]]);
  save([['text', 'third'], ['file:old.rg', undefined]]);
  assert.equal(writes.length, 1);
  assert.deepEqual(writes[0].ops, [['put', 'text', 'first']]);
  writes[0].oncomplete();
  assert.equal(writes.length, 2);
  assert.deepEqual(writes[1].ops, [
    ['put', 'text', 'third'], ['put', 'file:side.rg', { text: 'value' }], ['delete', 'file:old.rg'],
  ]);
  assert.ok(!states.includes('saved'));
  writes[1].oncomplete();
  assert.equal(states.at(-1), 'saved');
});

test('replacement is atomic and a failed write retains the newest edits for the next attempt', () => {
  const { save, states, writes } = fixture();
  save([['text', 'linked'], ['file:piece.rg', { text: 'piece' }]], true);
  save([['text', 'newer']]);
  assert.deepEqual(writes[0].ops, [['clear'], ['put', 'text', 'linked'], ['put', 'file:piece.rg', { text: 'piece' }]]);
  writes[0].abort();
  assert.equal(states.at(-1), 'failed');
  assert.equal(writes.length, 1);
  save([['file:second.rg', { text: 'second' }]]);
  assert.deepEqual(writes[1].ops, [
    ['clear'], ['put', 'text', 'newer'], ['put', 'file:piece.rg', { text: 'piece' }],
    ['put', 'file:second.rg', { text: 'second' }],
  ]);
  assert.ok(!states.includes('saved'));
  writes[1].oncomplete();
  assert.equal(states.at(-1), 'saved');
});

test('a missing database, closed connection or cloning error never reports success', () => {
  const states = [];
  const report = state => states.push(state);
  workSaver(undefined, report)([['text', 'draft']]);
  assert.deepEqual(states, ['unavailable']);
  workSaver({ transaction() { throw Error('closed'); } }, report)([['text', 'draft']]);
  assert.equal(states.at(-1), 'failed');
  const sync = fixture();
  sync.save([['text', 'new'], ['file:bad', () => {}]], true);
  assert.deepEqual(sync.states, ['saving', 'failed']);
  assert.equal(sync.writes.length, 1);
  sync.save([['file:bad', undefined]]);
  assert.deepEqual(sync.writes[1].ops, [['clear'], ['put', 'text', 'new'], ['delete', 'file:bad']]);
});

test('identical paste events share one write and in-place edits keep a separate snapshot', () => {
  const { save, states, writes } = fixture();
  const file = { text: 'first' };
  const batch = [['text', 'pasted'], ['file:side.rg', file]];
  save(batch);
  save(batch);
  save(batch);
  writes[0].oncomplete();
  assert.equal(writes.length, 1);
  assert.equal(states.at(-1), 'saved');

  file.text = 'changed';
  save(batch);
  file.text = 'latest';
  save(batch);
  writes[1].oncomplete();
  assert.equal(writes.length, 3);
  assert.deepEqual(writes[2].ops, [['put', 'file:side.rg', { text: 'latest' }]]);
  writes[2].oncomplete();
  assert.equal(states.at(-1), 'saved');
});

test('replacing queued work supersedes every file of a failed earlier project', () => {
  const { save, writes } = fixture();
  save([['text', 'before'], ['file:unrelated', { text: 'old' }]]);
  save([['text', 'replacement']], true);
  writes[0].abort();
  save([['text', 'retry']]);
  assert.deepEqual(writes[1].ops, [['clear'], ['put', 'text', 'retry']]);
});
