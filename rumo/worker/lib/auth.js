import { createRemoteJWKSet, jwtVerify } from 'jose';

// Identifica o usuário.
// Produção: Cloudflare Access na frente do app; o JWT de Access é verificado aqui
// (não basta confiar no cabeçalho de e-mail).
// Local: sem ACCESS_AUD, usa DEV_USER_EMAIL de .dev.vars. Sem nenhum dos dois → 401.

let jwks = null;
let jwksDomain = null;

async function emailFromAccess(c) {
  const team = c.env.ACCESS_TEAM_DOMAIN;
  const aud = c.env.ACCESS_AUD;
  const token = c.req.header('Cf-Access-Jwt-Assertion');
  if (!token) return null;
  const issuer = team.startsWith('https://') ? team : `https://${team}`;
  if (!jwks || jwksDomain !== issuer) {
    jwks = createRemoteJWKSet(new URL(`${issuer}/cdn-cgi/access/certs`));
    jwksDomain = issuer;
  }
  try {
    const { payload } = await jwtVerify(token, jwks, { issuer, audience: aud });
    return typeof payload.email === 'string' ? payload.email : null;
  } catch {
    return null;
  }
}

export async function requireUser(c, next) {
  let email = null;
  if (c.env.ACCESS_AUD && c.env.ACCESS_TEAM_DOMAIN) {
    email = await emailFromAccess(c);
  } else if (c.env.DEV_USER_EMAIL) {
    email = c.env.DEV_USER_EMAIL;
  }
  if (!email) return c.json({ error: 'não autenticado' }, 401);

  email = email.toLowerCase();
  let user = await c.env.DB.prepare('SELECT * FROM users WHERE email = ?').bind(email).first();
  if (!user) {
    const id = crypto.randomUUID();
    await c.env.DB.prepare('INSERT INTO users (id, email) VALUES (?, ?)').bind(id, email).run();
    user = await c.env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(id).first();
  }
  c.set('user', user);
  await next();
}
