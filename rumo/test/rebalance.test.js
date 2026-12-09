import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isMastered, orderQueue, rebalance } from '../worker/lib/rebalance.js';

const sum = (r) => r.allocations.reduce((a, x) => a + x.minutes, 0);
const by = (r, d) => r.allocations.find((x) => x.discipline === d);

test('sem plano anterior: divide pelo peso e prioriza acerto baixo, fechando o total', () => {
  const r = rebalance({
    totalMinutes: 600,
    disciplines: [
      { discipline: 'Adm', weight: 2, accuracy: 0.4, answered: 20, doneMinutes: 0, prevMinutes: null, daysSince: 2 },
      { discipline: 'Const', weight: 2, accuracy: 0.9, answered: 20, doneMinutes: 0, prevMinutes: null, daysSince: 1 },
      { discipline: 'Port', weight: 1, accuracy: null, answered: 0, doneMinutes: 0, prevMinutes: null, daysSince: null },
    ],
  });
  assert.equal(sum(r), 600);
  assert.ok(by(r, 'Adm').minutes > by(r, 'Const').minutes);
  assert.equal(r.based_on, 'pesos do edital');
  assert.match(by(r, 'Adm').reason, /^Adm \d.*: acerto 40%, peso 40%$/);
});

test('com plano anterior: nenhuma matéria muda mais de 30%', () => {
  const r = rebalance({
    totalMinutes: 600,
    disciplines: [
      { discipline: 'Adm', weight: 1, accuracy: 0.1, answered: 30, doneMinutes: 0, prevMinutes: 200, daysSince: 1 },
      { discipline: 'Const', weight: 1, accuracy: 0.95, answered: 30, doneMinutes: 200, prevMinutes: 200, daysSince: 1 },
      { discipline: 'Port', weight: 1, accuracy: 0.95, answered: 30, doneMinutes: 200, prevMinutes: 200, daysSince: 1 },
    ],
  });
  for (const a of r.allocations) {
    assert.ok(a.minutes <= a.prev_minutes * 1.3 + 5, `${a.discipline} ${a.minutes}`);
    assert.ok(a.minutes >= a.prev_minutes * 0.7 - 5, `${a.discipline} ${a.minutes}`);
  }
  assert.equal(by(r, 'Adm').minutes, 260);
  assert.ok(by(r, 'Adm').notes.some((n) => n.includes('+30%')));
  assert.match(by(r, 'Adm').reason, /Adm 3h20 → 4h20/);
  assert.equal(sum(r), 600);
});

test('déficit de horas da semana anterior aumenta a prioridade', () => {
  const base = { weight: 1, accuracy: 0.6, answered: 10, prevMinutes: 300, daysSince: 1 };
  const r = rebalance({
    totalMinutes: 600,
    disciplines: [
      { ...base, discipline: 'A', doneMinutes: 60 },
      { ...base, discipline: 'B', doneMinutes: 300 },
    ],
  });
  assert.ok(by(r, 'A').minutes > by(r, 'B').minutes);
  assert.ok(by(r, 'A').notes.some((n) => n.startsWith('fez 1h de 5h')));
});

test('toda matéria recebe o mínimo, mesmo com prioridade zero', () => {
  const r = rebalance({
    totalMinutes: 300,
    disciplines: [
      { discipline: 'A', weight: 5, accuracy: 0, answered: 10, doneMinutes: 0, prevMinutes: null, daysSince: 1 },
      { discipline: 'B', weight: 1, accuracy: 1, answered: 10, doneMinutes: 0, prevMinutes: null, daysSince: 9 },
    ],
  });
  assert.ok(by(r, 'B').minutes >= 30);
  assert.ok(by(r, 'B').notes.some((n) => n.includes('9 dias')));
  assert.equal(sum(r), 300);
});

test('assunto dominado: 3 blocos seguidos acima de 85% com 3+ questões', () => {
  assert.equal(isMastered([{ answered: 5, correct: 5 }, { answered: 4, correct: 4 }, { answered: 7, correct: 7 }]), true);
  assert.equal(isMastered([{ answered: 5, correct: 4 }, { answered: 4, correct: 4 }, { answered: 7, correct: 7 }]), false); // 80%
  assert.equal(isMastered([{ answered: 5, correct: 5 }, { answered: 4, correct: 4 }]), false);
  assert.equal(isMastered([{ answered: 1, correct: 1 }, { answered: 4, correct: 4 }, { answered: 3, correct: 3 }, { answered: 5, correct: 5 }]), true);
});

test('orderQueue: interrompido primeiro, matéria esquecida, horas restantes, 2 novos por dia, sem dominados', () => {
  const q = [
    { id: 1, discipline: 'A', subject_id: 'a', kind: 'pdf', status: 'pendente' },
    { id: 2, discipline: 'B', subject_id: 'b', kind: 'pdf', status: 'pendente' },
    { id: 3, discipline: 'C', subject_id: 'c', kind: 'pdf', status: 'em_andamento', resume_page: 4 },
    { id: 4, discipline: 'D', subject_id: 'd', kind: 'pdf', status: 'pendente' },
    { id: 5, discipline: 'B', subject_id: 'b2', kind: 'lei_seca', status: 'pendente' },
    { id: 6, discipline: 'A', subject_id: 'x', kind: 'pdf', status: 'pendente' },
  ];
  const out = orderQueue(q, {
    remaining: { A: 60, B: 200, C: 0, D: 10 },
    daysSince: { A: 1, B: 2, C: 1, D: 8 },
    mastered: new Set(['x']),
    newStartedToday: 0,
  });
  assert.deepEqual(out.map((m) => m.id), [3, 4, 2, 5]);
  const out2 = orderQueue(q, { daysSince: { A: 1, B: 1, C: 1, D: 1 }, newStartedToday: 2 });
  assert.deepEqual(out2.map((m) => m.id), [3, 5]);
});
