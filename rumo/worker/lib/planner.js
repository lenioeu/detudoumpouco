// Montagem automática da sessão (SPEC §4.3). Função pura: recebe tempo e fila, devolve as etapas.
//
// - até 45 min: revisões vencidas (se houver) + bloco curto de questões e correção;
// - tempo normal: blocos de `blockMin` alternando
//     estudo  = revisão (20%) → teoria → lei seca (30%)
//     prática = questões (70%) → correção (30%)
//   com pausa de `pauseMin` entre blocos;
// - sobra ≥ 10 min vira bloco menor (puxa o próximo material da fila); sobra menor vai para a última etapa.

export const STEP_LABEL = {
  revisao: 'Revisão',
  teoria: 'Teoria',
  lei_seca: 'Lei seca',
  pausa: 'Pausa',
  questoes: 'Questões',
  correcao: 'Correção',
  consolidar: 'Consolidar',
};

// Minutos que ainda faltam num material (considera onde parou, se houver páginas).
export function remainingMinutes(m) {
  const total = Math.max(1, Math.round((m.est_display_seconds ?? m.est_seconds) / 60));
  if (m.resume_page && m.page_start && m.page_end && m.page_end >= m.page_start) {
    const span = m.page_end - m.page_start + 1;
    const done = Math.min(Math.max(m.resume_page - m.page_start, 0), span);
    return Math.max(5, Math.round(total * (1 - done / span)));
  }
  return total;
}

const pick = (m) =>
  m && {
    material_id: m.id,
    subject_id: m.subject_id,
    title: m.title,
    subject: m.subject_name ? `${m.discipline} — ${m.subject_name}` : null,
  };

export function buildPlan({ availableMin, blockMin = 50, pauseMin = 10, queue = [], dueReviews = 0 }) {
  const T = Math.max(5, Math.round(availableMin));
  const theory = queue
    .filter((m) => m.kind === 'pdf' || m.kind === 'video')
    .map((m) => ({ ...m, left: remainingMinutes(m) }));
  const laws = queue.filter((m) => m.kind === 'lei_seca');
  const qmats = queue.filter((m) => m.kind === 'questoes');
  const fallbackSubject = queue[0] ? pick(queue[0]) : null;

  const steps = [];
  let lastSubject = fallbackSubject;
  const add = (step, minutes, block, extra = {}) => {
    if (minutes > 0) steps.push({ step, minutes, block, ...extra });
  };
  const questionsFor = (subj) => {
    const q = qmats.find((m) => !subj || m.subject_id === subj.subject_id) || null;
    return q ? { ...pick(q), url: q.url || null } : subj ? { subject_id: subj.subject_id, subject: subj.subject } : {};
  };

  // ---- sessão curta ----
  if (T <= 45) {
    const rev = dueReviews > 0 ? Math.min(15, Math.round(T * 0.35)) : 0;
    const q = Math.round((T - rev) * 0.7);
    add('revisao', rev, 0);
    add('questoes', q, 0, questionsFor(lastSubject));
    add('correcao', T - rev - q, 0, lastSubject ? { subject_id: lastSubject.subject_id, subject: lastSubject.subject } : {});
    return steps;
  }

  // ---- sessão normal ----
  let remaining = T;
  let block = 0;
  let study = true;

  const fillTheory = (minutes) => {
    let slot = minutes;
    while (slot > 0) {
      const m = theory[0];
      if (!m) {
        add('teoria', slot, block, lastSubject ? { subject_id: lastSubject.subject_id, subject: lastSubject.subject } : {});
        return;
      }
      // pedaço muito pequeno do próximo material não compensa: estende o atual
      const take = m.left <= slot ? m.left : slot;
      const finishes = take >= m.left;
      const rest = slot - take;
      const extend = finishes && rest > 0 && rest < 10;
      add('teoria', extend ? slot : take, block, {
        ...pick(m),
        kind: m.kind,
        document_id: m.document_id || null,
        page_start: m.resume_page || m.page_start || null,
        page_end: m.page_end || null,
        url: m.url || null,
        finishes_material: finishes,
      });
      lastSubject = pick(m);
      m.left -= take;
      if (m.left <= 0) theory.shift();
      slot = extend ? 0 : rest;
    }
  };

  while (remaining >= 10) {
    const len = Math.min(blockMin, remaining);
    if (study) {
      if (len < 30) {
        fillTheory(len);
      } else {
        const rev = Math.round(len * 0.2);
        const lei = Math.round(len * 0.3);
        add('revisao', rev, block);
        fillTheory(len - rev - lei);
        const law = laws.find((m) => m.subject_id === lastSubject?.subject_id) || laws[0];
        add('lei_seca', lei, block, law
          ? { ...pick(law), kind: law.kind, document_id: law.document_id || null, page_start: law.resume_page || law.page_start || null, page_end: law.page_end || null, url: law.url || null }
          : lastSubject ? { subject_id: lastSubject.subject_id, subject: lastSubject.subject } : {});
      }
    } else {
      const q = Math.round(len * 0.7);
      add('questoes', q, block, questionsFor(lastSubject));
      add('correcao', len - q, block, lastSubject ? { subject_id: lastSubject.subject_id, subject: lastSubject.subject } : {});
    }
    remaining -= len;
    block += 1;
    study = !study;
    if (remaining >= pauseMin + 10) {
      add('pausa', pauseMin, block - 1);
      remaining -= pauseMin;
    }
  }
  // sobra pequena vai para a última etapa que não é pausa
  if (remaining > 0) {
    const last = [...steps].reverse().find((s) => s.step !== 'pausa');
    if (last) last.minutes += remaining;
  }
  return steps;
}

export const planMinutes = (steps) => steps.reduce((a, s) => a + s.minutes, 0);
