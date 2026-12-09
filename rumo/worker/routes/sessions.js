import { Hono } from 'hono';
import { bad, body, isoDate, notFound, num, oneOf, ApiError } from '../lib/http.js';
import { buildPlan, STEP_LABEL } from '../lib/planner.js';
import { ownFolder, withEstimate } from './folders.js';
import { orderQueue } from '../lib/rebalance.js';
import { queueContext, weekTargetMinutes } from '../lib/weekplan.js';
import { weekStart } from '../lib/stats.js';

// Sessão guiada (SPEC §4). O servidor carimba todos os horários; o cliente só manda ações.

const sessions = new Hono();
const nowIso = () => new Date().toISOString();
const secondsBetween = (a, b) => Math.max(0, Math.round((Date.parse(b) - Date.parse(a)) / 1000));
const STUDY_STEPS = ['teoria', 'lei_seca'];
// datetime('now') do SQLite: 'AAAA-MM-DD HH:MM:SS' (UTC)
const sqlTime = (iso) => iso.replace('T', ' ').slice(0, 19);
const OPEN_STATUSES = "('pendente','em_andamento','revisao_rapida')";

// ---------- leitura ----------

async function ownSession(c, id) {
  const s = await c.env.DB.prepare(
    `SELECT s.*, f.name AS folder_name, f.board AS folder_board FROM sessions s JOIN folders f ON f.id = s.folder_id
      WHERE s.id = ? AND s.user_id = ?`
  ).bind(id, c.get('user').id).first();
  if (!s) throw notFound('sessão não encontrada');
  s.plan = JSON.parse(s.plan || '[]');
  return s;
}

async function activeSession(c) {
  const row = await c.env.DB.prepare(
    'SELECT id FROM sessions WHERE user_id = ? AND ended_at IS NULL ORDER BY started_at DESC LIMIT 1'
  ).bind(c.get('user').id).first();
  return row ? ownSession(c, row.id) : null;
}

function requireOpen(s) {
  if (s.ended_at) throw new ApiError(409, 'esta sessão já terminou');
}

const openEntry = (c, sessionId) =>
  c.env.DB.prepare('SELECT * FROM time_entries WHERE session_id = ? AND ended_at IS NULL ORDER BY started_at DESC LIMIT 1')
    .bind(sessionId)
    .first();

async function entries(c, sessionId) {
  const { results } = await c.env.DB.prepare(
    `SELECT te.*, m.title AS material_title, s.discipline, s.name AS subject_name
       FROM time_entries te
       LEFT JOIN materials m ON m.id = te.material_id
       LEFT JOIN subjects s ON s.id = te.subject_id
      WHERE te.session_id = ? ORDER BY te.started_at`
  ).bind(sessionId).all();
  return results;
}

// Estado completo para o modo foco.
async function state(c, s) {
  const list = await entries(c, s.id);
  const stepElapsed = s.plan.map(() => 0);
  let pauseSeconds = 0;
  let open = null;
  for (const e of list) {
    const manualPause = e.step === 'pausa' && s.plan[e.step_index]?.step !== 'pausa';
    if (!e.ended_at) {
      open = { step: e.step, step_index: e.step_index, started_at: e.started_at, manual_pause: manualPause };
      continue;
    }
    if (manualPause) pauseSeconds += e.seconds || 0;
    else if (e.step_index != null && stepElapsed[e.step_index] != null) stepElapsed[e.step_index] += e.seconds || 0;
  }

  // dados atuais dos materiais do plano (página onde parou, status)
  const ids = [...new Set(s.plan.map((p) => p.material_id).filter(Boolean))];
  const mats = {};
  if (ids.length) {
    const { results } = await c.env.DB.prepare(
      `SELECT id, title, kind, status, document_id, page_start, page_end, resume_page, url, subject_id
         FROM materials WHERE id IN (${ids.map(() => '?').join(',')})`
    ).bind(...ids).all();
    for (const m of results) mats[m.id] = m;
  }

  return {
    id: s.id,
    folder_id: s.folder_id,
    folder_name: s.folder_name,
    folder_board: s.folder_board,
    available_seconds: s.available_seconds,
    started_at: s.started_at,
    ended_at: s.ended_at,
    current_step: s.current_step,
    paused: !!s.paused,
    now: nowIso(),
    plan: s.plan.map((p, i) => ({ ...p, index: i, label: STEP_LABEL[p.step], material: p.material_id ? mats[p.material_id] || null : null })),
    step_elapsed: stepElapsed,
    pause_seconds: pauseSeconds,
    open_entry: open,
  };
}

