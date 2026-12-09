import { localDate } from './session.js';

// Cliente da API (mesma origem). Lança Error com a mensagem do servidor.
async function request(method, path, data) {
  const res = await fetch(`/api${path}`, {
    method,
    headers: {
      ...(data !== undefined ? { 'Content-Type': 'application/json' } : {}),
      // data e fuso locais: o servidor conta dias e semanas no horário do usuário
      'X-Local-Date': localDate(),
      'X-Tz-Offset': String(new Date().getTimezoneOffset()),
    },
    body: data !== undefined ? JSON.stringify(data) : undefined,
    credentials: 'same-origin',
  });
  let json = null;
  try { json = await res.json(); } catch {}
  if (!res.ok) throw new Error(json?.error || `Erro ${res.status}`);
  return json;
}

export const api = {
  get: (p) => request('GET', p),
  post: (p, d) => request('POST', p, d ?? {}),
  patch: (p, d) => request('PATCH', p, d ?? {}),
  put: (p, d) => request('PUT', p, d ?? {}),
  del: (p) => request('DELETE', p),
};
