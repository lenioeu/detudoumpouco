// Utilidades da sessão guiada no cliente.

export const STEP_LABEL = {
  revisao: 'Revisão', teoria: 'Teoria', lei_seca: 'Lei seca', pausa: 'Pausa',
  questoes: 'Questões', correcao: 'Correção', consolidar: 'Consolidar',
};

export function localDate(d = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// Segunda-feira 00:00 local, em ISO (UTC), para somar as horas da semana.
export function weekStartIso(d = new Date()) {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7));
  return x.toISOString();
}

export function clock(seconds) {
  const neg = seconds < 0;
  let s = Math.abs(Math.round(seconds));
  const h = Math.floor(s / 3600);
  s -= h * 3600;
  const m = Math.floor(s / 60);
  s -= m * 60;
  const pad = (n) => String(n).padStart(2, '0');
  return `${neg ? '+' : ''}${h ? `${h}:${pad(m)}` : pad(m)}:${pad(s)}`;
}

// Bipe curto (Web Audio) para o fim da etapa.
export function beep(times = 3) {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    for (let i = 0; i < times; i++) {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.frequency.value = 880;
      g.gain.setValueAtTime(0.0001, ctx.currentTime + i * 0.35);
      g.gain.exponentialRampToValueAtTime(0.25, ctx.currentTime + i * 0.35 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + i * 0.35 + 0.25);
      o.connect(g).connect(ctx.destination);
      o.start(ctx.currentTime + i * 0.35);
      o.stop(ctx.currentTime + i * 0.35 + 0.3);
    }
    setTimeout(() => ctx.close(), times * 400 + 200);
  } catch {}
}
