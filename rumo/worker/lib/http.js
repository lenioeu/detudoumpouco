// Utilidades de validação e respostas.

export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export const bad = (msg) => new ApiError(400, msg);
export const notFound = (msg = 'registro não encontrado') => new ApiError(404, msg);

export async function body(c) {
  try {
    const b = await c.req.json();
    if (b && typeof b === 'object') return b;
  } catch {}
  throw bad('corpo JSON inválido');
}

export function str(v, field, { required = false, max = 200 } = {}) {
  if (v === undefined || v === null || v === '') {
    if (required) throw bad(`${field} é obrigatório`);
    return null;
  }
  if (typeof v !== 'string') throw bad(`${field} deve ser texto`);
  const s = v.trim();
  if (required && !s) throw bad(`${field} é obrigatório`);
  if (s.length > max) throw bad(`${field} muito longo`);
  return s || null;
}

export function num(v, field, { required = false, min = -Infinity, max = Infinity, int = false } = {}) {
  if (v === undefined || v === null || v === '') {
    if (required) throw bad(`${field} é obrigatório`);
    return null;
  }
  const n = Number(v);
  if (!Number.isFinite(n) || (int && !Number.isInteger(n)) || n < min || n > max) {
    throw bad(`${field} inválido`);
  }
  return n;
}

export function oneOf(v, field, options, { required = false } = {}) {
  if (v === undefined || v === null || v === '') {
    if (required) throw bad(`${field} é obrigatório`);
    return null;
  }
  if (!options.includes(v)) throw bad(`${field} deve ser um de: ${options.join(', ')}`);
  return v;
}

export function isoDate(v, field) {
  if (v === undefined || v === null || v === '') return null;
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(v))) {
    throw bad(`${field} deve estar no formato AAAA-MM-DD`);
  }
  return v;
}

export const FOLDER_STATUS = ['previsto', 'autorizado', 'banca_definida', 'edital_publicado', 'prova_realizada'];
export const MATERIAL_KINDS = ['pdf', 'video', 'lei_seca', 'questoes'];
export const MATERIAL_STATUS = ['pendente', 'em_andamento', 'concluido', 'revisao_rapida'];
