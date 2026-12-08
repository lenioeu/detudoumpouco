// Revisão espaçada (SPEC §5): item novo → D+1, D+7, D+30 (contados da criação).
// Acertou → próximo intervalo; errou → volta para D+1. Estágio 3 = concluída.

export const OFFSETS = [1, 7, 30];
export const DONE = 3;

export function addDays(isoDate, days) {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export const newReview = (today) => ({ stage: 0, due_date: addDays(today, OFFSETS[0]) });

export function answer(stage, correct, today) {
  if (!correct) return { stage: 0, due_date: addDays(today, OFFSETS[0]) };
  const next = stage + 1;
  if (next >= DONE) return { stage: DONE, due_date: today };
  return { stage: next, due_date: addDays(today, OFFSETS[next] - OFFSETS[stage]) };
}
