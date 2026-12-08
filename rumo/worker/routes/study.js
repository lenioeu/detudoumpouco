import { Hono } from 'hono';
import { bad, body, isoDate, notFound, str } from '../lib/http.js';
import { flashcardFromText } from '../lib/ai.js';
import { answer, newReview } from '../lib/spaced.js';

// Flashcards, revisão espaçada e IA do trecho.

export const flashcards = new Hono();
export const reviews = new Hono();
export const ai = new Hono();

const today = (c, b = {}) =>
  isoDate(b.today || c.req.query('today'), 'today') || new Date().toISOString().slice(0, 10);

export async function subjectLabel(c, subjectId) {
  if (!subjectId) return null;
  const s = await c.env.DB.prepare('SELECT discipline, name FROM subjects WHERE id = ? AND user_id = ?')
    .bind(subjectId, c.get('user').id)
    .first();
  if (!s) throw bad('assunto não encontrado');
  return `${s.discipline} — ${s.name}`;
}

// ---------- IA ----------

// Sugestão de flashcard para um trecho (não salva: o usuário edita antes).
ai.post('/flashcard', async (c) => {
  const b = await body(c);
  const quote = str(b.quote, 'quote', { required: true, max: 5000 });
  const subject = await subjectLabel(c, b.subject_id || null);
  return c.json(await flashcardFromText(c.env, { quote, subject }));
});

// ---------- flashcards ----------

const CARD_SELECT = `
  SELECT f.*, s.discipline, s.name AS subject_name,
         a.document_id, a.page, a.quote, d.title AS document_title,
         r.id AS review_id, r.stage, r.due_date
    FROM flashcards f
    LEFT JOIN subjects s ON s.id = f.subject_id
    LEFT JOIN annotations a ON a.id = f.annotation_id
    LEFT JOIN documents d ON d.id = a.document_id
    LEFT JOIN reviews r ON r.item_type = 'flashcard' AND r.item_id = f.id`;

async function ownCard(c, id) {
  const f = await c.env.DB.prepare(`${CARD_SELECT} WHERE f.id = ? AND f.user_id = ?`).bind(id, c.get('user').id).first();
  if (!f) throw notFound('flashcard não encontrado');
  return f;
}

flashcards.get('/', async (c) => {
  const where = ['f.user_id = ?'];
  const args = [c.get('user').id];
  for (const [q, col] of [['annotation_id', 'f.annotation_id'], ['subject_id', 'f.subject_id'], ['document_id', 'a.document_id']]) {
    if (c.req.query(q)) { where.push(`${col} = ?`); args.push(c.req.query(q)); }
  }
  const { results } = await c.env.DB.prepare(`${CARD_SELECT} WHERE ${where.join(' AND ')} ORDER BY f.created_at DESC LIMIT 500`)
    .bind(...args)
    .all();
  return c.json(results);
});

flashcards.post('/', async (c) => {
  const b = await body(c);
  const uid = c.get('user').id;
  const front = str(b.front, 'frente', { required: true, max: 2000 });
  const back = str(b.back, 'verso', { required: true, max: 4000 });
  const source = b.source === 'ai' ? 'ai' : 'user';
  let subjectId = b.subject_id || null;
  let annotationId = b.annotation_id || null;
  if (annotationId) {
    const a = await c.env.DB.prepare('SELECT subject_id FROM annotations WHERE id = ? AND user_id = ?').bind(annotationId, uid).first();
    if (!a) throw bad('trecho de origem não encontrado');
    subjectId ||= a.subject_id;
  }
  await subjectLabel(c, subjectId); // valida dono

  const id = crypto.randomUUID();
  const r = newReview(today(c, b));
  await c.env.DB.batch([
    c.env.DB.prepare(
      'INSERT INTO flashcards (id, user_id, subject_id, annotation_id, front, back, source) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).bind(id, uid, subjectId, annotationId, front, back, source),
    c.env.DB.prepare(
      "INSERT INTO reviews (id, user_id, item_type, item_id, stage, due_date) VALUES (?, ?, 'flashcard', ?, ?, ?)"
    ).bind(crypto.randomUUID(), uid, id, r.stage, r.due_date),
  ]);
  return c.json(await ownCard(c, id), 201);
});

flashcards.patch('/:id', async (c) => {
  const f = await ownCard(c, c.req.param('id'));
  const b = await body(c);
  const front = 'front' in b ? str(b.front, 'frente', { required: true, max: 2000 }) : f.front;
  const back = 'back' in b ? str(b.back, 'verso', { required: true, max: 4000 }) : f.back;
  const subjectId = 'subject_id' in b ? b.subject_id || null : f.subject_id;
  await subjectLabel(c, subjectId);
  await c.env.DB.prepare('UPDATE flashcards SET front = ?, back = ?, subject_id = ? WHERE id = ?')
    .bind(front, back, subjectId, f.id)
    .run();
  return c.json(await ownCard(c, f.id));
});

flashcards.delete('/:id', async (c) => {
  const f = await ownCard(c, c.req.param('id'));
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM reviews WHERE item_type = 'flashcard' AND item_id = ?").bind(f.id),
    c.env.DB.prepare('DELETE FROM flashcards WHERE id = ?').bind(f.id),
  ]);
  return c.json({ ok: true });
});

