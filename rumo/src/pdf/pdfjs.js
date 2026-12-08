// Carrega o PDF.js (núcleo + componentes do visualizador) sob demanda.
import * as pdfjsLib from 'pdfjs-dist';
export { pdfjsLib };
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;
// O pdf_viewer.mjs lê o núcleo de globalThis.pdfjsLib.
globalThis.pdfjsLib = pdfjsLib;

let viewerModule = null;
export async function loadViewer() {
  if (!viewerModule) {
    viewerModule = await import('pdfjs-dist/web/pdf_viewer.mjs');
    await import('pdfjs-dist/web/pdf_viewer.css');
  }
  return { pdfjsLib, ...viewerModule };
}

export async function countPages(file) {
  const data = new Uint8Array(await file.arrayBuffer());
  const task = pdfjsLib.getDocument({ data });
  try {
    return (await task.promise).numPages;
  } finally {
    await task.destroy();
  }
}
