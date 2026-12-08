import { Hono } from 'hono';
import { bad, body, notFound, num, oneOf, str } from '../lib/http.js';
import { insightFromText } from '../lib/ai.js';
import { subjectLabel } from './study.js';

// PDFs do usuário no R2 + anotações (destaques e notas) por página.

const documents = new Hono();
export const annotations = new Hono();

const MAX_BYTES = 100 * 1024 * 1024; // limite de corpo de requisição do Workers (plano Free)
export const ANNOTATION_KINDS = ['highlight', 'note', 'insight'];
export const COLORS = ['importante', 'duvida', 'cai_em_prova'];

export async function ownDocument(c, id) {
  const d = await c.env.DB.prepare('SELECT * FROM documents WHERE id = ? AND user_id = ?')
    .bind(id, c.get('user').id)
    .first();
  if (!d) throw notFound('documento não encontrado');
  return d;
}

// Só deixa passar o fluxo se começar com "%PDF-".
function pdfSignatureCheck() {
  let seen = new Uint8Array(0);
  let ok = false;
  return new TransformStream({
    transform(chunk, ctrl) {
      if (!ok) {
        const merged = new Uint8Array(seen.length + chunk.length);
        merged.set(seen);
        merged.set(chunk, seen.length);
        seen = merged.slice(0, 5);
        if (seen.length >= 5) {
          if (new TextDecoder().decode(seen) !== '%PDF-') {
            ctrl.error(new Error('not a pdf'));
            return;
          }
          ok = true;
        }
      }
      ctrl.enqueue(chunk);
    },
    flush(ctrl) {
      if (!ok) ctrl.error(new Error('not a pdf'));
    },
  });
}

