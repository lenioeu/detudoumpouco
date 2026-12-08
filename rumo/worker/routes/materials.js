import { Hono } from 'hono';
import { body, notFound } from '../lib/http.js';
import { parseMaterial, withEstimate } from './folders.js';

const materials = new Hono();

async function ownMaterial(c, id) {
  const m = await c.env.DB.prepare(
    `SELECT m.* FROM materials m JOIN folders f ON f.id = m.folder_id
      WHERE m.id = ? AND f.user_id = ?`
  ).bind(id, c.get('user').id).first();
  if (!m) throw notFound('material não encontrado');
  return m;
}

materials.get('/:id', async (c) => {
  const m = await ownMaterial(c, c.req.param('id'));
  return c.json(withEstimate(m, c.get('user').pace_factor));
});

materials.patch('/:id', async (c) => {
  const cur = await ownMaterial(c, c.req.param('id'));
  const m = await parseMaterial(c, cur.folder_id, await body(c), cur);
  await c.env.DB.prepare(
    `UPDATE materials SET subject_id = ?, kind = ?, title = ?, document_id = ?, page_start = ?, page_end = ?,
            url = ?, est_seconds = ?, status = ?, resume_page = ? WHERE id = ?`
  ).bind(m.subject_id, m.kind, m.title, m.document_id, m.page_start, m.page_end, m.url,
    m.est_seconds, m.status, m.resume_page, cur.id).run();
  return c.json(withEstimate(await ownMaterial(c, cur.id), c.get('user').pace_factor));
});

materials.delete('/:id', async (c) => {
  const m = await ownMaterial(c, c.req.param('id'));
  const used = await c.env.DB.prepare('SELECT COUNT(*) AS n FROM time_entries WHERE material_id = ?').bind(m.id).first();
  if (used.n > 0) {
    // Já tem tempo cronometrado: preserva o histórico e só tira da fila.
    await c.env.DB.prepare("UPDATE materials SET status = 'concluido' WHERE id = ?").bind(m.id).run();
    return c.json({ ok: true, archived: true });
  }
  await c.env.DB.prepare('DELETE FROM materials WHERE id = ?').bind(m.id).run();
  return c.json({ ok: true });
});

export default materials;