// ---------- escrita ----------

async function startEntry(c, s, index, stepName) {
  const p = s.plan[index];
  await c.env.DB.prepare(
    `INSERT INTO time_entries (id, session_id, step, material_id, subject_id, started_at, step_index)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).bind(crypto.randomUUID(), s.id, stepName || p.step, p.material_id || null, p.subject_id || null, nowIso(), index).run();
  if (!stepName && STUDY_STEPS.includes(p.step) && p.material_id) {
    await c.env.DB.prepare("UPDATE materials SET status = 'em_andamento' WHERE id = ? AND status = 'pendente'")
      .bind(p.material_id)
      .run();
  }
}

async function closeOpen(c, s, endedEarly = false) {
  const e = await openEntry(c, s.id);
  if (!e) return null;
  const end = nowIso();
  const seconds = secondsBetween(e.started_at, end);
  await c.env.DB.prepare('UPDATE time_entries SET ended_at = ?, seconds = ?, ended_early = ? WHERE id = ?')
    .bind(end, seconds, endedEarly ? 1 : 0, e.id)
    .run();
  return { ...e, ended_at: end, seconds };
}

const savePlan = (c, s) =>
  c.env.DB.prepare('UPDATE sessions SET plan = ?, current_step = ?, paused = ? WHERE id = ?')
    .bind(JSON.stringify(s.plan), s.current_step, s.paused ? 1 : 0, s.id)
    .run();

async function stepElapsedSeconds(c, s, index) {
  const r = await c.env.DB.prepare(
    `SELECT COALESCE(SUM(seconds), 0) AS n FROM time_entries
      WHERE session_id = ? AND step_index = ? AND ended_at IS NOT NULL AND (step != 'pausa' OR ? = 'pausa')`
  ).bind(s.id, index, s.plan[index].step).first();
  return r.n;
}

// Fator de ritmo = média (últimos 10 materiais concluídos) de tempo real ÷ estimativa base.
async function recalcPace(c) {
  const uid = c.get('user').id;
  const { results } = await c.env.DB.prepare(
    `SELECT m.est_seconds, SUM(te.seconds) AS real
       FROM materials m
       JOIN folders f ON f.id = m.folder_id
       JOIN time_entries te ON te.material_id = m.id AND te.step != 'pausa' AND te.seconds IS NOT NULL
      WHERE f.user_id = ? AND m.completed_at IS NOT NULL
      GROUP BY m.id ORDER BY m.completed_at DESC LIMIT 10`
  ).bind(uid).all();
  // ignora materiais "pulados" (menos de 2 min reais) e só recalibra com 3 amostras
  const ratios = results
    .filter((r) => r.real >= 120 && r.est_seconds > 0)
    .map((r) => r.real / r.est_seconds)
    .filter((x) => x >= 0.2 && x <= 5);
  if (ratios.length < 3) return;
  const avg = ratios.reduce((a, b) => a + b, 0) / ratios.length;
  const pace = Math.round(Math.min(3, Math.max(0.4, avg)) * 100) / 100;
  await c.env.DB.prepare('UPDATE users SET pace_factor = ? WHERE id = ?').bind(pace, uid).run();
}

async function completeMaterial(c, materialId) {
  await c.env.DB.prepare(
    "UPDATE materials SET status = 'concluido', resume_page = NULL, completed_at = ? WHERE id = ?"
  ).bind(nowIso(), materialId).run();
  await recalcPace(c);
}

// "Parar aqui": guarda a página e devolve o material ao topo da fila.
async function stopHere(c, s, materialId, page) {
  const m = await c.env.DB.prepare('SELECT folder_id FROM materials WHERE id = ?').bind(materialId).first();
  if (!m) return;
  const { top } = await c.env.DB.prepare('SELECT COALESCE(MIN(queue_pos), 1) AS top FROM materials WHERE folder_id = ?')
    .bind(m.folder_id)
    .first();
  await c.env.DB.prepare(
    "UPDATE materials SET resume_page = ?, status = 'em_andamento', queue_pos = ? WHERE id = ?"
  ).bind(page, top - 1, materialId).run();
}

async function finishSession(c, s) {
  await closeOpen(c, s);
  await c.env.DB.prepare('UPDATE sessions SET ended_at = ?, paused = 0 WHERE id = ?').bind(nowIso(), s.id).run();
}

// Fila da pasta na ordem da sessão: segue o plano da semana (reequilíbrio), tira assuntos dominados
// e limita materiais novos a 2 por dia. Ver orderQueue em lib/rebalance.js.
async function folderQueue(c, folderId) {
  const { results } = await c.env.DB.prepare(
    `SELECT m.*, s.discipline, s.name AS subject_name,
            EXISTS (SELECT 1 FROM time_entries te WHERE te.material_id = m.id) AS started
       FROM materials m JOIN subjects s ON s.id = m.subject_id
      WHERE m.folder_id = ? AND m.status IN ${OPEN_STATUSES}
      ORDER BY m.queue_pos`
  ).bind(folderId).all();
  const ctx = await queueContext(c.env.DB, c.get('user').id, folderId, todayParam(c), offsetParam(c));
  return orderQueue(results, ctx).map((m) => withEstimate(m, c.get('user').pace_factor));
}

async function dueReviewsForFolder(c, folderId, today) {
  const r = await c.env.DB.prepare(
    `SELECT COUNT(*) AS n FROM reviews r
       LEFT JOIN flashcards fc ON r.item_type = 'flashcard' AND fc.id = r.item_id
       LEFT JOIN questions q ON r.item_type = 'question' AND q.id = r.item_id
      WHERE r.user_id = ? AND r.stage < 3 AND r.due_date <= ?
        AND COALESCE(fc.subject_id, q.subject_id) IN (SELECT subject_id FROM folder_subjects WHERE folder_id = ?)`
  ).bind(c.get('user').id, today, folderId).first();
  return r.n;
}

const todayParam = (c) => isoDate(c.req.query('today') || c.req.header('X-Local-Date'), 'today') || nowIso().slice(0, 10);
// fuso do navegador (Date#getTimezoneOffset), para contar dias locais; padrão: horário de Brasília
function offsetParam(c) {
  const v = Number(c.req.query('offset') ?? c.req.header('X-Tz-Offset'));
  return Number.isInteger(v) && Math.abs(v) <= 840 ? v : 180;
}

// ---------- rotas ----------

// Sugestão de pasta: revisões vencidas → prova mais próxima → maior déficit de horas na semana.
sessions.get('/suggest', async (c) => {
  const uid = c.get('user').id;
  const today = todayParam(c);
  const since = c.req.query('since') && !Number.isNaN(Date.parse(c.req.query('since'))) ? c.req.query('since') : null;
  const { results: folders } = await c.env.DB.prepare(
    'SELECT id, name, exam_date FROM folders WHERE user_id = ? AND archived = 0'
  ).bind(uid).all();
  if (!folders.length) return c.json({ folders: [] });

  const ranked = [];
  for (const f of folders) {
    // meta da semana: plano do reequilíbrio, ou a rotina dividida entre as pastas
    const target = (await weekTargetMinutes(c.env.DB, uid, f.id, weekStart(today))) * 60;
    const due = await dueReviewsForFolder(c, f.id, today);
    const done = since
      ? (await c.env.DB.prepare(
          `SELECT COALESCE(SUM(te.seconds), 0) AS n FROM time_entries te JOIN sessions s ON s.id = te.session_id
            WHERE s.folder_id = ? AND te.step != 'pausa' AND te.started_at >= ?`
        ).bind(f.id, since).first()).n
      : 0;
    const days = f.exam_date ? Math.round((Date.parse(f.exam_date) - Date.parse(today)) / 86400000) : null;
    ranked.push({ id: f.id, name: f.name, due_reviews: due, days_to_exam: days != null && days >= 0 ? days : null, week_seconds: done, deficit_seconds: Math.max(0, target - done) });
  }
  ranked.sort((a, b) =>
    b.due_reviews - a.due_reviews ||
    (a.days_to_exam ?? Infinity) - (b.days_to_exam ?? Infinity) ||
    b.deficit_seconds - a.deficit_seconds
  );
  const top = ranked[0];
  const second = ranked[1];
  let reason;
  if (top.due_reviews > 0 && (!second || top.due_reviews > second.due_reviews)) {
    reason = `${top.due_reviews} ${top.due_reviews === 1 ? 'revisão vencida' : 'revisões vencidas'}`;
  } else if (top.days_to_exam != null && (!second || second.days_to_exam == null || top.days_to_exam < second.days_to_exam)) {
    reason = `prova mais próxima (${top.days_to_exam} ${top.days_to_exam === 1 ? 'dia' : 'dias'})`;
  } else if (top.deficit_seconds > 0) {
    reason = `maior déficit de horas na semana (faltam ${Math.round(top.deficit_seconds / 360) / 10} h)`;
  } else {
    reason = ranked.length === 1 ? 'sua única pasta ativa' : 'próxima da lista';
  }
  return c.json({ folders: ranked, suggested_id: top.id, reason });
});

// Prévia do plano sem criar a sessão.
sessions.get('/preview', async (c) => {
  const f = await ownFolder(c, c.req.query('folder_id'));
  const minutes = num(c.req.query('minutes'), 'minutes', { required: true, min: 5, max: 720, int: true });
  const plan = buildPlan({
    availableMin: minutes,
    blockMin: c.get('user').default_session_min,
    queue: await folderQueue(c, f.id),
    dueReviews: await dueReviewsForFolder(c, f.id, todayParam(c)),
  });
  return c.json(plan.map((p) => ({ ...p, label: STEP_LABEL[p.step] })));
});

sessions.get('/active', async (c) => {
  const s = await activeSession(c);
  return c.json(s ? await state(c, s) : null);
});

sessions.post('/', async (c) => {
  const b = await body(c);
  const f = await ownFolder(c, b.folder_id);
  if (f.archived) throw bad('pasta arquivada');
  const minutes = num(b.available_minutes, 'available_minutes', { required: true, min: 5, max: 720, int: true });
  const active = await activeSession(c);
  if (active) return c.json({ error: 'já existe uma sessão em andamento', active_id: active.id }, 409);

  const plan = buildPlan({
    availableMin: minutes,
    blockMin: c.get('user').default_session_min,
    queue: await folderQueue(c, f.id),
    dueReviews: await dueReviewsForFolder(c, f.id, todayParam(c)),
  });
  const id = crypto.randomUUID();
  const started = nowIso();
  await c.env.DB.prepare(
    `INSERT INTO sessions (id, user_id, folder_id, available_seconds, started_at, plan, current_step)
     VALUES (?, ?, ?, ?, ?, ?, 0)`
  ).bind(id, c.get('user').id, f.id, minutes * 60, started, JSON.stringify(plan)).run();
  const s = await ownSession(c, id);
  await startEntry(c, s, 0);
  return c.json(await state(c, s), 201);
});

sessions.get('/:id', async (c) => c.json(await state(c, await ownSession(c, c.req.param('id')))));

// Avança para a próxima etapa.
// { ended_early, material_done, resume_page, choice: consolidar|adiantar|proximo_fila|questoes_rapidas }
sessions.post('/:id/next', async (c) => {
  const s = await ownSession(c, c.req.param('id'));
  requireOpen(s);
  const b = await body(c);
  const endedEarly = !!b.ended_early;
  const choice = oneOf(b.choice, 'choice', ['consolidar', 'adiantar', 'proximo_fila', 'questoes_rapidas']);
  const resumePage = num(b.resume_page, 'resume_page', { min: 1, int: true });
  const cur = s.plan[s.current_step];

  if (s.paused) {
    await closeOpen(c, s);
    s.paused = false;
  } else {
    await closeOpen(c, s, endedEarly);
  }

  if (cur.material_id && STUDY_STEPS.includes(cur.step)) {
    if (b.material_done) await completeMaterial(c, cur.material_id);
    else if (resumePage) await stopHere(c, s, cur.material_id, resumePage);
  }

  // Saldo de tempo ao terminar antes.
  if (endedEarly && choice && choice !== 'adiantar') {
    const spent = await stepElapsedSeconds(c, s, s.current_step);
    const saldo = Math.floor((cur.minutes * 60 - spent) / 60);
    if (saldo >= 1) {
      let extra = null;
      if (choice === 'consolidar') {
        extra = { step: 'consolidar', minutes: saldo, block: cur.block, subject_id: cur.subject_id || null, subject: cur.subject || null, document_id: cur.document_id || null };
      } else if (choice === 'questoes_rapidas') {
        extra = { step: 'questoes', minutes: Math.min(saldo, 10), block: cur.block, quick: true, subject_id: cur.subject_id || null, subject: cur.subject || null };
      } else if (choice === 'proximo_fila') {
        if (saldo < 20) throw bad('puxar o próximo da fila exige saldo de pelo menos 20 min');
        const planned = new Set(s.plan.slice(s.current_step + 1).map((p) => p.material_id).filter(Boolean));
        const next = (await folderQueue(c, s.folder_id)).find(
          (m) => (m.kind === 'pdf' || m.kind === 'video') && m.id !== cur.material_id && !planned.has(m.id)
        );
        if (!next) throw bad('não há outro material de teoria na fila');
        extra = {
          step: 'teoria', minutes: saldo, block: cur.block, material_id: next.id, subject_id: next.subject_id,
          title: next.title, subject: `${next.discipline} — ${next.subject_name}`, kind: next.kind,
          document_id: next.document_id || null, page_start: next.resume_page || next.page_start || null,
          page_end: next.page_end || null, url: next.url || null, finishes_material: false,
        };
      }
      if (extra) s.plan.splice(s.current_step + 1, 0, extra);
    }
  }

  s.current_step += 1;
  if (s.current_step >= s.plan.length) {
    s.current_step = s.plan.length - 1;
    await savePlan(c, s);
    await finishSession(c, s);
  } else {
    await savePlan(c, s);
    await startEntry(c, s, s.current_step);
  }
  return c.json(await state(c, await ownSession(c, s.id)));
});

// "+10 min" quando o tempo da etapa acaba.
sessions.post('/:id/extend', async (c) => {
  const s = await ownSession(c, c.req.param('id'));
  requireOpen(s);
  const b = await body(c);
  const minutes = num(b.minutes ?? 10, 'minutes', { min: 1, max: 120, int: true });
  s.plan[s.current_step].minutes += minutes;
  await savePlan(c, s);
  return c.json(await state(c, s));
});

sessions.post('/:id/pause', async (c) => {
  const s = await ownSession(c, c.req.param('id'));
  requireOpen(s);
  if (!s.paused) {
    await closeOpen(c, s);
    await startEntry(c, s, s.current_step, 'pausa');
    s.paused = true;
    await savePlan(c, s);
  }
  return c.json(await state(c, s));
});

sessions.post('/:id/resume', async (c) => {
  const s = await ownSession(c, c.req.param('id'));
  requireOpen(s);
  if (s.paused) {
    await closeOpen(c, s);
    await startEntry(c, s, s.current_step);
    s.paused = false;
    await savePlan(c, s);
  }
  return c.json(await state(c, s));
});

// Encerra a sessão. { resume_page } salva onde parou no material em curso.
sessions.post('/:id/finish', async (c) => {
  const s = await ownSession(c, c.req.param('id'));
  requireOpen(s);
  const b = await body(c).catch(() => ({}));
  const resumePage = num(b.resume_page, 'resume_page', { min: 1, int: true });
  const cur = s.plan[s.current_step];
  if (resumePage && cur?.material_id && STUDY_STEPS.includes(cur.step)) await stopHere(c, s, cur.material_id, resumePage);
  await finishSession(c, s);
  return c.json(await state(c, await ownSession(c, s.id)));
});

// Destaques e anotações recentes dos assuntos da pasta (etapa de revisão / consolidar).
sessions.get('/:id/annotations', async (c) => {
  const s = await ownSession(c, c.req.param('id'));
  const onlySession = c.req.query('scope') === 'session';
  const { results } = await c.env.DB.prepare(
    `SELECT a.id, a.document_id, a.kind, a.color, a.page, a.quote, a.body, a.created_at, a.subject_id, d.title AS document_title,
            (SELECT COUNT(*) FROM flashcards f WHERE f.annotation_id = a.id) AS flashcard_count
       FROM annotations a JOIN documents d ON d.id = a.document_id
      WHERE a.user_id = ?
        AND (a.subject_id IN (SELECT subject_id FROM folder_subjects WHERE folder_id = ?)
             OR a.document_id IN (SELECT document_id FROM materials WHERE folder_id = ? AND document_id IS NOT NULL))
        AND (? = 0 OR a.created_at >= ?)
      ORDER BY a.created_at DESC LIMIT 15`
  ).bind(c.get('user').id, s.folder_id, s.folder_id, onlySession ? 1 : 0, s.started_at.replace('T', ' ').slice(0, 19)).all();
  return c.json(results);
});

// Resumo do fim da sessão.
sessions.get('/:id/summary', async (c) => {
  const s = await ownSession(c, c.req.param('id'));
  const list = await entries(c, s.id);
  const end = s.ended_at || nowIso();
  const total = secondsBetween(s.started_at, end);
  const focus = list.filter((e) => e.step !== 'pausa').reduce((a, e) => a + (e.seconds ?? secondsBetween(e.started_at, end)), 0);
  const { results: completed } = await c.env.DB.prepare(
    `SELECT DISTINCT m.id, m.title FROM materials m JOIN time_entries te ON te.material_id = m.id
      WHERE te.session_id = ? AND m.status = 'concluido' AND m.completed_at >= ?`
  ).bind(s.id, s.started_at).all();
  const { results: stopped } = await c.env.DB.prepare(
    `SELECT DISTINCT m.id, m.title, m.resume_page, m.document_id FROM materials m JOIN time_entries te ON te.material_id = m.id
      WHERE te.session_id = ? AND m.status = 'em_andamento' AND m.resume_page IS NOT NULL`
  ).bind(s.id).all();
  return c.json({
    id: s.id,
    folder_id: s.folder_id,
    folder_name: s.folder_name,
    started_at: s.started_at,
    ended_at: s.ended_at,
    available_seconds: s.available_seconds,
    total_seconds: total,
    focus_seconds: focus,
    focus_ratio: total ? Math.round((focus / total) * 100) / 100 : 0,
    timeline: list.map((e) => ({
      step: e.step,
      label: STEP_LABEL[e.step],
      manual_pause: e.step === 'pausa' && s.plan[e.step_index]?.step !== 'pausa',
      started_at: e.started_at,
      seconds: e.seconds ?? secondsBetween(e.started_at, end),
      ended_early: !!e.ended_early,
      material_title: e.material_title,
      subject: e.discipline ? `${e.discipline} — ${e.subject_name}` : null,
    })),
    completed_materials: completed,
    stopped_materials: stopped,
    pace_factor: c.get('user').pace_factor,
    flashcards_created: (await c.env.DB.prepare(
      'SELECT COUNT(*) AS n FROM flashcards WHERE user_id = ? AND created_at >= ? AND created_at <= ?'
    ).bind(c.get('user').id, sqlTime(s.started_at), sqlTime(end)).first()).n,
    reviews_done: (await c.env.DB.prepare(
      `SELECT COUNT(*) AS n FROM time_entries WHERE session_id = ? AND step = 'revisao'`
    ).bind(s.id).first()).n,
    // revisões criadas ou reiniciadas nesta sessão (flashcards novos e questões erradas), por data
    scheduled: (await c.env.DB.prepare(
      `SELECT r.due_date, SUM(CASE WHEN r.item_type = 'flashcard' THEN 1 ELSE 0 END) AS flashcards,
              SUM(CASE WHEN r.item_type = 'question' THEN 1 ELSE 0 END) AS questions
         FROM reviews r
        WHERE r.user_id = ? AND r.stage < 3 AND (
              (r.item_type = 'flashcard' AND r.item_id IN (SELECT id FROM flashcards WHERE user_id = ? AND created_at >= ? AND created_at <= ?))
           OR (r.item_type = 'question' AND r.item_id IN (SELECT question_id FROM answers WHERE session_id = ? AND correct = 0)))
        GROUP BY r.due_date ORDER BY r.due_date LIMIT 10`
    ).bind(c.get('user').id, c.get('user').id, sqlTime(s.started_at), sqlTime(end), s.id).all()).results,
    accuracy: (await c.env.DB.prepare(
      `SELECT q.subject_id, s.discipline, s.name AS subject_name, COUNT(*) AS answered, SUM(an.correct) AS correct,
              SUM(CASE WHEN an.correct = 0 THEN 1 ELSE 0 END) AS wrong
         FROM answers an JOIN questions q ON q.id = an.question_id JOIN subjects s ON s.id = q.subject_id
        WHERE an.session_id = ? GROUP BY q.subject_id ORDER BY s.discipline, s.name`
    ).bind(s.id).all()).results,
  });
});

export default sessions;
