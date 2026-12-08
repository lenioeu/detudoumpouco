import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildPlan, planMinutes, remainingMinutes } from '../worker/lib/planner.js';

const mat = (id, min, extra = {}) => ({
  id, subject_id: `s-${id}`, kind: 'pdf', title: `M${id}`, est_seconds: min * 60, est_display_seconds: min * 60, ...extra,
});

test('sessão curta (30 min): só questões e correção sem revisões vencidas', () => {
  const p = buildPlan({ availableMin: 30, queue: [mat(1, 40)] });
  assert.deepEqual(p.map((s) => s.step), ['questoes', 'correcao']);
  assert.equal(planMinutes(p), 30);
});

test('sessão curta com revisões vencidas começa pela revisão', () => {
  const p = buildPlan({ availableMin: 45, queue: [mat(1, 40)], dueReviews: 4 });
  assert.equal(p[0].step, 'revisao');
  assert.equal(planMinutes(p), 45);
});

test('2h = bloco de estudo, pausa, bloco de prática e a sobra puxa o próximo material', () => {
  const p = buildPlan({ availableMin: 120, queue: [mat(1, 25), mat(2, 60)] });
  assert.equal(planMinutes(p), 120);
  assert.deepEqual(
    p.map((s) => `${s.step}:${s.minutes}`),
    ['revisao:10', 'teoria:25', 'lei_seca:15', 'pausa:10', 'questoes:35', 'correcao:15', 'teoria:10']
  );
  assert.equal(p.at(-1).material_id, 2);
  const first = p.find((s) => s.step === 'teoria');
  assert.equal(first.material_id, 1);
  assert.equal(first.minutes, 25);
  assert.equal(first.finishes_material, true);
});

test('material maior que o espaço continua no bloco seguinte', () => {
  const p = buildPlan({ availableMin: 230, queue: [mat(1, 45)] });
  const pieces = p.filter((s) => s.material_id === 1);
  assert.equal(pieces.length, 2);
  assert.equal(pieces[0].finishes_material, false);
  assert.equal(pieces[1].finishes_material, true);
  assert.equal(planMinutes(p), 230);
});

test('nunca termina com pausa e sobra pequena vai para a última etapa', () => {
  for (const t of [50, 55, 65, 75, 110, 125, 270]) {
    const p = buildPlan({ availableMin: t, queue: [mat(1, 30), mat(2, 30)] });
    assert.equal(planMinutes(p), t, `t=${t}`);
    assert.notEqual(p.at(-1).step, 'pausa', `t=${t}`);
  }
});

test('fila vazia ainda monta a sessão', () => {
  const p = buildPlan({ availableMin: 90, queue: [] });
  assert.equal(planMinutes(p), 90);
  assert.ok(p.some((s) => s.step === 'teoria'));
});

test('restante considera a página onde parou', () => {
  assert.equal(remainingMinutes(mat(1, 60, { page_start: 1, page_end: 100, resume_page: 51 })), 30);
});
