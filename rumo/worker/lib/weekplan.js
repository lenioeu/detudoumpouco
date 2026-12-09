import { addDays, localModifier, weekStart, weekday } from './stats.js';
import { isMastered, rebalance } from './rebalance.js';

// Dados do banco para o reequilíbrio e para seguir o plano da semana.

// Semana alvo: de segunda a sábado, a semana corrente; no domingo, a próxima.
export const targetWeek = (today) => (weekday(today) === 0 ? addDays(today, 1) : weekStart(today));

const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);

// Horas da pasta na semana pela rotina, divididas igualmente entre as pastas ativas.
export async function routineShareMinutes(DB, uid) {
  const r = await DB.prepare(
    `SELECT (SELECT COALESCE(SUM(minutes), 0) FROM routine WHERE user_id = ?) AS total,
            (SELECT COUNT(*) FROM folders WHERE user_id = ? AND archived = 0) AS folders`
  ).bind(uid, uid).first();
  return r.folders ? Math.round(r.total / r.folders) : 0;
}

// Plano aplicado que vale para a semana (o da própria semana ou o último anterior, que continua valendo).
export async function planForWeek(DB, folderId, ws) {
  const row = await DB.prepare(
    `SELECT * FROM week_plans WHERE folder_id = ? AND applied_at IS NOT NULL AND week_start <= ?
      ORDER BY week_start DESC LIMIT 1`
  ).bind(folderId, ws).first();
  if (!row) return null;
  return { ...row, allocations: JSON.parse(row.allocations), reasons: row.reasons ? JSON.parse(row.reasons) : null, carried: row.week_start !== ws };
}

export async function weekTargetMinutes(DB, uid, folderId, ws) {
  const plan = await planForWeek(DB, folderId, ws);
  if (plan) return plan.allocations.reduce((a, x) => a + x.minutes, 0);
  return routineShareMinutes(DB, uid);
}

// Minutos de foco por matéria nas sessões da pasta entre duas datas locais [from, to).
export async function doneByDiscipline(DB, folderId, from, to, offset) {
  const mod = localModifier(offset);
  const { results } = await DB.prepare(
    `SELECT sub.discipline, SUM(COALESCE(te.seconds, 0)) / 60.0 AS minutes
       FROM time_entries te JOIN sessions s ON s.id = te.session_id JOIN subjects sub ON sub.id = te.subject_id
      WHERE s.folder_id = ? AND te.step != 'pausa' AND date(te.started_at, '${mod}') >= ? AND date(te.started_at, '${mod}') < ?
      GROUP BY sub.discipline`
  ).bind(folderId, from, to).all();
  return Object.fromEntries(results.map((r) => [r.discipline, r.minutes]));
}

// Dias desde a última vez que cada matéria foi estudada (em qualquer pasta: o progresso é do usuário).
export async function daysSinceByDiscipline(DB, uid, today, offset) {
  const mod = localModifier(offset);
  const { results } = await DB.prepare(
    `SELECT sub.discipline, MAX(date(te.started_at, '${mod}')) AS last
       FROM time_entries te JOIN sessions s ON s.id = te.session_id JOIN subjects sub ON sub.id = te.subject_id
      WHERE s.user_id = ? AND te.step != 'pausa' GROUP BY sub.discipline`
  ).bind(uid).all();
  return Object.fromEntries(results.map((r) => [r.discipline, Math.max(0, daysBetween(r.last, today))]));
}

async function folderSubjects(DB, folderId) {
  const { results } = await DB.prepare(
    `SELECT s.id, s.discipline, s.name, fs.weight, fs.mastered_at
       FROM folder_subjects fs JOIN subjects s ON s.id = fs.subject_id WHERE fs.folder_id = ?
      ORDER BY s.discipline, s.name`
  ).bind(folderId).all();
  return results;
}

// Últimos blocos (sessões) de questões de um assunto, do mais recente ao mais antigo.
async function subjectBlocks(DB, subjectId) {
  const { results } = await DB.prepare(
    `SELECT an.session_id, COUNT(*) AS answered, SUM(an.correct) AS correct, MAX(an.answered_at) AS last
       FROM answers an JOIN questions q ON q.id = an.question_id
      WHERE q.subject_id = ? AND an.session_id IS NOT NULL
      GROUP BY an.session_id ORDER BY last DESC LIMIT 10`
  ).bind(subjectId).all();
  return results;
}

export async function masteredSubjectIds(DB, folderId) {
  const { results } = await DB.prepare('SELECT subject_id FROM folder_subjects WHERE folder_id = ? AND mastered_at IS NOT NULL').bind(folderId).all();
  return new Set(results.map((r) => r.subject_id));
}

