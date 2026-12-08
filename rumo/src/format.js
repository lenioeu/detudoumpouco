export function fmtDur(seconds) {
  const min = Math.round((seconds || 0) / 60);
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m ? `${h}h${String(m).padStart(2, '0')}` : `${h}h`;
}

export function daysUntil(isoDate) {
  if (!isoDate) return null;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const d = new Date(`${isoDate}T00:00:00`);
  return Math.round((d - today) / 86400000);
}

export function fmtDate(isoDate) {
  if (!isoDate) return '';
  const [y, m, d] = isoDate.split('-');
  return `${d}/${m}/${y}`;
}

export const STATUS_LABEL = {
  previsto: 'Previsto',
  autorizado: 'Autorizado',
  banca_definida: 'Banca definida',
  edital_publicado: 'Edital publicado',
  prova_realizada: 'Prova realizada',
};

export const KIND_LABEL = { pdf: 'PDF', video: 'Vídeo', lei_seca: 'Lei seca', questoes: 'Questões' };

export const MATERIAL_STATUS_LABEL = {
  pendente: 'Pendente',
  em_andamento: 'Em andamento',
  concluido: 'Concluído',
  revisao_rapida: 'Revisão rápida',
};

export const WEEKDAYS = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
