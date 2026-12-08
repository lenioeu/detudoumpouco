// Funções puras do painel (datas locais em AAAA-MM-DD).

export function addDays(iso, n) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export const weekday = (iso) => new Date(`${iso}T00:00:00Z`).getUTCDay();

// Segunda-feira da semana da data.
export const weekStart = (iso) => addDays(iso, -((weekday(iso) + 6) % 7));

// Dias seguidos com estudo, terminando hoje (ou ontem, se hoje ainda não houve estudo).
export function streak(dates, today) {
  const set = new Set(dates);
  let d = set.has(today) ? today : addDays(today, -1);
  let n = 0;
  while (set.has(d)) {
    n++;
    d = addDays(d, -1);
  }
  return n;
}

// Modificador do SQLite para converter UTC → hora local a partir de Date#getTimezoneOffset().
export function localModifier(offsetMinutes) {
  const m = Number.isInteger(offsetMinutes) && Math.abs(offsetMinutes) <= 840 ? offsetMinutes : 0;
  return `${-m} minutes`;
}
