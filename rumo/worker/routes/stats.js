import { Hono } from 'hono';
import { isoDate } from '../lib/http.js';
import { addDays, localModifier, streak, weekday, weekStart } from '../lib/stats.js';
import { planForWeek, weekTargetMinutes } from '../lib/weekplan.js';

// Métricas do painel: horas da semana (reais × rotina), sequência, acerto, pastas e sessões recentes.
// O navegador manda a data local (`today`) e o fuso (`offset` = Date#getTimezoneOffset()).

const stats = new Hono();

// Segundos de foco de uma entrada (aberta conta até agora); pausas não contam.
const SECS = `COALESCE(te.seconds, CAST((julianday('now') - julianday(te.started_at)) * 86400 AS INTEGER))`;

stats.get('/dashboard', async (c) => {
  const uid = c.get('user').id;
  const DB = c.env.DB;
  const today = isoDate(c.req.query('today'), 'today') || new Date().toISOString().slice(0, 10);
  const mod = localModifier(Number(c.req.query('offset')));
  const ws = weekStart(today);
  const prevWs = addDays(ws, -7);
  const LOCAL = `date(te.started_at, '${mod}')`;
  const LOCAL_AN = `date(an.answered_at, '${mod}')`;

  const routine = (await DB.prepare('SELECT weekday, minutes FROM routine WHERE user_id = ?').bind(uid).all()).results;
  const perDay = Array(7).fill(0);
  for (const r of routine) perDay[r.weekday] = r.minutes * 60;

  // horas por dia local, das duas últimas semanas + histórico para a sequência
  const { results: daily } = await DB.prepare(
    `SELECT ${LOCAL} AS day, SUM(${SECS}) AS seconds, COUNT(DISTINCT te.session_id) AS sessions
       FROM time_entries te JOIN sessions s ON s.id = te.session_id
      WHERE s.user_id = ? AND te.step != 'pausa' AND te.started_at >= ?
      GROUP BY day`
  ).bind(uid, `${addDays(today, -120)}T00:00:00`).all();
  const byDay = Object.fromEntries(daily.map((d) => [d.day, d]));
  const days = Array.from({ length: 7 }, (_, i) => {
    const date = addDays(ws, i);
    return { date, weekday: weekday(date), seconds: byDay[date]?.seconds || 0, target_seconds: perDay[weekday(date)] };
  });
  const sumRange = (from, to) => daily.filter((d) => d.day >= from && d.day <= to).reduce((a, d) => a + d.seconds, 0);
  const done = sumRange(ws, addDays(ws, 6));
  // semana anterior até o mesmo dia, para comparar com justiça
  const prevDone = sumRange(prevWs, addDays(prevWs, (weekday(today) + 6) % 7));

  // foco líquido da semana: tempo em etapa ÷ tempo total das sessões
  const focus = await DB.prepare(
    `SELECT SUM(CASE WHEN te.step != 'pausa' THEN ${SECS} ELSE 0 END) AS focus, SUM(${SECS}) AS total,
            COUNT(DISTINCT te.session_id) AS sessions
       FROM time_entries te JOIN sessions s ON s.id = te.session_id
      WHERE s.user_id = ? AND ${LOCAL} >= ?`
  ).bind(uid, ws).first();

  // acerto: semana, semana anterior e pontos fracos (30 dias, mín. 3 respostas)
  const acc = async (from, to) => DB.prepare(
    `SELECT COUNT(*) AS answered, COALESCE(SUM(an.correct), 0) AS correct
       FROM answers an JOIN questions q ON q.id = an.question_id
      WHERE q.user_id = ? AND ${LOCAL_AN} BETWEEN ? AND ?`
  ).bind(uid, from, to).first();
  const { results: weak } = await DB.prepare(
    `SELECT s.id AS subject_id, s.discipline, s.name AS subject_name, COUNT(*) AS answered, SUM(an.correct) AS correct
       FROM answers an JOIN questions q ON q.id = an.question_id JOIN subjects s ON s.id = q.subject_id
      WHERE q.user_id = ? AND ${LOCAL_AN} >= ?
      GROUP BY s.id HAVING COUNT(*) >= 3
      ORDER BY CAST(SUM(an.correct) AS REAL) / COUNT(*), COUNT(*) DESC LIMIT 3`
  ).bind(uid, addDays(today, -30)).all();

  // pastas: horas da semana, meta (rotina dividida igualmente até o reequilíbrio), acerto 30 dias, revisões vencidas
  const { results: folders } = await DB.prepare('SELECT id FROM folders WHERE user_id = ? AND archived = 0').bind(uid).all();
  const weekTarget = perDay.reduce((a, b) => a + b, 0);
  const folderStats = [];
  for (const f of folders) {
    const [h, a, r] = await Promise.all([
      DB.prepare(
        `SELECT COALESCE(SUM(${SECS}), 0) AS n FROM time_entries te JOIN sessions s ON s.id = te.session_id
          WHERE s.folder_id = ? AND te.step != 'pausa' AND ${LOCAL} >= ?`
      ).bind(f.id, ws).first(),
      DB.prepare(
        `SELECT COUNT(*) AS answered, COALESCE(SUM(an.correct), 0) AS correct
           FROM answers an JOIN questions q ON q.id = an.question_id
          WHERE q.user_id = ? AND q.subject_id IN (SELECT subject_id FROM folder_subjects WHERE folder_id = ?)
            AND ${LOCAL_AN} >= ?`
      ).bind(uid, f.id, addDays(today, -30)).first(),
      DB.prepare(
        `SELECT COUNT(*) AS n FROM reviews r
           LEFT JOIN flashcards fc ON r.item_type = 'flashcard' AND fc.id = r.item_id
           LEFT JOIN questions q ON r.item_type = 'question' AND q.id = r.item_id
          WHERE r.user_id = ? AND r.stage < 3 AND r.due_date <= ?
            AND COALESCE(fc.subject_id, q.subject_id) IN (SELECT subject_id FROM folder_subjects WHERE folder_id = ?)`
      ).bind(uid, today, f.id).first(),
    ]);
    folderStats.push({
      id: f.id,
      week_seconds: h.n,
      target_seconds: (await weekTargetMinutes(DB, uid, f.id, ws)) * 60,
      has_plan: !!(await planForWeek(DB, f.id, ws)),
      draft_week: (await DB.prepare('SELECT week_start FROM week_plans WHERE folder_id = ? AND applied_at IS NULL AND week_start >= ?')
        .bind(f.id, ws).first())?.week_start || null,
      answered: a.answered,
      correct: a.correct,
      due_reviews: r.n,
    });
  }

  // horas da semana por matéria
  const { results: byDiscipline } = await DB.prepare(
    `SELECT COALESCE(sub.discipline, 'Revisões e outras') AS discipline, SUM(${SECS}) AS seconds
       FROM time_entries te JOIN sessions s ON s.id = te.session_id
       LEFT JOIN subjects sub ON sub.id = te.subject_id
      WHERE s.user_id = ? AND te.step != 'pausa' AND ${LOCAL} >= ?
      GROUP BY 1 ORDER BY seconds DESC`
  ).bind(uid, ws).all();

  // últimas sessões encerradas
  const { results: recent } = await DB.prepare(
    `SELECT s.id, s.started_at, s.ended_at, s.available_seconds, f.name AS folder_name,
            (SELECT COALESCE(SUM(te.seconds), 0) FROM time_entries te WHERE te.session_id = s.id AND te.step != 'pausa') AS focus_seconds,
            (SELECT COUNT(*) FROM answers an WHERE an.session_id = s.id) AS answered,
            (SELECT COALESCE(SUM(an.correct), 0) FROM answers an WHERE an.session_id = s.id) AS correct
       FROM sessions s JOIN folders f ON f.id = s.folder_id
      WHERE s.user_id = ? AND s.ended_at IS NOT NULL
      ORDER BY s.started_at DESC LIMIT 5`
  ).bind(uid).all();

  return c.json({
    today,
    week_start: ws,
    week: {
      target_seconds: weekTarget,
      done_seconds: done,
      prev_done_seconds: prevDone,
      sessions: focus?.sessions || 0,
      focus_ratio: focus?.total ? Math.round((focus.focus / focus.total) * 100) / 100 : null,
      days,
    },
    streak: streak(daily.filter((d) => d.seconds >= 60).map((d) => d.day), today),
    accuracy: {
      week: await acc(ws, today),
      prev_week: await acc(prevWs, addDays(ws, -1)),
      weak,
    },
    by_discipline: byDiscipline,
    folders: folderStats,
    recent_sessions: recent.map((s) => ({
      ...s,
      total_seconds: Math.max(0, Math.round((Date.parse(s.ended_at) - Date.parse(s.started_at)) / 1000)),
    })),
  });
});

export default stats;