// Proposta de reequilíbrio para a semana alvo (não grava nada).
export async function proposal(DB, uid, folderId, today, offset) {
  const ws = targetWeek(today);
  const prevPlan = await DB.prepare(
    `SELECT * FROM week_plans WHERE folder_id = ? AND applied_at IS NOT NULL AND week_start < ?
      ORDER BY week_start DESC LIMIT 1`
  ).bind(folderId, ws).first();
  const prev = prevPlan ? Object.fromEntries(JSON.parse(prevPlan.allocations).map((a) => [a.discipline, a.minutes])) : {};

  const subjects = await folderSubjects(DB, folderId);
  const newlyMastered = [];
  for (const s of subjects) {
    if (!s.mastered_at && isMastered(await subjectBlocks(DB, s.id))) newlyMastered.push(s);
  }
  const out = new Set(newlyMastered.map((s) => s.id));

  const weights = {};
  for (const s of subjects) {
    if (s.mastered_at || out.has(s.id)) continue;
    weights[s.discipline] = (weights[s.discipline] || 0) + s.weight;
  }

  const { results: acc } = await DB.prepare(
    `SELECT s.discipline, COUNT(*) AS answered, SUM(an.correct) AS correct
       FROM answers an JOIN questions q ON q.id = an.question_id JOIN subjects s ON s.id = q.subject_id
      WHERE q.user_id = ? AND q.subject_id IN (SELECT subject_id FROM folder_subjects WHERE folder_id = ?)
        AND an.answered_at >= ?
      GROUP BY s.discipline`
  ).bind(uid, folderId, `${addDays(today, -30)} 00:00:00`).all();
  const accBy = Object.fromEntries(acc.map((a) => [a.discipline, a]));

  const done = await doneByDiscipline(DB, folderId, addDays(ws, -7), ws, offset);
  const since = await daysSinceByDiscipline(DB, uid, today, offset);
  const total = await routineShareMinutes(DB, uid);

  const result = rebalance({
    totalMinutes: total,
    disciplines: Object.entries(weights).map(([discipline, weight]) => ({
      discipline,
      weight,
      accuracy: accBy[discipline]?.answered ? accBy[discipline].correct / accBy[discipline].answered : null,
      answered: accBy[discipline]?.answered || 0,
      doneMinutes: done[discipline] || 0,
      prevMinutes: prevPlan ? prev[discipline] || 0 : null,
      daysSince: since[discipline] ?? null,
    })),
  });
  return {
    week_start: ws,
    previous_week_start: prevPlan?.week_start || null,
    ...result,
    mastered_new: newlyMastered.map((s) => ({ subject_id: s.id, discipline: s.discipline, name: s.name })),
  };
}

// Grava a proposta: aplicada (botão) ou rascunho (domingo automático, aguarda a prévia).
export async function savePlan(DB, folderId, p, { applied }) {
  const reasons = p.allocations.map((a) => ({ discipline: a.discipline, reason: a.reason, notes: a.notes }));
  const allocations = p.allocations.map(({ discipline, minutes, prev_minutes, done_minutes, accuracy, weight_share }) =>
    ({ discipline, minutes, prev_minutes, done_minutes, accuracy, weight_share }));
  const stmts = [
    DB.prepare(
      `INSERT INTO week_plans (id, folder_id, week_start, allocations, reasons, applied_at) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (folder_id, week_start) DO UPDATE SET allocations = excluded.allocations, reasons = excluded.reasons,
         applied_at = excluded.applied_at`
    ).bind(crypto.randomUUID(), folderId, p.week_start, JSON.stringify(allocations), JSON.stringify(reasons), applied ? new Date().toISOString() : null),
  ];
  if (applied) {
    for (const s of p.mastered_new) {
      stmts.push(DB.prepare('UPDATE folder_subjects SET mastered_at = ? WHERE folder_id = ? AND subject_id = ?')
        .bind(new Date().toISOString(), folderId, s.subject_id));
    }
  }
  await DB.batch(stmts);
}

// Fila da sessão seguindo o plano: horas que faltam por matéria nesta semana, matérias esquecidas,
// materiais novos já começados hoje e assuntos dominados.
export async function queueContext(DB, uid, folderId, today, offset) {
  const ws = weekStart(today);
  const plan = await planForWeek(DB, folderId, ws);
  const done = await doneByDiscipline(DB, folderId, ws, addDays(ws, 7), offset);
  const remaining = {};
  if (plan) for (const a of plan.allocations) remaining[a.discipline] = a.minutes - (done[a.discipline] || 0);
  const mod = localModifier(offset);
  const started = await DB.prepare(
    `SELECT COUNT(*) AS n FROM (
       SELECT te.material_id, MIN(te.started_at) AS first FROM time_entries te JOIN sessions s ON s.id = te.session_id
        WHERE s.user_id = ? AND te.material_id IS NOT NULL AND te.step IN ('teoria') GROUP BY te.material_id
     ) WHERE date(first, '${mod}') = ?`
  ).bind(uid, today).first();
  return {
    remaining,
    daysSince: await daysSinceByDiscipline(DB, uid, today, offset),
    mastered: await masteredSubjectIds(DB, folderId),
    newStartedToday: started.n,
  };
}
