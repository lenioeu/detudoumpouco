import { Hono } from 'hono';
import {
  bad, body, notFound, num, oneOf, str, isoDate,
  FOLDER_STATUS, MATERIAL_KINDS, MATERIAL_STATUS,
} from '../lib/http.js';

const folders = new Hono();

// ---------- helpers ----------

export async function ownFolder(c, id) {
  const f = await c.env.DB.prepare('SELECT * FROM folders WHERE id = ? AND user_id = ?')
    .bind(id, c.get('user').id)
    .first();
  if (!f) throw notFound('pasta não encontrada');
  return f;
}

async function upsertSubject(c, discipline, name) {
  const uid = c.get('user').id;
  await c.env.DB.prepare(
    'INSERT INTO subjects (id, user_id, discipline, name) VALUES (?, ?, ?, ?) ON CONFLICT (user_id, discipline, name) DO NOTHING'
  ).bind(crypto.randomUUID(), uid, discipline, name).run();
  return c.env.DB.prepare('SELECT * FROM subjects WHERE user_id = ? AND discipline = ? AND name = ?')
    .bind(uid, discipline, name)
    .first();
}

function parseSubject(s, i = '') {
  return {
    discipline: str(s?.discipline, `subjects${i}.discipline`, { required: true, max: 120 }),
    name: str(s?.name, `subjects${i}.name`, { required: true, max: 200 }),
    weight: num(s?.weight ?? 1, `subjects${i}.weight`, { min: 0, max: 100 }) ?? 1,
  };
}

export const withEstimate = (m, pace) => ({
  ...m,
  est_display_seconds: Math.round(m.est_seconds * (pace || 1)),
});

async function folderSubjects(c, folderId) {
  const { results } = await c.env.DB.prepare(
    `SELECT s.id, s.discipline, s.name, fs.weight, fs.incidence
       FROM folder_subjects fs JOIN subjects s ON s.id = fs.subject_id
      WHERE fs.folder_id = ?
      ORDER BY s.discipline COLLATE NOCASE, s.name COLLATE NOCASE`
  ).bind(folderId).all();
  return results;
}

async function folderMaterials(c, folderId) {
  const { results } = await c.env.DB.prepare(
    `SELECT m.*, s.discipline, s.name AS subject_name
       FROM materials m JOIN subjects s ON s.id = m.subject_id
      WHERE m.folder_id = ?
      ORDER BY m.queue_pos`
  ).bind(folderId).all();
  const pace = c.get('user').pace_factor;
  return results.map((m) => withEstimate(m, pace));
}

function folderFields(b, current = {}) {
  const pick = (k, fn) => (k in b ? fn() : current[k] ?? null);
  return {
    name: pick('name', () => str(b.name, 'name', { required: true, max: 120 })),
    role: pick('role', () => str(b.role, 'role', { max: 120 })),
    board: pick('board', () => str(b.board, 'board', { max: 120 })),
    exam_date: pick('exam_date', () => isoDate(b.exam_date, 'exam_date')),
    status: pick('status', () => oneOf(b.status, 'status', FOLDER_STATUS)) ?? 'previsto',
  };
}

// ---------- pastas ----------

folders.get('/', async (c) => {
  const archived = c.req.query('archived') === '1' ? 1 : 0;
  const { results } = await c.env.DB.prepare(
    `SELECT f.*,
            (SELECT COUNT(*) FROM folder_subjects fs WHERE fs.folder_id = f.id) AS subject_count,
            (SELECT COUNT(DISTINCT s.discipline) FROM folder_subjects fs JOIN subjects s ON s.id = fs.subject_id
              WHERE fs.folder_id = f.id) AS discipline_count,
            (SELECT COUNT(*) FROM materials m WHERE m.folder_id = f.id AND m.status != 'concluido') AS pending_materials,
            (SELECT COALESCE(SUM(m.est_seconds), 0) FROM materials m
              WHERE m.folder_id = f.id AND m.status != 'concluido') AS pending_est_seconds
       FROM folders f
      WHERE f.user_id = ? AND f.archived = ?
      ORDER BY f.exam_date IS NULL, f.exam_date, f.created_at`
  ).bind(c.get('user').id, archived).all();
  const pace = c.get('user').pace_factor;
  return c.json(results.map((f) => ({ ...f, pending_est_display_seconds: Math.round(f.pending_est_seconds * pace) })));
});

