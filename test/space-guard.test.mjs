import assert from 'node:assert/strict';
import test from 'node:test';
import { checkSpaceGuard } from '../benchmarks/authoring/space-guard.mjs';

test('public stereo and oven distinguish lock coverage, part checks and remaining proposal errors', () => {
  const row = (tested, blockedByLock, additionalByKey, proposed) =>
    ({ tested, blockedByLock, additionalByKey, proposed });
  assert.deepEqual(checkSpaceGuard(), {
    'Intended edit': row(8, 0, 0, 8),
    'Wrong twin': row(8, 2, 6, 0),
    'Wrong twin and field': row(16, 4, 12, 0),
    'Wrong field': row(16, 0, 0, 16),
    'Wrong value': row(8, 0, 0, 8),
    'Conflicting edit': row(2, 2, 0, 0),
    'Other protected field': row(4, 4, 0, 0),
    'Unlocked sibling': row(6, 0, 6, 0),
    'Only half the pair': row(4, 0, 4, 0),
    'Other field on one of two': row(8, 0, 8, 0),
  });
});
