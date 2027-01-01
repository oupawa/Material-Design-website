import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseGoals, goalState, goalCount, DEFAULT_GOALS } from '../src/utils/statusGoals.ts';

test('goals require complete, bounded integer settings and discard unexpected fields', () => {
  for (const steps of [NaN, 0, -1, true, null, '3000', 0.5, 100001]) {
    assert.equal(parseGoals({ ...DEFAULT_GOALS, steps }), null);
  }
  assert.equal(parseGoals({ steps: 8000 }), null);
  assert.equal(parseGoals({ ...DEFAULT_GOALS, sleepMinutes: 1441 }), null);
  assert.deepEqual(parseGoals({ ...DEFAULT_GOALS, unrelated: true }), DEFAULT_GOALS);
});

test('goal counts distinguish missing readings, genuine zeroes and unfinished days', () => {
  const today = '2026-12-31';
  const rows = [{ date: '2026-12-29', steps: 0, sleepMinutes: 0 },
    { date: '2026-12-30', ...DEFAULT_GOALS }, { date: today, steps: 500, exerciseMinutes: 30, sleepMinutes: 400 }];
  assert.equal(goalState(rows[0], 'sleepMinutes', DEFAULT_GOALS, today), 'missing');
  assert.equal(goalState(rows[0], 'steps', DEFAULT_GOALS, today), 'below');
  assert.equal(goalState(rows[2], 'steps', DEFAULT_GOALS, today), 'pending');
  assert.deepEqual(goalCount(rows, 'steps', DEFAULT_GOALS, today), { met: 1, complete: 2 });
  assert.deepEqual(goalCount(rows, 'exerciseMinutes', DEFAULT_GOALS, today), { met: 2, complete: 2 });
  assert.deepEqual(goalCount(rows, 'sleepMinutes', DEFAULT_GOALS, today), { met: 1, complete: 2 });
});
