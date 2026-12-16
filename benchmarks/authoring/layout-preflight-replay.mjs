// Recheck the published answers, without calling a model or changing any scores.
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { preflightLayout } from '../../src/api.mjs';

const root = new URL('../../docs/release/agent-proof/typed-layout/', import.meta.url);
const report = JSON.parse(readFileSync(new URL('report.json', root)));
const layouts = new Set(), counts = {};
for (const profile of report.profiles) {
  for (const { kind, answer, score } of profile.rows) {
    if (kind !== 'supported') continue;
    const layout = JSON.parse(answer.text);
    layouts.add(JSON.stringify(layout));
    const result = preflightLayout(layout);
    const tag = score.status + '/' + result.status;
    counts[tag] = (counts[tag] ?? 0) + 1;
    if (score.status === 'semantics') {
      assert.equal(result.issues.length, 1);
      const [issue] = result.issues;
      assert.equal(issue.kind, 'shared-center');
      assert.equal(issue.contact, 'coincident');
      assert.deepEqual(issue.parts.map(p => p.id), ['band', 'eraser']);
      assert.ok(issue.parts.every(p => p.on === 'barrel' && p.side === 'below'));
    }
  }
}
console.log({ different: layouts.size, counts });
assert.deepEqual(counts, {
  'pass/clear': 14, 'semantics/review': 4, 'geometry/clear': 2, 'schema/invalid': 3, 'api/invalid': 1,
});