folders.post('/', async (c) => {
  const b = await body(c);
  const f = folderFields(b);
  if (!f.name) throw bad('name é obrigatório');
  const subjects = Array.isArray(b.subjects) ? b.subjects.map((s, i) => parseSubject(s, `[${i}]`)) : [];
  const id = crypto.randomUUID();
  await c.env.DB.prepare(
    'INSERT INTO folders (id, user_id, name, role, board, exam_date, status) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).bind(id, c.get('user').id, f.name, f.role, f.board, f.exam_date, f.status).run();

  const link = c.env.DB.prepare(
    'INSERT INTO folder_subjects (folder_id, subject_id, weight) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET weight = excluded.weight'
  );
  const links = [];
  for (const s of subjects) {
    const subj = await upsertSubject(c, s.discipline, s.name);
    links.push(link.bind(id, subj.id, s.weight));
  }
  if (links.length) await c.env.DB.batch(links);
  return c.json(await ownFolder(c, id), 201);
});

folders.get('/:id', async (c) => {
  const f = await ownFolder(c, c.req.param('id'));
  const [subjects, materials] = await Promise.all([folderSubjects(c, f.id), folderMaterials(c, f.id)]);
  return c.json({ ...f, pace_factor: c.get('user').pace_factor, subjects, materials });
});

folders.patch('/:id', async (c) => {
  const current = await ownFolder(c, c.req.param('id'));
  const b = await body(c);
  const f = folderFields(b, current);
  const archived = 'archived' in b ? (b.archived ? 1 : 0) : current.archived;
  await c.env.DB.prepare(
    'UPDATE folders SET name = ?, role = ?, board = ?, exam_date = ?, status = ?, archived = ? WHERE id = ?'
  ).bind(f.name, f.role, f.board, f.exam_date, f.status, archived, current.id).run();
  return c.json(await ownFolder(c, current.id));
});

// Pastas não são apagadas (guardam histórico de sessões): arquivar.
folders.delete('/:id', async (c) => {
  const f = await ownFolder(c, c.req.param('id'));
  await c.env.DB.prepare('UPDATE folders SET archived = 1 WHERE id = ?').bind(f.id).run();
  return c.json({ ok: true });
});

// ---------- assuntos da pasta ----------

folders.get('/:id/subjects', async (c) => {
  const f = await ownFolder(c, c.req.param('id'));
  return c.json(await folderSubjects(c, f.id));
});

folders.post('/:id/subjects', async (c) => {
  const f = await ownFolder(c, c.req.param('id'));
  const s = parseSubject(await body(c));
  const subj = await upsertSubject(c, s.discipline, s.name);
  await c.env.DB.prepare(
    'INSERT INTO folder_subjects (folder_id, subject_id, weight) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET weight = excluded.weight'
  ).bind(f.id, subj.id, s.weight).run();
  return c.json({ ...subj, weight: s.weight, incidence: 1 }, 201);
});

folders.patch('/:id/subjects/:sid', async (c) => {
  const f = await ownFolder(c, c.req.param('id'));
  const b = await body(c);
  const weight = num(b.weight, 'weight', { required: true, min: 0, max: 100 });
  const r = await c.env.DB.prepare('UPDATE folder_subjects SET weight = ? WHERE folder_id = ? AND subject_id = ?')
    .bind(weight, f.id, c.req.param('sid'))
    .run();
  if (!r.meta.changes) throw notFound('assunto não encontrado');
  return c.json({ ok: true, weight });
});

// Desvincula o assunto da pasta. O assunto (e seu progresso) continua no usuário.
folders.delete('/:id/subjects/:sid', async (c) => {
  const f = await ownFolder(c, c.req.param('id'));
  const sid = c.req.param('sid');
  const used = await c.env.DB.prepare('SELECT COUNT(*) AS n FROM materials WHERE folder_id = ? AND subject_id = ?')
    .bind(f.id, sid)
    .first();
  if (used.n > 0) {
    return c.json({ error: `há ${used.n} material(is) deste assunto na fila; remova-os antes` }, 409);
  }
  const r = await c.env.DB.prepare('DELETE FROM folder_subjects WHERE folder_id = ? AND subject_id = ?').bind(f.id, sid).run();
  if (!r.meta.changes) throw notFound('assunto não encontrado');
  return c.json({ ok: true });
});

// ---------- fila de materiais ----------

folders.get('/:id/materials', async (c) => {
  const f = await ownFolder(c, c.req.param('id'));
  return c.json(await folderMaterials(c, f.id));
});

export async function parseMaterial(c, folderId, b, current = {}) {
  const has = (k) => k in b;
  const m = {
    subject_id: has('subject_id') ? str(b.subject_id, 'subject_id', { required: true }) : current.subject_id,
    kind: has('kind') ? oneOf(b.kind, 'kind', MATERIAL_KINDS, { required: true }) : current.kind,
    title: has('title') ? str(b.title, 'title', { required: true, max: 200 }) : current.title,
    document_id: has('document_id') ? str(b.document_id, 'document_id') : current.document_id ?? null,
    page_start: has('page_start') ? num(b.page_start, 'page_start', { min: 1, int: true }) : current.page_start ?? null,
    page_end: has('page_end') ? num(b.page_end, 'page_end', { min: 1, int: true }) : current.page_end ?? null,
    url: has('url') ? str(b.url, 'url', { max: 1000 }) : current.url ?? null,
    est_seconds: has('est_minutes')
      ? Math.round(num(b.est_minutes, 'est_minutes', { required: true, min: 1, max: 1440 }) * 60)
      : current.est_seconds,
    status: has('status') ? oneOf(b.status, 'status', MATERIAL_STATUS, { required: true }) : current.status ?? 'pendente',
    resume_page: has('resume_page') ? num(b.resume_page, 'resume_page', { min: 1, int: true }) : current.resume_page ?? null,
  };
  if (!m.subject_id) throw bad('subject_id é obrigatório');
  if (!m.kind) throw bad('kind é obrigatório');
  if (!m.title) throw bad('title é obrigatório');
  if (!m.est_seconds) throw bad('est_minutes é obrigatório');
  if (m.page_start && m.page_end && m.page_end < m.page_start) throw bad('page_end deve ser ≥ page_start');
  if (m.url && !/^https?:\/\//i.test(m.url)) throw bad('url deve começar com http:// ou https://');

  const linked = await c.env.DB.prepare('SELECT 1 FROM folder_subjects WHERE folder_id = ? AND subject_id = ?')
    .bind(folderId, m.subject_id)
    .first();
  if (!linked) throw bad('o assunto não pertence a esta pasta');
  if (m.document_id) {
    const doc = await c.env.DB.prepare('SELECT 1 FROM documents WHERE id = ? AND user_id = ?')
      .bind(m.document_id, c.get('user').id)
      .first();
    if (!doc) throw bad('documento não encontrado');
  }
  return m;
}

folders.post('/:id/materials', async (c) => {
  const f = await ownFolder(c, c.req.param('id'));
  const m = await parseMaterial(c, f.id, await body(c));
  const { pos } = await c.env.DB.prepare('SELECT COALESCE(MAX(queue_pos), 0) + 1 AS pos FROM materials WHERE folder_id = ?')
    .bind(f.id)
    .first();
  const id = crypto.randomUUID();
  await c.env.DB.prepare(
    `INSERT INTO materials (id, folder_id, subject_id, kind, title, document_id, page_start, page_end, url,
                            est_seconds, queue_pos, status, resume_page)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(id, f.id, m.subject_id, m.kind, m.title, m.document_id, m.page_start, m.page_end, m.url,
    m.est_seconds, pos, m.status, m.resume_page).run();
  const row = (await folderMaterials(c, f.id)).find((x) => x.id === id);
  return c.json(row, 201);
});

// Reordena a fila inteira: { order: [materialId, ...] } com todos os materiais da pasta.
folders.put('/:id/queue', async (c) => {
  const f = await ownFolder(c, c.req.param('id'));
  const b = await body(c);
  if (!Array.isArray(b.order)) throw bad('order deve ser uma lista');
  const { results } = await c.env.DB.prepare('SELECT id FROM materials WHERE folder_id = ?').bind(f.id).all();
  const ids = new Set(results.map((r) => r.id));
  const order = b.order;
  if (order.length !== ids.size || new Set(order).size !== order.length || !order.every((id) => ids.has(id))) {
    throw bad('order deve conter exatamente os materiais da pasta, sem repetir');
  }
  const stmt = c.env.DB.prepare('UPDATE materials SET queue_pos = ? WHERE id = ? AND folder_id = ?');
  if (order.length) await c.env.DB.batch(order.map((id, i) => stmt.bind(i + 1, id, f.id)));
  return c.json(await folderMaterials(c, f.id));
});

export default folders;
