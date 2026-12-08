import { Hono } from 'hono';
import { body, num, str } from '../lib/http.js';

const me = new Hono();

const publicUser = (u) => ({
  id: u.id,
  email: u.email,
  name: u.name,
  default_session_min: u.default_session_min,
  review_weekday: u.review_weekday,
  pace_factor: u.pace_factor,
});

me.get('/', (c) => c.json(publicUser(c.get('user'))));

me.patch('/', async (c) => {
  const b = await body(c);
  const u = c.get('user');
  const next = {
    name: 'name' in b ? str(b.name, 'name', { max: 120 }) : u.name,
    default_session_min:
      'default_session_min' in b
        ? num(b.default_session_min, 'default_session_min', { required: true, min: 10, max: 720, int: true })
        : u.default_session_min,
    review_weekday:
      'review_weekday' in b ? num(b.review_weekday, 'review_weekday', { min: 0, max: 6, int: true }) : u.review_weekday,
  };
  await c.env.DB.prepare('UPDATE users SET name = ?, default_session_min = ?, review_weekday = ? WHERE id = ?')
    .bind(next.name, next.default_session_min, next.review_weekday, u.id)
    .run();
  return c.json(publicUser({ ...u, ...next }));
});

// Rotina: minutos disponíveis por dia da semana (0=domingo … 6=sábado)
me.get('/routine', async (c) => {
  const { results } = await c.env.DB.prepare('SELECT weekday, minutes FROM routine WHERE user_id = ? ORDER BY weekday')
    .bind(c.get('user').id)
    .all();
  const days = Array.from({ length: 7 }, (_, d) => results.find((r) => r.weekday === d)?.minutes ?? 0);
  return c.json({ days });
});

me.put('/routine', async (c) => {
  const b = await body(c);
  if (!Array.isArray(b.days) || b.days.length !== 7) return c.json({ error: 'days deve ter 7 valores' }, 400);
  const days = b.days.map((m, i) => num(m, `days[${i}]`, { required: true, min: 0, max: 1440, int: true }));
  const uid = c.get('user').id;
  const stmt = c.env.DB.prepare(
    'INSERT INTO routine (user_id, weekday, minutes) VALUES (?, ?, ?) ON CONFLICT (user_id, weekday) DO UPDATE SET minutes = excluded.minutes'
  );
  await c.env.DB.batch(days.map((m, d) => stmt.bind(uid, d, m)));
  return c.json({ days });
});

export default me;