// ---------- revisões ----------

// Itens vencidos (até hoje). ?folder_id= restringe aos assuntos da pasta.
reviews.get('/due', async (c) => {
  const uid = c.get('user').id;
  const folderId = c.req.query('folder_id');
  const args = [uid, today(c)];
  const filter = (col) => (folderId
    ? `AND ${col} IN (SELECT subject_id FROM folder_subjects fs JOIN folders fo ON fo.id = fs.folder_id WHERE fs.folder_id = ? AND fo.user_id = ?)`
    : '');
  if (folderId) args.push(folderId, uid);
  const folderFilter = filter('f.subject_id');
  const limit = Math.min(Number(c.req.query('limit')) || 100, 300);
  const { results: cards } = await c.env.DB.prepare(
    `SELECT 'flashcard' AS item_type, r.id AS review_id, r.stage, r.due_date, r.last_result,
            f.id AS flashcard_id, f.front, f.back, f.source, f.subject_id,
            s.discipline, s.name AS subject_name,
            a.id AS annotation_id, a.document_id, a.page, d.title AS document_title
       FROM reviews r
       JOIN flashcards f ON r.item_type = 'flashcard' AND f.id = r.item_id
       LEFT JOIN subjects s ON s.id = f.subject_id
       LEFT JOIN annotations a ON a.id = f.annotation_id
       LEFT JOIN documents d ON d.id = a.document_id
      WHERE r.user_id = ? AND r.stage < 3 AND r.due_date <= ? ${folderFilter}
      ORDER BY r.due_date, r.stage LIMIT ${limit}`
  ).bind(...args).all();
  // Erros do caderno: a questão volta para ser respondida de novo (sem gabarito até responder).
  const { results: qs } = await c.env.DB.prepare(
    `SELECT 'question' AS item_type, r.id AS review_id, r.stage, r.due_date, r.last_result,
            q.id AS question_id, q.statement, q.options, q.negative_command, q.subject_id, q.board,
            s.discipline, s.name AS subject_name, q.document_id, q.page, d.title AS document_title
       FROM reviews r
       JOIN questions q ON r.item_type = 'question' AND q.id = r.item_id
       LEFT JOIN subjects s ON s.id = q.subject_id
       LEFT JOIN documents d ON d.id = q.document_id
      WHERE r.user_id = ? AND r.stage < 3 AND r.due_date <= ? ${filter('q.subject_id')}
      ORDER BY r.due_date, r.stage LIMIT ${limit}`
  ).bind(...args).all();
  const all = [...cards, ...qs.map((q) => ({ ...q, options: JSON.parse(q.options), negative_command: !!q.negative_command }))]
    .sort((a, b) => a.due_date.localeCompare(b.due_date) || a.stage - b.stage)
    .slice(0, limit);
  return c.json(all);
});

// Contagem para o painel: vencidas hoje e próximos 7 dias.
reviews.get('/summary', async (c) => {
  const uid = c.get('user').id;
  const t = today(c);
  const row = await c.env.DB.prepare(
    `SELECT SUM(CASE WHEN due_date <= ? THEN 1 ELSE 0 END) AS due,
            SUM(CASE WHEN due_date > ? AND due_date <= date(?, '+7 days') THEN 1 ELSE 0 END) AS week,
            COUNT(*) AS active
       FROM reviews WHERE user_id = ? AND stage < 3`
  ).bind(t, t, t, uid).first();
  return c.json({ due: row.due || 0, next_7_days: row.week || 0, active: row.active || 0 });
});

reviews.post('/:id/answer', async (c) => {
  const b = await body(c);
  const r = await c.env.DB.prepare('SELECT * FROM reviews WHERE id = ? AND user_id = ?').bind(c.req.param('id'), c.get('user').id).first();
  if (!r) throw notFound('revisão não encontrada');
  if (typeof b.correct !== 'boolean') throw bad('correct deve ser true ou false');
  const next = answer(r.stage, b.correct, today(c, b));
  await c.env.DB.prepare('UPDATE reviews SET stage = ?, due_date = ?, last_result = ? WHERE id = ?')
    .bind(next.stage, next.due_date, b.correct ? 1 : 0, r.id)
    .run();
  return c.json({ id: r.id, ...next, last_result: b.correct ? 1 : 0 });
});
