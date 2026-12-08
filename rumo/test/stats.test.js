import { test } from 'node:test';
import assert from 'node:assert/strict';
import { localModifier, streak, weekStart } from '../worker/lib/stats.js';

test('weekStart volta para a segunda-feira', () => {
  assert.equal(weekStart('2026-12-08'), '2026-12-07'); // terça
  assert.equal(weekStart('2026-12-07'), '2026-12-07'); // segunda
  assert.equal(weekStart('2026-12-13'), '2026-12-07'); // domingo
});

test('streak conta dias seguidos até hoje ou ontem', () => {
  assert.equal(streak(['2026-12-06', '2026-12-07', '2026-12-08'], '2026-12-08'), 3);
  assert.equal(streak(['2026-12-06', '2026-12-07'], '2026-12-08'), 2);
  assert.equal(streak(['2026-12-05', '2026-12-07'], '2026-12-08'), 1);
  assert.equal(streak(['2026-12-01'], '2026-12-08'), 0);
});

test('localModifier inverte o offset do navegador e rejeita valores inválidos', () => {
  assert.equal(localModifier(180), '-180 minutes');
  assert.equal(localModifier(-60), '60 minutes');
  assert.equal(localModifier(99999), '0 minutes');
});
