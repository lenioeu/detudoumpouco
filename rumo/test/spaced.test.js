import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addDays, answer, newReview, DONE } from '../worker/lib/spaced.js';

test('item novo vence no dia seguinte', () => {
  assert.deepEqual(newReview('2026-12-08'), { stage: 0, due_date: '2026-12-09' });
});

test('acertando sempre no dia: D+1, D+7, D+30 a partir da criação', () => {
  const created = '2026-12-08';
  let r = newReview(created);
  assert.equal(r.due_date, addDays(created, 1));
  r = answer(r.stage, true, r.due_date);
  assert.equal(r.due_date, addDays(created, 7));
  r = answer(r.stage, true, r.due_date);
  assert.equal(r.due_date, addDays(created, 30));
  r = answer(r.stage, true, r.due_date);
  assert.equal(r.stage, DONE);
});

test('errou volta para D+1', () => {
  assert.deepEqual(answer(2, false, '2027-01-07'), { stage: 0, due_date: '2027-01-08' });
});

test('virada de mês e ano', () => {
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2027-02-28', 1), '2027-03-01');
});
