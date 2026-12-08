import { Hono } from 'hono';
import { ApiError, bad, body, isoDate, notFound, num, oneOf, str } from '../lib/http.js';
import { questionsFromText } from '../lib/ai.js';
import { answer as nextReview, newReview } from '../lib/spaced.js';
import { subjectLabel } from './study.js';

// Questões: banco (manual ou gerado pela IA a partir do PDF), resposta com motivo do erro e caderno de erros.

const questions = new Hono();
export const errors = new Hono();

export const ERROR_REASONS = ['nao_sabia', 'confundi', 'atencao'];

const today = (c, b = {}) =>
  isoDate(b.today || c.req.query('today'), 'today') || new Date().toISOString().slice(0, 10);

const STATS = `
  (SELECT COUNT(*) FROM answers an WHERE an.question_id = q.id) AS attempts,
  (SELECT COUNT(*) FROM answers an WHERE an.question_id = q.id AND an.correct = 0) AS wrong,
  (SELECT an.correct FROM answers an WHERE an.question_id = q.id ORDER BY an.answered_at DESC, an.rowid DESC LIMIT 1) AS last_correct,
  (SELECT MAX(an.answered_at) FROM answers an WHERE an.question_id = q.id) AS last_answered_at`;

const BASE = `
  SELECT q.*, s.discipline, s.name AS subject_name, d.title AS document_title, ${STATS}
    FROM questions q
    JOIN subjects s ON s.id = q.subject_id
    LEFT JOIN documents d ON d.id = q.document_id`;

function parse(q, { hideAnswer = false } = {}) {
  if (!q) return q;
  const out = { ...q, options: JSON.parse(q.options), negative_command: !!q.negative_command };
  if (hideAnswer) {
    delete out.answer;
    delete out.explanation;
  }
  return out;
}

async function ownQuestion(c, id) {
  const q = await c.env.DB.prepare(`${BASE} WHERE q.id = ? AND q.user_id = ?`).bind(id, c.get('user').id).first();
  if (!q) throw notFound('questão não encontrada');
  return parse(q);
}

async function ownDocument(c, id) {
  if (!id) return null;
  const d = await c.env.DB.prepare('SELECT id FROM documents WHERE id = ? AND user_id = ?').bind(id, c.get('user').id).first();
  if (!d) throw bad('PDF não encontrado');
  return d.id;
}

// Filtro por pasta: assuntos ligados à pasta.
function folderClause(folderId, uid, args) {
  if (!folderId) return '';
  args.push(folderId, uid);
  return ' AND q.subject_id IN (SELECT fs.subject_id FROM folder_subjects fs JOIN folders f ON f.id = fs.folder_id WHERE fs.folder_id = ? AND f.user_id = ?)';
}

function validate(b, prefix = '') {
  const statement = str(b.statement, `${prefix}enunciado`, { required: true, max: 6000 });
  if (!Array.isArray(b.options)) throw bad(`${prefix}alternativas devem ser uma lista`);
  const options = b.options.map((o, i) => str(o, `${prefix}alternativa ${String.fromCharCode(65 + i)}`, { max: 2000 }));
  const empty = options.findIndex((o) => !o);
  if (empty >= 0) throw bad(`${prefix}a alternativa ${String.fromCharCode(65 + empty)} está vazia`);
  if (options.length < 2 || options.length > 6) throw bad(`${prefix}informe de 2 a 6 alternativas`);
  const answer = num(b.answer, `${prefix}alternativa correta`, { required: true, min: 0, max: options.length - 1, int: true });
  return {
    statement,
    options,
    answer,
    explanation: str(b.explanation, `${prefix}explicação`, { max: 6000 }),
    board: str(b.board, `${prefix}banca`, { max: 100 }),
    negative_command: b.negative_command ? 1 : 0,
    page: num(b.page, `${prefix}página`, { min: 1, int: true }),
  };
}

// ---------- banco ----------

