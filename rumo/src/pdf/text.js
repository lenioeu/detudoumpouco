// Texto das páginas de um PDF (para a IA gerar questões). Extraído no navegador: o Worker não lê PDF.
import { pdfjsLib } from './pdfjs.js';

export async function pagesText(pdf, from, to, maxChars = 20000) {
  const parts = [];
  let size = 0;
  for (let n = Math.max(1, from); n <= Math.min(to, pdf.numPages) && size < maxChars; n++) {
    const page = await pdf.getPage(n);
    const tc = await page.getTextContent();
    const text = tc.items.map((it) => it.str + (it.hasEOL ? '\n' : '')).join(' ').replace(/[ \t]+/g, ' ').trim();
    parts.push(text);
    size += text.length;
  }
  return parts.join('\n\n').slice(0, maxChars);
}

// Abre um PDF do usuário só para ler o texto; fecha ao terminar.
export async function documentText(documentId, from, to) {
  const task = pdfjsLib.getDocument({ url: `/api/documents/${documentId}/file`, withCredentials: true });
  try {
    const pdf = await task.promise;
    return { text: await pagesText(pdf, from, to), numPages: pdf.numPages };
  } finally {
    await task.destroy();
  }
}