documents.get('/', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT d.id, d.title, d.pages, d.created_at,
            (SELECT COUNT(*) FROM annotations a WHERE a.document_id = d.id) AS annotation_count,
            (SELECT COUNT(*) FROM materials m WHERE m.document_id = d.id) AS material_count
       FROM documents d WHERE d.user_id = ? ORDER BY d.created_at DESC`
  ).bind(c.get('user').id).all();
  return c.json(results);
});

// Upload: corpo = bytes do PDF; ?title=...&pages=N (páginas contadas pelo PDF.js no navegador).
documents.post('/', async (c) => {
  const title = str(c.req.query('title'), 'title', { required: true, max: 200 });
  const pages = num(c.req.query('pages'), 'pages', { min: 1, max: 100000, int: true });
  const len = Number(c.req.header('Content-Length'));
  if (!Number.isInteger(len) || len <= 0) throw bad('Content-Length obrigatório');
  if (len > MAX_BYTES) throw bad('arquivo maior que 100 MB');
  if (!c.req.raw.body) throw bad('arquivo vazio');

  const uid = c.get('user').id;
  const id = crypto.randomUUID();
  const key = `users/${uid}/documents/${id}.pdf`;

  const { readable, writable } = new FixedLengthStream(len);
  const pump = c.req.raw.body.pipeThrough(pdfSignatureCheck()).pipeTo(writable);
  try {
    await Promise.all([
      c.env.FILES.put(key, readable, { httpMetadata: { contentType: 'application/pdf' } }),
      pump,
    ]);
  } catch {
    await c.env.FILES.delete(key).catch(() => {});
    throw bad('o arquivo enviado não é um PDF válido');
  }

  await c.env.DB.prepare('INSERT INTO documents (id, user_id, title, r2_key, pages) VALUES (?, ?, ?, ?, ?)')
    .bind(id, uid, title, key, pages)
    .run();
  return c.json(await ownDocument(c, id), 201);
});

documents.get('/:id', async (c) => {
  const d = await ownDocument(c, c.req.param('id'));
  const { results: materials } = await c.env.DB.prepare(
    `SELECT m.id, m.title, m.folder_id, m.subject_id, m.page_start, m.page_end, m.resume_page, f.name AS folder_name
       FROM materials m JOIN folders f ON f.id = m.folder_id
      WHERE m.document_id = ? ORDER BY f.name, m.queue_pos`
  ).bind(d.id).all();
  return c.json({ ...d, materials });
});

documents.get('/:id/file', async (c) => {
  const d = await ownDocument(c, c.req.param('id'));
  const obj = await c.env.FILES.get(d.r2_key);
  if (!obj) throw notFound('arquivo não encontrado no armazenamento');
  return new Response(obj.body, {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Length': String(obj.size),
      'Content-Disposition': 'inline',
      'Cache-Control': 'private, max-age=86400',
      ETag: obj.httpEtag,
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': 'sandbox',
    },
  });
});

documents.patch('/:id', async (c) => {
  const d = await ownDocument(c, c.req.param('id'));
  const b = await body(c);
  const title = 'title' in b ? str(b.title, 'title', { required: true, max: 200 }) : d.title;
  const pages = 'pages' in b ? num(b.pages, 'pages', { min: 1, max: 100000, int: true }) : d.pages;
  await c.env.DB.prepare('UPDATE documents SET title = ?, pages = ? WHERE id = ?').bind(title, pages, d.id).run();
  return c.json(await ownDocument(c, d.id));
});

// Apaga o PDF e tudo o que depende dele (anotações, trechos mapeados); materiais e cartões ficam sem vínculo.
documents.delete('/:id', async (c) => {
  const d = await ownDocument(c, c.req.param('id'));
  const db = c.env.DB;
  await db.batch([
    db.prepare('UPDATE materials SET document_id = NULL WHERE document_id = ?').bind(d.id),
    db.prepare('UPDATE questions SET document_id = NULL WHERE document_id = ?').bind(d.id),
    db.prepare(
      'UPDATE flashcards SET annotation_id = NULL WHERE annotation_id IN (SELECT id FROM annotations WHERE document_id = ?)'
    ).bind(d.id),
    db.prepare('DELETE FROM annotations WHERE document_id = ?').bind(d.id),
    db.prepare('DELETE FROM document_ranges WHERE document_id = ?').bind(d.id),
    db.prepare('DELETE FROM documents WHERE id = ?').bind(d.id),
  ]);
  await c.env.FILES.delete(d.r2_key);
  return c.json({ ok: true });
});

// ---------- anotações ----------

function parseRects(v) {
  if (!Array.isArray(v) || v.length === 0 || v.length > 300) throw bad('rects deve ter de 1 a 300 retângulos');
  return v.map((r, i) => {
    const out = {};
    for (const k of ['x', 'y', 'w', 'h']) {
      const n = Number(r?.[k]);
      if (!Number.isFinite(n) || n < 0 || n > 1) throw bad(`rects[${i}].${k} deve estar entre 0 e 1`);
      out[k] = Math.round(n * 1e5) / 1e5;
    }
    return out;
  });
}

async function checkSubject(c, subjectId) {
  if (!subjectId) return null;
  const s = await c.env.DB.prepare('SELECT 1 FROM subjects WHERE id = ? AND user_id = ?')
    .bind(subjectId, c.get('user').id)
    .first();
  if (!s) throw bad('assunto não encontrado');
  return subjectId;
}

const rowOut = (a) => ({ ...a, rects: JSON.parse(a.rects) });

documents.get('/:id/annotations', async (c) => {
  const d = await ownDocument(c, c.req.param('id'));
  const { results } = await c.env.DB.prepare(
    `SELECT a.*, (SELECT COUNT(*) FROM flashcards f WHERE f.annotation_id = a.id) AS flashcard_count
       FROM annotations a WHERE a.document_id = ? ORDER BY a.page, a.created_at`
  ).bind(d.id).all();
  return c.json(results.map(rowOut));
});

documents.post('/:id/annotations', async (c) => {
  const d = await ownDocument(c, c.req.param('id'));
  const b = await body(c);
  // insight da IA é criado pelo endpoint de IA (etapa 5); aqui só o que o usuário cria.
  const kind = oneOf(b.kind, 'kind', ['highlight', 'note'], { required: true });
  const page = num(b.page, 'page', { required: true, min: 1, max: d.pages || 100000, int: true });
  const rects = parseRects(b.rects);
  const color = oneOf(b.color, 'color', COLORS) ?? (kind === 'highlight' ? 'importante' : null);
  const quote = str(b.quote, 'quote', { max: 5000 });
  const noteBody = str(b.body, 'texto da anotação', { max: 10000, required: kind === 'note' });
  const subjectId = await checkSubject(c, b.subject_id);

  const id = crypto.randomUUID();
  await c.env.DB.prepare(
    `INSERT INTO annotations (id, user_id, document_id, subject_id, kind, color, page, rects, quote, body, source)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'user')`
  ).bind(id, c.get('user').id, d.id, subjectId, kind, color, page, JSON.stringify(rects), quote, noteBody).run();
  const row = await c.env.DB.prepare('SELECT *, 0 AS flashcard_count FROM annotations WHERE id = ?').bind(id).first();
  return c.json(rowOut(row), 201);
});

// Insight da IA sobre o trecho: vira marcação do tipo insight (source = ai), editável.
documents.post('/:id/insights', async (c) => {
  const d = await ownDocument(c, c.req.param('id'));
  const b = await body(c);
  const page = num(b.page, 'page', { required: true, min: 1, max: d.pages || 100000, int: true });
  const rects = parseRects(b.rects);
  const quote = str(b.quote, 'quote', { required: true, max: 5000 });
  const subjectId = await checkSubject(c, b.subject_id);
  const text = await insightFromText(c.env, { quote, subject: await subjectLabel(c, subjectId) });
  const id = crypto.randomUUID();
  await c.env.DB.prepare(
    `INSERT INTO annotations (id, user_id, document_id, subject_id, kind, color, page, rects, quote, body, source)
     VALUES (?, ?, ?, ?, 'insight', NULL, ?, ?, ?, ?, 'ai')`
  ).bind(id, c.get('user').id, d.id, subjectId, page, JSON.stringify(rects), quote, text).run();
  const row = await c.env.DB.prepare('SELECT *, 0 AS flashcard_count FROM annotations WHERE id = ?').bind(id).first();
  return c.json(rowOut(row), 201);
});

async function ownAnnotation(c, id) {
  const a = await c.env.DB.prepare(
    'SELECT a.*, (SELECT COUNT(*) FROM flashcards f WHERE f.annotation_id = a.id) AS flashcard_count FROM annotations a WHERE a.id = ? AND a.user_id = ?'
  )
    .bind(id, c.get('user').id)
    .first();
  if (!a) throw notFound('anotação não encontrada');
  return a;
}

annotations.patch('/:id', async (c) => {
  const a = await ownAnnotation(c, c.req.param('id'));
  const b = await body(c);
  const next = {
    color: 'color' in b ? oneOf(b.color, 'color', COLORS) : a.color,
    body: 'body' in b ? str(b.body, 'texto da anotação', { max: 10000 }) : a.body,
    subject_id: 'subject_id' in b ? await checkSubject(c, b.subject_id) : a.subject_id,
    kind: 'kind' in b ? oneOf(b.kind, 'kind', ['highlight', 'note'], { required: true }) : a.kind,
  };
  if (a.kind === 'insight' && next.kind !== 'insight') next.kind = 'insight';
  if (next.kind === 'note' && !next.body) throw bad('a anotação precisa de texto');
  await c.env.DB.prepare('UPDATE annotations SET color = ?, body = ?, subject_id = ?, kind = ? WHERE id = ?')
    .bind(next.color, next.body, next.subject_id, next.kind, a.id)
    .run();
  return c.json(rowOut(await ownAnnotation(c, a.id)));
});

annotations.delete('/:id', async (c) => {
  const a = await ownAnnotation(c, c.req.param('id'));
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE flashcards SET annotation_id = NULL WHERE annotation_id = ?').bind(a.id),
    c.env.DB.prepare('DELETE FROM annotations WHERE id = ?').bind(a.id),
  ]);
  return c.json({ ok: true });
});

export default documents;
