import { useState } from 'preact/hooks';
import { ErrorMsg, Field, Loading, useResource } from '../components/ui.jsx';
import { api } from '../api.js';
import { go } from '../router.js';

const MAX = 100 * 1024 * 1024;

function upload(file, title, pages, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `/api/documents?title=${encodeURIComponent(title)}&pages=${pages}`);
    xhr.setRequestHeader('Content-Type', 'application/pdf');
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.onload = () => {
      let json = null;
      try { json = JSON.parse(xhr.responseText); } catch {}
      if (xhr.status >= 200 && xhr.status < 300) resolve(json);
      else reject(new Error(json?.error || `Erro ${xhr.status}`));
    };
    xhr.onerror = () => reject(new Error('Falha de rede no envio'));
    xhr.send(file);
  });
}

function Upload({ onDone }) {
  const [file, setFile] = useState(null);
  const [title, setTitle] = useState('');
  const [progress, setProgress] = useState(null);
  const [error, setError] = useState(null);

  function pick(e) {
    const f = e.currentTarget.files[0] || null;
    setError(null);
    setFile(f);
    if (f) setTitle(f.name.replace(/\.pdf$/i, ''));
  }

  async function submit(e) {
    e.preventDefault();
    if (!file) return;
    setError(null);
    if (file.size > MAX) return setError(new Error('O arquivo passa de 100 MB.'));
    try {
      setProgress(0);
      const { countPages } = await import('../pdf/pdfjs.js');
      let pages;
      try {
        pages = await countPages(file);
      } catch (err) {
        console.error(err);
        throw new Error('Não consegui abrir esse arquivo como PDF.');
      }
      const doc = await upload(file, title, pages, setProgress);
      onDone(doc);
    } catch (err) {
      setError(err);
      setProgress(null);
    }
  }

  return (
    <form class="card" onSubmit={submit}>
      <h2>Enviar PDF</h2>
      <p class="muted">PDF com texto selecionável (PDF escaneado sem OCR ainda não é suportado). Até 100 MB.</p>
      <div class="grid-2">
        <Field label="Arquivo">
          <input type="file" accept="application/pdf,.pdf" required onChange={pick} />
        </Field>
        <Field label="Título">
          <input required maxLength={200} value={title} onInput={(e) => setTitle(e.currentTarget.value)} />
        </Field>
      </div>
      {progress !== null && (
        <p role="status" class="muted">
          <progress max="1" value={progress} /> Enviando… {Math.round(progress * 100)}%
        </p>
      )}
      <ErrorMsg error={error} />
      <div class="actions">
        <button class="btn primary" type="submit" disabled={!file || progress !== null}>Enviar</button>
      </div>
    </form>
  );
}

export function Biblioteca() {
  const [docs, error, reload] = useResource('/documents');
  const [actionError, setActionError] = useState(null);

  async function rename(d) {
    const title = prompt('Novo título', d.title);
    if (!title || title === d.title) return;
    try { await api.patch(`/documents/${d.id}`, { title }); reload(); } catch (err) { setActionError(err); }
  }

  async function remove(d) {
    const extra = d.annotation_count ? ` e ${d.annotation_count} destaque(s)/anotação(ões)` : '';
    if (!confirm(`Apagar "${d.title}"${extra}? Materiais da fila que usam este PDF ficam sem arquivo.`)) return;
    try { await api.del(`/documents/${d.id}`); reload(); } catch (err) { setActionError(err); }
  }

  return (
    <>
      <div class="page-head">
        <div>
          <h1>PDFs</h1>
          <p class="muted">Seus materiais. Vincule cada PDF a um material da fila para a sessão abrir na página certa.</p>
        </div>
      </div>
      <Upload onDone={(d) => go(`/pdfs/${d.id}`)} />
      <section class="card" aria-labelledby="lib-h">
        <h2 id="lib-h">Biblioteca</h2>
        {!docs ? <Loading error={error} /> : docs.length === 0 ? (
          <p class="muted">Nenhum PDF enviado.</p>
        ) : (
          <ul class="doc-list">
            {docs.map((d) => (
              <li key={d.id}>
                <a class="grow doc-link" href={`#/pdfs/${d.id}`}>
                  <span class="q-title">{d.title}</span>
                  <span class="small muted">
                    {d.pages ? `${d.pages} páginas` : 'páginas ?'} · {d.annotation_count} marcações · {d.material_count} material(is) na fila
                  </span>
                </a>
                <button class="btn ghost" onClick={() => rename(d)}>Renomear<span class="sr-only"> {d.title}</span></button>
                <button class="btn ghost" onClick={() => remove(d)}>Apagar<span class="sr-only"> {d.title}</span></button>
              </li>
            ))}
          </ul>
        )}
        <ErrorMsg error={actionError} />
      </section>
    </>
  );
}
