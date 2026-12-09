import { Hono } from 'hono';
import { isoDate, notFound } from '../lib/http.js';
import { addDays, weekStart } from '../lib/stats.js';
import { doneByDiscipline, planForWeek, proposal, routineShareMinutes, savePlan, targetWeek } from '../lib/weekplan.js';
import { ownFolder } from './folders.js';

// Reequilíbrio semanal da pasta: plano da semana, prévia, aplicar, rascunho do domingo e assuntos dominados.

const plans = new Hono();

const today = (c, b = {}) =>
  isoDate(b.today || c.req.query('today') || c.req.header('X-Local-Date'), 'today') || new Date().toISOString().slice(0, 10);
function offset(c) {
  const v = Number(c.req.query('offset') ?? c.req.header('X-Tz-Offset'));
  return Number.isInteger(v) && Math.abs(v) <= 840 ? v : 180;
}

async function draftFor(DB, folderId, ws) {
  const row = await DB.prepare('SELECT * FROM week_plans WHERE folder_id = ? AND applied_at IS NULL AND week_start >= ? ORDER BY week_start LIMIT 1')
    .bind(folderId, ws).first();
  return row ? { ...row, allocations: JSON.parse(row.allocations), reasons: row.reasons ? JSON.parse(row.reasons) : null } : null;
}

// Plano em vigor na semana, feito × planejado por matéria, rascunho pendente e assuntos dominados.
plans.get('/:folderId', async (c) => {
  const f = await ownFolder(c, c.req.param('folderId'));
  const t = today(c);
  const ws = weekStart(t);
  const plan = await planForWeek(c.env.DB, f.id, ws);
  const done = await doneByDiscipline(c.env.DB, f.id, ws, addDays(ws, 7), offset(c));
  const disciplines = new Set([...(plan?.allocations || []).map((a) => a.discipline), ...Object.keys(done)]);
  const progress = [...disciplines].map((d) => ({
    discipline: d,
    planned_minutes: plan?.allocations.find((a) => a.discipline === d)?.minutes ?? null,
    done_minutes: Math.round(done[d] || 0),
  })).sort((a, b) => (b.planned_minutes ?? 0) - (a.planned_minutes ?? 0) || b.done_minutes - a.done_minutes);
  const { results: mastered } = await c.env.DB.prepare(
    `SELECT s.id AS subject_id, s.discipline, s.name, fs.mastered_at
       FROM folder_subjects fs JOIN subjects s ON s.id = fs.subject_id
      WHERE fs.folder_id = ? AND fs.mastered_at IS NOT NULL ORDER BY s.discipline, s.name`
  ).bind(f.id).all();
  return c.json({
    today: t,
    week_start: ws,
    target_week_start: targetWeek(t),
    routine_minutes: await routineShareMinutes(c.env.DB, c.get('user').id),
    plan,
    progress,
    draft: await draftFor(c.env.DB, f.id, ws),
    mastered,
  });
});

// Prévia: o que muda e por quê. Não grava.
plans.get('/:folderId/preview', async (c) => {
  const f = await ownFolder(c, c.req.param('folderId'));
  return c.json(await proposal(c.env.DB, c.get('user').id, f.id, today(c), offset(c)));
});

// Aplica: recalcula no servidor (a prévia pode ter ficado velha) e grava o plano da semana alvo.
plans.post('/:folderId/apply', async (c) => {
  const f = await ownFolder(c, c.req.param('folderId'));
  const b = await c.req.json().catch(() => ({}));
  const p = await proposal(c.env.DB, c.get('user').id, f.id, today(c, b), offset(c));
  if (!p.allocations.length) return c.json({ error: 'a pasta não tem assuntos com peso, ou a rotina está zerada' }, 400);
  await savePlan(c.env.DB, f.id, p, { applied: true });
  return c.json({ ...p, applied: true });
});

// Descarta o rascunho automático do domingo.
plans.delete('/:folderId/draft', async (c) => {
  const f = await ownFolder(c, c.req.param('folderId'));
  await c.env.DB.prepare('DELETE FROM week_plans WHERE folder_id = ? AND applied_at IS NULL').bind(f.id).run();
  return c.json({ ok: true });
});

// Devolve um assunto dominado à fila.
plans.post('/:folderId/subjects/:subjectId/unmaster', async (c) => {
  const f = await ownFolder(c, c.req.param('folderId'));
  const r = await c.env.DB.prepare('UPDATE folder_subjects SET mastered_at = NULL WHERE folder_id = ? AND subject_id = ?')
    .bind(f.id, c.req.param('subjectId')).run();
  if (!r.meta.changes) throw notFound('assunto não encontrado na pasta');
  return c.json({ ok: true });
});

export default plans;

// Domingo (cron): prepara o rascunho da semana seguinte de cada pasta, para o usuário ver a prévia e aplicar.
// O cron roda em UTC; a data local usa o horário de Brasília (uso próprio, MVP).
export async function sundayDrafts(env, now = new Date()) {
  const local = new Date(now.getTime() - 180 * 60000).toISOString().slice(0, 10);
  const { results: folders } = await env.DB.prepare(
    'SELECT f.id, f.user_id FROM folders f WHERE f.archived = 0'
  ).all();
  let created = 0;
  for (const f of folders) {
    const ws = targetWeek(local);
    const exists = await env.DB.prepare('SELECT 1 FROM week_plans WHERE folder_id = ? AND week_start = ?').bind(f.id, ws).first();
    if (exists) continue;
    const p = await proposal(env.DB, f.user_id, f.id, local, 180);
    if (!p.allocations.length) continue;
    await savePlan(env.DB, f.id, p, { applied: false });
    created++;
  }
  return created;
}