// Lista: ?subject_id= &folder_id= &document_id= &status=nunca|errei|acertei
questions.get('/', async (c) => {
  const uid = c.get('user').id;
  const args = [uid];
  let where = 'q.user_id = ?';
  for (const [k, col] of [['subject_id', 'q.subject_id'], ['document_id', 'q.document_id']]) {
    const v = c.req.query(k);
    if (v) { where += ` AND ${col} = ?`; args.push(v); }
  }
  where += folderClause(c.req.query('folder_id'), uid, args);
  const { results } = await c.env.DB.prepare(
    `${BASE} WHERE ${where} ORDER BY q.created_at DESC, q.rowid DESC LIMIT 500`
  ).bind(...args).all();
  return c.json(results.map((q) => parse(q)));
});

// Média de tempo por questão do usuário (para o cronômetro da questão).
async function avgSeconds(c) {
  const r = await c.env.DB.prepare(
    `SELECT AVG(an.seconds) AS avg FROM answers an JOIN questions q ON q.id = an.question_id
      WHERE q.user_id = ? AND an.seconds BETWEEN 5 AND 1800`
  ).bind(c.get('user').id).first();
  return r?.avg ? Math.round(r.avg) : null;
}

// Próximas questões para resolver: nunca respondidas, depois as que errou, depois as mais antigas.
// ?subject_id= (assunto do bloco) com recuo para a pasta; ?session_id= exclui as já respondidas nela.
questions.get('/next', async (c) => {
  const uid = c.get('user').id;
  const count = Math.min(Number(c.req.query('count')) || 10, 50);
  const sessionId = c.req.query('session_id');
  const exclude = sessionId ? ' AND q.id NOT IN (SELECT question_id FROM answers WHERE session_id = ?)' : '';
  const order = `ORDER BY CASE WHEN attempts = 0 THEN 0 WHEN last_correct = 0 THEN 1 ELSE 2 END,
                          last_answered_at, random() LIMIT ${count}`;

  async function pick(scope) {
    const args = [uid];
    let where = 'q.user_id = ?';
    if (scope === 'subject') { where += ' AND q.subject_id = ?'; args.push(c.req.query('subject_id')); }
    if (scope === 'folder') where += folderClause(c.req.query('folder_id'), uid, args);
    if (sessionId) args.push(sessionId);
    const { results } = await c.env.DB.prepare(`${BASE} WHERE ${where}${exclude} ${order}`).bind(...args).all();
    return results;
  }

  let scope = c.req.query('subject_id') ? 'subject' : c.req.query('folder_id') ? 'folder' : 'all';
  let list = await pick(scope);
  if (!list.length && scope === 'subject' && c.req.query('folder_id')) {
    scope = 'folder';
    list = await pick(scope);
  }
  return c.json({ scope, questions: list.map((q) => parse(q, { hideAnswer: true })), avg_seconds: await avgSeconds(c) });
});

questions.get('/:id', async (c) => c.json(await ownQuestion(c, c.req.param('id'))));

