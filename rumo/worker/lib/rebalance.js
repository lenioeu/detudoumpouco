// Reequilíbrio semanal da pasta (SPEC §5). Funções puras, testadas em test/rebalance.test.js.
//
// Prioridade por matéria = peso_edital × (1 − acerto) + déficit_de_horas_normalizado
//   peso_edital: participação da matéria na soma dos pesos da pasta (0..1)
//   acerto: últimos 30 dias; sem questões, vale 0,5 (neutro)
//   déficit normalizado: horas planejadas e não feitas na semana anterior ÷ horas da semana (0..1)
// Regras: cada matéria muda no máximo 30% por rodada; nenhuma fica sem tempo (mínimo que garante
// aparecer na semana, para não passar de 7 dias sem estudo); arredonda em 5 min e fecha o total.

export const MAX_CHANGE = 0.3;
export const MIN_MINUTES = 30;
export const STEP = 5;
export const NEUTRAL_ACCURACY = 0.5;
export const MASTERY = { blocks: 3, minAnswers: 3, accuracy: 0.85 };
export const MAX_NEW_PER_DAY = 2;
export const MAX_DAYS_AWAY = 7;

const round5 = (m) => Math.round(m / STEP) * STEP;

export function fmtMin(min) {
  const m = Math.round(min);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const r = m % 60;
  return r ? `${h}h${String(r).padStart(2, '0')}` : `${h}h`;
}

/**
 * @param {object} p
 * @param {number} p.totalMinutes  horas da pasta na semana (rotina)
 * @param {Array<{discipline:string, weight:number, accuracy:number|null, answered:number,
 *   doneMinutes:number, prevMinutes:number|null, daysSince:number|null}>} p.disciplines
 */
export function rebalance({ totalMinutes, disciplines }) {
  const total = Math.max(0, Math.round(totalMinutes));
  const list = disciplines.filter((d) => d.weight > 0);
  if (!list.length || !total) return { total, allocations: [] };

  const W = list.reduce((a, d) => a + d.weight, 0);
  const prevSum = list.reduce((a, d) => a + (d.prevMinutes || 0), 0);
  const hasPrev = prevSum > 0;
  const floor = Math.min(MIN_MINUTES, total / list.length);

  const rows = list.map((d) => {
    const share = d.weight / W;
    // base: plano anterior reescalado para o total atual; sem plano, divisão pelo peso
    const base = hasPrev ? ((d.prevMinutes || 0) * total) / prevSum : total * share;
    const done = d.doneMinutes || 0;
    const deficit = hasPrev ? Math.max(0, base - done) / total : 0;
    const acc = d.accuracy == null ? NEUTRAL_ACCURACY : d.accuracy;
    const priority = share * (1 - acc) + deficit;
    return { ...d, share, base, done, deficit, acc, priority };
  });

  const P = rows.reduce((a, r) => a + r.priority, 0);
  for (const r of rows) {
    r.raw = P > 0 ? (total * r.priority) / P : total * r.share;
    r.lo = Math.max(floor, hasPrev && r.base > 0 ? r.base * (1 - MAX_CHANGE) : 0);
    r.hi = hasPrev && r.base > 0 ? Math.max(r.lo, r.base * (1 + MAX_CHANGE)) : total;
    r.x = Math.min(r.hi, Math.max(r.lo, r.raw));
  }

  // fecha o total redistribuindo entre quem ainda tem folga, proporcional à prioridade
  for (let i = 0; i < 20; i++) {
    const diff = total - rows.reduce((a, r) => a + r.x, 0);
    if (Math.abs(diff) < 0.5) break;
    const free = rows.filter((r) => (diff > 0 ? r.x < r.hi - 1e-9 : r.x > r.lo + 1e-9));
    if (!free.length) break;
    const wsum = free.reduce((a, r) => a + (r.raw || 1), 0);
    for (const r of free) r.x = Math.min(r.hi, Math.max(r.lo, r.x + (diff * (r.raw || 1)) / wsum));
  }

  // arredonda em 5 min; a diferença do arredondamento vai para a matéria de maior prioridade
  for (const r of rows) r.minutes = Math.max(STEP, round5(r.x));
  const drift = round5(total) - rows.reduce((a, r) => a + r.minutes, 0);
  if (drift) {
    const top = [...rows].sort((a, b) => b.priority - a.priority)[0];
    top.minutes = Math.max(STEP, top.minutes + drift);
  }

  const allocations = rows.map((r) => {
    const prev = hasPrev ? round5(r.base) : null;
    const notes = [];
    if (hasPrev && r.base > 0 && r.raw > r.hi + 1) notes.push('alta limitada a +30% nesta rodada');
    if (hasPrev && r.base > 0 && r.raw < r.lo - 1 && r.lo > floor) notes.push('queda limitada a −30% nesta rodada');
    if (r.raw < floor - 1 && r.minutes <= round5(floor) + STEP) notes.push('tempo mínimo garantido para não ficar 7 dias sem estudar');
    if (r.daysSince != null && r.daysSince >= MAX_DAYS_AWAY) notes.push(`há ${r.daysSince} dias sem estudar: entra primeiro nas próximas sessões`);
    if (r.daysSince == null) notes.push('ainda não estudada: entra primeiro nas próximas sessões');
    if (hasPrev && r.base - r.done >= STEP) notes.push(`fez ${fmtMin(r.done)} de ${fmtMin(r.base)} planejados na semana anterior`);
    const accText = r.accuracy == null ? 'sem questões' : `acerto ${Math.round(r.accuracy * 100)}%`;
    const head = hasPrev
      ? `${r.discipline} ${fmtMin(prev)} → ${fmtMin(r.minutes)}`
      : `${r.discipline} ${fmtMin(r.minutes)}`;
    return {
      discipline: r.discipline,
      minutes: r.minutes,
      prev_minutes: prev,
      done_minutes: Math.round(r.done),
      weight_share: Math.round(r.share * 1000) / 1000,
      accuracy: r.accuracy,
      answered: r.answered || 0,
      priority: Math.round(r.priority * 1000) / 1000,
      reason: `${head}: ${accText}, peso ${Math.round(r.share * 100)}%`,
      notes,
    };
  });
  allocations.sort((a, b) => b.minutes - a.minutes);
  return { total: round5(total), based_on: hasPrev ? 'plano anterior' : 'pesos do edital', allocations };
}

