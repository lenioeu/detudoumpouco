import { Hono } from 'hono';
import { requireUser } from './lib/auth.js';
import { ApiError } from './lib/http.js';
import me from './routes/me.js';
import folders from './routes/folders.js';
import materials from './routes/materials.js';
import documents, { annotations } from './routes/documents.js';
import sessions from './routes/sessions.js';
import { ai, flashcards, reviews } from './routes/study.js';
import questions, { errors } from './routes/questions.js';
import stats from './routes/stats.js';
import plans, { sundayDrafts } from './routes/plans.js';

const app = new Hono();
const api = new Hono();

api.get('/health', (c) => c.json({ ok: true }));

api.use('*', requireUser);
api.route('/me', me);
api.route('/folders', folders);
api.route('/materials', materials);
api.route('/documents', documents);
api.route('/annotations', annotations);
api.route('/sessions', sessions);
api.route('/flashcards', flashcards);
api.route('/reviews', reviews);
api.route('/ai', ai);
api.route('/questions', questions);
api.route('/errors', errors);
api.route('/stats', stats);
api.route('/plans', plans);

api.get('/subjects', async (c) => {
  const { results } = await c.env.DB.prepare(
    'SELECT id, discipline, name FROM subjects WHERE user_id = ? ORDER BY discipline COLLATE NOCASE, name COLLATE NOCASE'
  ).bind(c.get('user').id).all();
  return c.json(results);
});

api.notFound((c) => c.json({ error: 'rota não encontrada' }, 404));

app.route('/api', api);

app.onError((err, c) => {
  if (err instanceof ApiError) return c.json({ error: err.message }, err.status);
  console.error(err);
  return c.json({ error: 'erro interno' }, 500);
});

export default {
  fetch: app.fetch,
  // Cron de domingo (wrangler.jsonc → triggers): rascunho do reequilíbrio de cada pasta.
  async scheduled(event, env, ctx) {
    ctx.waitUntil(sundayDrafts(env).then((n) => console.log(`reequilíbrio: ${n} rascunho(s) criado(s)`)));
  },
};