// Cria uma questão ou várias ({ items: [...] }, ex.: as geradas pela IA e revisadas pelo usuário).
questions.post('/', async (c) => {
  const b = await body(c);
  const uid = c.get('user').id;
  const items = Array.isArray(b.items) ? b.items : [b];
  if (!items.length || items.length > 20) throw bad('envie de 1 a 20 questões');
  const now = new Date().toISOString();
  const rows = [];
  for (const [i, it] of items.entries()) {
    const prefix = items.length > 1 ? `questão ${i + 1}: ` : '';
    const v = validate({ board: b.board, page: b.page, ...it }, prefix);
    const subjectId = it.subject_id || b.subject_id;
    if (!subjectId) throw bad(`${prefix}escolha o assunto`);
    await subjectLabel(c, subjectId);
    const documentId = await ownDocument(c, it.document_id || b.document_id || null);
    rows.push({ id: crypto.randomUUID(), subjectId, documentId, source: (it.source || b.source) === 'ai' ? 'ai' : 'user', ...v });
  }
  await c.env.DB.batch(rows.map((r, i) =>
    c.env.DB.prepare(
      `INSERT INTO questions (id, user_id, subject_id, board, statement, options, answer, explanation, negative_command, source, document_id, page, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(r.id, uid, r.subjectId, r.board, r.statement, JSON.stringify(r.options), r.answer, r.explanation,
      r.negative_command, r.source, r.documentId, r.page, new Date(Date.parse(now) + i).toISOString())
  ));
  const created = [];
  for (const r of rows) created.push(await ownQuestion(c, r.id));
  return c.json(Array.isArray(b.items) ? created : created[0], 201);
});

questions.patch('/:id', async (c) => {
  const q = await ownQuestion(c, c.req.param('id'));
  const b = await body(c);
  const v = validate({ ...q, ...b });
  const subjectId = b.subject_id || q.subject_id;
  if (b.subject_id) await subjectLabel(c, subjectId);
  await c.env.DB.prepare(
    `UPDATE questions SET subject_id = ?, board = ?, statement = ?, options = ?, answer = ?, explanation = ?, negative_command = ?, page = ?
      WHERE id = ?`
  ).bind(subjectId, v.board, v.statement, JSON.stringify(v.options), v.answer, v.explanation, v.negative_command, v.page, q.id).run();
  return c.json(await ownQuestion(c, q.id));
});

questions.delete('/:id', async (c) => {
  const q = await ownQuestion(c, c.req.param('id'));
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM reviews WHERE item_type = 'question' AND item_id = ?").bind(q.id),
    c.env.DB.prepare('DELETE FROM answers WHERE question_id = ?').bind(q.id),
    c.env.DB.prepare('DELETE FROM questions WHERE id = ?').bind(q.id),
  ]);
  return c.json({ ok: true });
});

// ---------- IA ----------

// Rascunhos de questões a partir do texto de páginas do PDF (o navegador extrai o texto). Não salva.
questions.post('/generate', async (c) => {
  const b = await body(c);
  const text = str(b.text, 'texto do trecho', { required: true, max: 24000 });
  if (text.length < 200) throw bad('trecho curto demais para gerar questões; escolha mais páginas');
  const count = num(b.count, 'quantidade', { min: 1, max: 5, int: true }) || 3;
  const subject = await subjectLabel(c, b.subject_id || null);
  const board = str(b.board, 'banca', { max: 100 });
  const drafts = await questionsFromText(c.env, { quote: text, subject, board }, count);
  if (!drafts.length) throw new ApiError(502, 'a IA não gerou questões válidas; tente de novo');
  return c.json(drafts);
});

// ---------- resposta ----------

// { chosen, seconds, session_id, review_id, today }
// Erro → caderno + revisão em D+1 (reinicia o ciclo). Com review_id, avança ou reinicia aquela revisão.
questions.post('/:id/answer', async (c) => {
  const q = await ownQuestion(c, c.req.param('id'));
  const b = await body(c);
  const uid = c.get('user').id;
  const chosen = num(b.chosen, 'alternativa', { required: true, min: 0, max: q.options.length - 1, int: true });
  const seconds = num(b.seconds, 'segundos', { min: 0, max: 86400, int: true });
  const sessionId = b.session_id || null;
  if (sessionId) {
    const s = await c.env.DB.prepare('SELECT id FROM sessions WHERE id = ? AND user_id = ?').bind(sessionId, uid).first();
    if (!s) throw bad('sessão não encontrada');
  }
  const correct = chosen === q.answer;
  const t = today(c, b);
  const answerId = crypto.randomUUID();
  const stmts = [
    c.env.DB.prepare('INSERT INTO answers (id, session_id, question_id, chosen, correct, seconds) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(answerId, sessionId, q.id, chosen, correct ? 1 : 0, seconds),
  ];

  let review = await c.env.DB.prepare(
    "SELECT * FROM reviews WHERE user_id = ? AND item_type = 'question' AND item_id = ? ORDER BY due_date DESC LIMIT 1"
  ).bind(uid, q.id).first();
  if (b.review_id) {
    if (!review || review.id !== b.review_id) throw bad('revisão não encontrada');
    const next = nextReview(review.stage, correct, t);
    stmts.push(c.env.DB.prepare('UPDATE reviews SET stage = ?, due_date = ?, last_result = ? WHERE id = ?')
      .bind(next.stage, next.due_date, correct ? 1 : 0, review.id));
    review = { ...review, ...next };
  } else if (!correct) {
    const next = newReview(t);
    if (review) {
      stmts.push(c.env.DB.prepare('UPDATE reviews SET stage = ?, due_date = ?, last_result = 0 WHERE id = ?')
        .bind(next.stage, next.due_date, review.id));
      review = { ...review, ...next };
    } else {
      review = { id: crypto.randomUUID(), ...next };
      stmts.push(c.env.DB.prepare(
        "INSERT INTO reviews (id, user_id, item_type, item_id, stage, due_date, last_result) VALUES (?, ?, 'question', ?, ?, ?, 0)"
      ).bind(review.id, uid, q.id, next.stage, next.due_date));
    }
  }
  await c.env.DB.batch(stmts);
  return c.json({
    answer_id: answerId,
    correct,
    answer: q.answer,
    explanation: q.explanation,
    document_id: q.document_id,
    page: q.page,
    review: review ? { id: review.id, stage: review.stage, due_date: review.due_date } : null,
  });
});

// Motivo do erro: { error_reason: nao_sabia|confundi|atencao }
questions.patch('/answers/:answerId', async (c) => {
  const b = await body(c);
  const reason = oneOf(b.error_reason, 'motivo do erro', ERROR_REASONS, { required: true });
  const a = await c.env.DB.prepare(
    'SELECT an.id, an.correct FROM answers an JOIN questions q ON q.id = an.question_id WHERE an.id = ? AND q.user_id = ?'
  ).bind(c.req.param('answerId'), c.get('user').id).first();
  if (!a) throw notFound('resposta não encontrada');
  if (a.correct) throw bad('só respostas erradas têm motivo do erro');
  await c.env.DB.prepare('UPDATE answers SET error_reason = ? WHERE id = ?').bind(reason, a.id).run();
  return c.json({ id: a.id, error_reason: reason });
});

// Respostas de uma sessão (etapa Correção).
questions.get('/answers/session/:sessionId', async (c) => {
  const uid = c.get('user').id;
  const s = await c.env.DB.prepare('SELECT id FROM sessions WHERE id = ? AND user_id = ?').bind(c.req.param('sessionId'), uid).first();
  if (!s) throw notFound('sessão não encontrada');
  const { results } = await c.env.DB.prepare(
    `SELECT an.id AS answer_id, an.chosen, an.correct, an.seconds, an.error_reason, an.answered_at,
            q.id, q.statement, q.options, q.answer, q.explanation, q.negative_command, q.document_id, q.page, q.subject_id,
            s.discipline, s.name AS subject_name, d.title AS document_title
       FROM answers an JOIN questions q ON q.id = an.question_id
       JOIN subjects s ON s.id = q.subject_id
       LEFT JOIN documents d ON d.id = q.document_id
      WHERE an.session_id = ? ORDER BY an.answered_at, an.rowid`
  ).bind(s.id).all();
  return c.json(results.map((r) => parse(r)));
});

// ---------- caderno de erros ----------

// Questões com pelo menos um erro, com o último erro (motivo), contagens e revisão. ?folder_id= &subject_id=
errors.get('/', async (c) => {
  const uid = c.get('user').id;
  const args = [uid];
  let where = 'q.user_id = ?';
  if (c.req.query('subject_id')) { where += ' AND q.subject_id = ?'; args.push(c.req.query('subject_id')); }
  where += folderClause(c.req.query('folder_id'), uid, args);
  const { results } = await c.env.DB.prepare(
    `SELECT q.id, q.statement, q.options, q.answer, q.explanation, q.negative_command, q.board, q.subject_id,
            q.document_id, q.page, s.discipline, s.name AS subject_name, d.title AS document_title,
            w.id AS answer_id, w.chosen, w.error_reason, w.answered_at AS wrong_at, ${STATS},
            r.id AS review_id, r.stage, r.due_date
       FROM questions q
       JOIN answers w ON w.id = (SELECT id FROM answers WHERE question_id = q.id AND correct = 0 ORDER BY answered_at DESC, rowid DESC LIMIT 1)
       JOIN subjects s ON s.id = q.subject_id
       LEFT JOIN documents d ON d.id = q.document_id
       LEFT JOIN reviews r ON r.item_type = 'question' AND r.item_id = q.id
      WHERE ${where}
      ORDER BY w.answered_at DESC LIMIT 500`
  ).bind(...args).all();
  return c.json(results.map((r) => parse(r)));
});

export default questions;