// Assunto dominado: acerto > 85% nos 3 últimos blocos (sessões) com pelo menos 3 questões cada.
// `blocks`: do mais recente para o mais antigo, [{ answered, correct }].
export function isMastered(blocks) {
  const valid = blocks.filter((b) => b.answered >= MASTERY.minAnswers);
  if (valid.length < MASTERY.blocks) return false;
  return valid.slice(0, MASTERY.blocks).every((b) => b.correct / b.answered > MASTERY.accuracy);
}

/**
 * Ordena a fila para a sessão: material interrompido primeiro; depois matérias há 7+ dias sem estudo;
 * depois a matéria com mais horas planejadas ainda por fazer na semana. Dentro da matéria, a ordem do usuário.
 * Tira materiais de assuntos dominados e limita materiais novos a 2 por dia.
 */
export function orderQueue(queue, { remaining = {}, daysSince = {}, mastered = new Set(), newStartedToday = 0 } = {}) {
  const pos = new Map(queue.map((m, i) => [m, i]));
  const away = (m) => {
    const d = daysSince[m.discipline];
    return d === undefined || d === null || d >= MAX_DAYS_AWAY;
  };
  const sorted = queue
    .filter((m) => !mastered.has(m.subject_id))
    .sort((a, b) => {
      const ia = a.status === 'em_andamento' && a.resume_page ? 0 : 1;
      const ib = b.status === 'em_andamento' && b.resume_page ? 0 : 1;
      if (ia !== ib) return ia - ib;
      const aa = away(a) ? 0 : 1;
      const ab = away(b) ? 0 : 1;
      if (aa !== ab) return aa - ab;
      const ra = remaining[a.discipline] ?? 0;
      const rb = remaining[b.discipline] ?? 0;
      if (ra !== rb) return rb - ra;
      return pos.get(a) - pos.get(b);
    });
  // no máximo 2 materiais de teoria novos por dia (contando os já começados hoje)
  let newLeft = Math.max(0, MAX_NEW_PER_DAY - newStartedToday);
  return sorted.filter((m) => {
    const isNew = m.status === 'pendente' && !m.resume_page && !m.started && (m.kind === 'pdf' || m.kind === 'video');
    if (!isNew) return true;
    if (newLeft <= 0) return false;
    newLeft -= 1;
    return true;
  });
}
