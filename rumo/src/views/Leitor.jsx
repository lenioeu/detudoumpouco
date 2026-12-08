import { useEffect, useRef, useState } from 'preact/hooks';
import { api } from '../api.js';
import { loadViewer } from '../pdf/pdfjs.js';
import { hitTest, pointInPage, readSelection } from '../pdf/geometry.js';
import { ErrorMsg, Modal } from '../components/ui.jsx';
import { QuestionGenerator } from '../components/Questions.jsx';
import { FlashcardEditor } from '../components/FlashcardEditor.jsx';

export const COLORS = [
  ['importante', 'Importante'],
  ['duvida', 'Dúvida'],
  ['cai_em_prova', 'Cai em prova'],
];
const COLOR_LABEL = Object.fromEntries(COLORS);
const KIND_LABEL = { highlight: 'Destaque', note: 'Anotação', insight: 'Insight da IA' };
const FILTERS = [
  ['all', 'Todos'],
  ['highlight', 'Destaques'],
  ['note', 'Anotações'],
  ['insight', 'Insights'],
  ['flashcards', 'Com flashcard'],
];
const matchKind = (a, k) => k === 'all' || (k === 'flashcards' ? a.flashcard_count > 0 : a.kind === k);

const byPage = (a, b) => a.page - b.page || (a.rects[0]?.y ?? 0) - (b.rects[0]?.y ?? 0);

// Posição fixa de um popover perto de um ponto da tela, sem sair da janela.
function place(anchor, width = 300) {
  const x = Math.min(Math.max(8, anchor.x - width / 2), innerWidth - width - 8);
  const below = anchor.y + 10;
  return below + 220 > innerHeight
    ? { left: `${x}px`, bottom: `${innerHeight - anchor.y + 34}px`, width: `${width}px` }
    : { left: `${x}px`, top: `${below}px`, width: `${width}px` };
}

export function Leitor({ id, query, embedded = false, onPage }) {
  const onPageRef = useRef(onPage);
  onPageRef.current = onPage;
  const containerRef = useRef(null);
  const viewerRef = useRef(null);
  const engine = useRef(null);
  const annsRef = useRef([]);
  const flashRef = useRef(null);

  const [doc, setDoc] = useState(null);
  const [anns, setAnns] = useState([]);
  const [error, setError] = useState(null);
  const [ready, setReady] = useState(false);
  const [page, setPage] = useState(1);
  const [pageInput, setPageInput] = useState('1');
  const [numPages, setNumPages] = useState(0);
  const [scale, setScale] = useState(1);
  const [selection, setSelection] = useState(null);
  const [noteDraft, setNoteDraft] = useState(null);
  const [cardDraft, setCardDraft] = useState(null); // { quote, anchor, annotationId?, sel? }
  const [insightBusy, setInsightBusy] = useState(false);
  const [qGen, setQGen] = useState(false);
  const [toast, setToast] = useState(null);
  const [popover, setPopover] = useState(null);
  const [panelOpen, setPanelOpen] = useState(() => innerWidth > 960);
  const [filter, setFilter] = useState('all');
  const [colorFilter, setColorFilter] = useState('all');
  const [status, setStatus] = useState('');

  const material = doc?.materials?.find((m) => m.id === query.m) || null;

  // ---------- desenho das marcações sobre as páginas ----------

  function paint(pageNumber) {
    const viewer = engine.current?.viewer;
    const pv = viewer?.getPageView(pageNumber - 1);
    if (!pv?.div) return;
    let layer = pv.div.querySelector(':scope > .hl-layer');
    if (!layer) {
      layer = document.createElement('div');
      layer.className = 'hl-layer';
      layer.setAttribute('aria-hidden', 'true');
      const canvas = pv.div.querySelector(':scope > .canvasWrapper');
      if (canvas) canvas.after(layer);
      else pv.div.prepend(layer);
    }
    const els = [];
    for (const a of annsRef.current) {
      if (a.page !== pageNumber) continue;
      const flash = flashRef.current === a.id ? ' flash' : '';
      a.rects.forEach((r, i) => {
        const el = document.createElement('div');
        el.className = `hl hl-${a.kind} c-${a.color || 'none'}${flash}`;
        el.style.left = `${r.x * 100}%`;
        el.style.top = `${r.y * 100}%`;
        el.style.width = `${r.w * 100}%`;
        el.style.height = `${r.h * 100}%`;
        els.push(el);
        if (a.kind !== 'highlight' && i === 0) {
          const mark = document.createElement('div');
          mark.className = `hl-mark hl-mark-${a.kind}`;
          mark.textContent = a.kind === 'insight' ? 'IA' : '✎';
          mark.style.top = `${r.y * 100}%`;
          els.push(mark);
        }
      });
    }
    layer.replaceChildren(...els);
  }

  function paintAll() {
    const n = engine.current?.pdf?.numPages || 0;
    for (let i = 1; i <= n; i++) paint(i);
  }

  useEffect(() => {
    annsRef.current = anns;
    paintAll();
  }, [anns]);

  // ---------- carga do documento ----------

  useEffect(() => {
    let cancelled = false;
    let task = null;
    const onResize = () => {
      const v = engine.current?.viewer;
      if (v && v.currentScaleValue === 'page-width') v.currentScaleValue = 'page-width';
    };

    (async () => {
      const [meta, list] = await Promise.all([api.get(`/documents/${id}`), api.get(`/documents/${id}/annotations`)]);
      if (cancelled) return;
      setDoc(meta);
      annsRef.current = list.sort(byPage);
      setAnns(annsRef.current);

      const { pdfjsLib, EventBus, PDFViewer, PDFLinkService } = await loadViewer();
      if (cancelled) return;
      const eventBus = new EventBus();
      const linkService = new PDFLinkService({ eventBus });
      const viewer = new PDFViewer({
        container: containerRef.current,
        viewer: viewerRef.current,
        eventBus,
        linkService,
        textLayerMode: 1,
        annotationEditorMode: pdfjsLib.AnnotationEditorType.DISABLE,
        removePageBorders: false,
      });
      linkService.setViewer(viewer);
      engine.current = { viewer, eventBus, pdf: null };

      eventBus.on('pagerendered', ({ pageNumber }) => paint(pageNumber));
      eventBus.on('pagechanging', ({ pageNumber }) => {
        onPageRef.current?.(pageNumber);
        setPage(pageNumber);
        setPageInput(String(pageNumber));
      });
      eventBus.on('scalechanging', ({ scale: s }) => setScale(s));
      eventBus.on('pagesinit', () => {
        viewer.currentScaleValue = 'page-width';
        const target = query.a && annsRef.current.find((a) => a.id === query.a);
        const mat = meta.materials?.find((m) => m.id === query.m);
        const startPage = Number(query.p) || mat?.resume_page || mat?.page_start || 1;
        requestAnimationFrame(() => {
          if (target) jumpTo(target, false);
          else if (startPage > 1) viewer.currentPageNumber = Math.min(startPage, viewer.pagesCount);
          onPageRef.current?.(viewer.currentPageNumber);
          setReady(true);
        });
      });

      task = pdfjsLib.getDocument({ url: `/api/documents/${id}/file`, withCredentials: true });
      const pdf = await task.promise;
      if (cancelled) return;
      engine.current.pdf = pdf;
      viewer.setDocument(pdf);
      linkService.setDocument(pdf);
      setNumPages(pdf.numPages);
      addEventListener('resize', onResize);
    })().catch((err) => !cancelled && setError(err));

    return () => {
      cancelled = true;
      removeEventListener('resize', onResize);
      task?.destroy();
      engine.current = null;
    };
  }, [id]);

  // ---------- seleção de texto → barra de ações ----------

  useEffect(() => {
    let t = null;
    const update = () => {
      clearTimeout(t);
      t = setTimeout(() => {
        if (!containerRef.current) return;
        const s = readSelection(containerRef.current);
        setSelection(s);
        if (s) setPopover(null);
      }, 120);
    };
    document.addEventListener('selectionchange', update);
    const c = containerRef.current;
    c?.addEventListener('scroll', update, { passive: true });
    return () => {
      clearTimeout(t);
      document.removeEventListener('selectionchange', update);
      c?.removeEventListener('scroll', update);
    };
  }, []);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== 'Escape') return;
      if (popover) setPopover(null);
      else if (cardDraft) setCardDraft(null);
      else if (noteDraft) setNoteDraft(null);
      else if (selection) { getSelection().removeAllRanges(); setSelection(null); }
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [popover, noteDraft, cardDraft, selection]);

  async function create(kind, color, text, source = selection) {
    if (!source) return;
    setError(null);
    try {
      const a = await api.post(`/documents/${id}/annotations`, {
        kind,
        color,
        page: source.page,
        rects: source.rects,
        quote: source.quote,
        body: text || null,
        subject_id: material?.subject_id || null,
      });
      setAnns((prev) => [...prev, a].sort(byPage));
      getSelection().removeAllRanges();
      setSelection(null);
      setNoteDraft(null);
      setStatus(`${KIND_LABEL[kind]} criado na página ${a.page}.`);
      return a;
    } catch (err) {
      setError(err);
      throw err;
    }
  }

  // Flashcard a partir da seleção (cria um destaque como origem ao salvar) ou de uma marcação existente.
  function startCard(fromSel, ann) {
    if (ann) {
      setPopover(null);
      setCardDraft({ quote: ann.quote || ann.body || '', anchor: screenPoint(ann), annotationId: ann.id, subjectId: ann.subject_id });
    } else if (fromSel) {
      setCardDraft({ quote: fromSel.quote, anchor: fromSel.anchor, sel: fromSel, subjectId: material?.subject_id || null });
    }
  }

  function cardSaved(card, annId) {
    setAnns((prev) => prev.map((x) => (x.id === annId ? { ...x, flashcard_count: (x.flashcard_count || 0) + 1 } : x)));
    setCardDraft(null);
    setStatus('Flashcard salvo. Primeira revisão amanhã.');
  }

  // Insight da IA sobre a seleção: vira marcação "insight" (source = ai), editável.
  async function makeInsight() {
    const sel = selection;
    if (!sel) return;
    setInsightBusy(true);
    setError(null);
    try {
      const a = await api.post(`/documents/${id}/insights`, {
        page: sel.page, rects: sel.rects, quote: sel.quote, subject_id: material?.subject_id || null,
      });
      setAnns((prev) => [...prev, a].sort(byPage));
      getSelection().removeAllRanges();
      setSelection(null);
      setPopover({ id: a.id, anchor: sel.anchor });
    } catch (err) {
      setError(err);
    } finally {
      setInsightBusy(false);
    }
  }

  async function update(a, patch) {
    setError(null);
    try {
      const next = await api.patch(`/annotations/${a.id}`, patch);
      setAnns((prev) => prev.map((x) => (x.id === a.id ? next : x)));
      return next;
    } catch (err) {
      setError(err);
    }
  }

  async function remove(a) {
    setError(null);
    try {
      await api.del(`/annotations/${a.id}`);
      setAnns((prev) => prev.filter((x) => x.id !== a.id));
      setPopover(null);
      setStatus('Marcação apagada.');
    } catch (err) {
      setError(err);
    }
  }

  // Clique numa marcação existente abre o popover de edição.
  function onViewerClick(e) {
    const sel = getSelection();
    if (sel && !sel.isCollapsed) return;
    const pageDiv = e.target.closest?.('.page');
    if (!pageDiv) return;
    const pg = Number(pageDiv.dataset.pageNumber);
    const hit = hitTest(annsRef.current, pg, pointInPage(pageDiv, e.clientX, e.clientY));
    setPopover(hit ? { id: hit.id, anchor: { x: e.clientX, y: e.clientY } } : null);
  }

  // ---------- navegação ----------

  function screenPoint(a) {
    const pv = engine.current?.viewer.getPageView(a.page - 1);
    if (!pv?.div) return { x: innerWidth / 2, y: innerHeight / 2 };
    const pr = pv.div.getBoundingClientRect();
    const r = a.rects[0];
    return { x: pr.left + (r.x + r.w / 2) * pr.width, y: pr.top + (r.y + r.h) * pr.height };
  }

  function jumpTo(a, openPopover = true) {
    const viewer = engine.current?.viewer;
    const c = containerRef.current;
    const pv = viewer?.getPageView(a.page - 1);
    if (!pv?.div || !c) return;
    const top = pv.div.getBoundingClientRect().top - c.getBoundingClientRect().top + c.scrollTop
      + (a.rects[0]?.y ?? 0) * pv.div.clientHeight - c.clientHeight / 3;
    c.scrollTo({ top: Math.max(0, top) });
    flashRef.current = a.id;
    paint(a.page);
    setTimeout(() => {
      if (flashRef.current === a.id) flashRef.current = null;
      paint(a.page);
    }, 1800);
    if (openPopover) requestAnimationFrame(() => setPopover({ id: a.id, anchor: screenPoint(a) }));
    if (innerWidth <= 960) setPanelOpen(false);
  }

  function goToPage(e) {
    e.preventDefault();
    const n = Number(pageInput);
    if (engine.current && n >= 1 && n <= numPages) engine.current.viewer.currentPageNumber = n;
    else setPageInput(String(page));
  }

  function zoom(factor) {
    const v = engine.current?.viewer;
    if (!v) return;
    v.currentScale = Math.min(4, Math.max(0.4, v.currentScale * factor));
  }

  // ---------- render ----------

  const back = material ? `#/pastas/${material.folder_id}` : '#/pdfs';
  const shown = anns.filter((a) => matchKind(a, filter) && (colorFilter === 'all' || a.color === colorFilter));
  const popAnn = popover && anns.find((a) => a.id === popover.id);

  return (
    <div class={`reader${embedded ? ' embedded' : ''}`}>
      <div class="reader-bar" role="toolbar" aria-label="Leitor de PDF">
        {!embedded && <a class="btn ghost" href={back}>← Voltar</a>}
        <div class="reader-title grow">
          <strong>{doc?.title || 'Carregando…'}</strong>
          {material && (
            <span class="small muted">
              {' '}· {material.folder_name}: {material.title}
              {material.page_start && <> (p. {material.page_start}{material.page_end ? `–${material.page_end}` : ''})</>}
            </span>
          )}
        </div>
        <form class="page-nav" onSubmit={goToPage}>
          <label>
            <span class="sr-only">Página</span>
            <input class="page-input" inputMode="numeric" value={pageInput}
              onInput={(e) => setPageInput(e.currentTarget.value)} onBlur={goToPage} />
          </label>
          <span class="muted small">de {numPages || '…'}</span>
        </form>
        <div class="btn-group">
          <button class="btn icon" onClick={() => zoom(1 / 1.15)} aria-label="Diminuir zoom">−</button>
          <span class="zoom num small" aria-live="polite">{Math.round(scale * 100)}%</span>
          <button class="btn icon" onClick={() => zoom(1.15)} aria-label="Aumentar zoom">+</button>
          <button class="btn ghost" onClick={() => engine.current && (engine.current.viewer.currentScaleValue = 'page-width')}>
            Largura
          </button>
        </div>
        <button class="btn" disabled={!ready} onClick={() => setQGen(true)}>Gerar questões</button>
        <button class="btn" aria-expanded={panelOpen} aria-controls="neste-pdf" onClick={() => setPanelOpen(!panelOpen)}>
          Neste PDF ({anns.length})
        </button>
      </div>

      <ErrorMsg error={error} />
      <p class="sr-only" role="status">{status}</p>
      {qGen && engine.current?.pdf && (
        <Modal title="Gerar questões com a IA" onClose={() => setQGen(false)}>
          <QuestionGenerator
            documentId={id}
            pdf={engine.current.pdf}
            numPages={numPages}
            from={page}
            to={Math.min(page + 1, numPages)}
            subjectId={material?.subject_id}
            onCancel={() => setQGen(false)}
            onSaved={(list) => {
              setQGen(false);
              setStatus(`${list.length} questão(ões) salva(s) no banco.`);
              setToast(`${list.length} ${list.length === 1 ? 'questão salva' : 'questões salvas'} no banco. Elas aparecem no bloco de questões da sessão.`);
            }}
          />
        </Modal>
      )}
      {toast && (
        <p class="toast" role="status">
          {toast} <a href="#/questoes">Ver banco</a>
          <button class="link-btn" onClick={() => setToast(null)} aria-label="Fechar aviso">×</button>
        </p>
      )}

      <div class="reader-body">
        <div class="viewer-wrap">
          <div id="viewerContainer" ref={containerRef} class="viewer-container" onClick={onViewerClick}
            tabIndex={0} aria-label="Páginas do PDF. Selecione um trecho para destacar ou anotar.">
            <div ref={viewerRef} class="pdfViewer" />
          </div>
          {!ready && !error && <p class="viewer-loading muted">Abrindo PDF…</p>}
        </div>

        {panelOpen && (
          <aside id="neste-pdf" class="panel" aria-labelledby="neste-pdf-h">
            <h2 id="neste-pdf-h">Neste PDF</h2>
            <div class="chips" role="group" aria-label="Filtrar por tipo">
              {FILTERS.map(([k, label]) => (
                <button class="chip" aria-pressed={filter === k} onClick={() => setFilter(k)}>
                  {label}
                  <span class="chip-n">{anns.filter((a) => matchKind(a, k)).length}</span>
                </button>
              ))}
            </div>
            <div class="chips" role="group" aria-label="Filtrar por cor">
              <button class="chip" aria-pressed={colorFilter === 'all'} onClick={() => setColorFilter('all')}>Todas as cores</button>
              {COLORS.map(([k, label]) => (
                <button class="chip" aria-pressed={colorFilter === k} onClick={() => setColorFilter(k)}>
                  <span class={`swatch c-${k}`} aria-hidden="true" />{label}
                </button>
              ))}
            </div>
            {shown.length === 0 ? (
              <p class="muted small">
                {anns.length ? 'Nada com esse filtro.' : 'Selecione um trecho do PDF para destacar ou anotar.'}
              </p>
            ) : (
              <ul class="ann-list">
                {shown.map((a) => (
                  <li key={a.id}>
                    <button class="ann-item" onClick={() => jumpTo(a)}>
                      <span class="ann-meta small">
                        <span class={`swatch c-${a.color || 'none'}`} aria-hidden="true" />
                        p. {a.page} · {KIND_LABEL[a.kind]}
                        {a.color && <> · {COLOR_LABEL[a.color]}</>}
                        {a.source === 'ai' && <span class="badge">IA</span>}
                        {a.flashcard_count > 0 && <span class="badge">{a.flashcard_count} flashcard{a.flashcard_count > 1 ? 's' : ''}</span>}
                      </span>
                      {a.quote && <span class="ann-quote">“{a.quote.length > 180 ? `${a.quote.slice(0, 180)}…` : a.quote}”</span>}
                      {a.body && <span class="ann-body">{a.body}</span>}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </aside>
        )}
      </div>

      {selection && !noteDraft && !cardDraft && (
        <div class="sel-bar" style={place(selection.anchor, 420)} role="toolbar" aria-label="Ações para o trecho selecionado"
          onMouseDown={(e) => e.preventDefault()}>
          {COLORS.map(([k, label]) => (
            <button class="btn sel-btn" onClick={() => create('highlight', k)}>
              <span class={`swatch c-${k}`} aria-hidden="true" />{label}
            </button>
          ))}
          <button class="btn sel-btn" onClick={() => setNoteDraft({ ...selection, text: '' })}>✎ Anotar</button>
          <button class="btn sel-btn" onClick={() => startCard(selection)}>Flashcard</button>
          <button class="btn sel-btn" disabled={insightBusy} onClick={makeInsight}>
            {insightBusy ? 'Gerando…' : 'Insight da IA'}
          </button>
        </div>
      )}

      {cardDraft && (
        <FlashcardEditor
          key={cardDraft.annotationId || cardDraft.quote}
          className="popover"
          style={place(cardDraft.anchor, 380)}
          quote={cardDraft.quote}
          subjectId={cardDraft.subjectId}
          annotationId={cardDraft.annotationId}
          ensureAnnotation={cardDraft.sel ? async () => (await create('highlight', 'importante', null, cardDraft.sel)).id : undefined}
          onSaved={cardSaved}
          onCancel={() => setCardDraft(null)}
        />
      )}

      {noteDraft && (
        <NoteEditor
          anchor={noteDraft.anchor}
          quote={noteDraft.quote}
          onCancel={() => setNoteDraft(null)}
          onSave={(text, color) => create('note', color, text, noteDraft)}
        />
      )}

      {popAnn && (
        <AnnotationPopover
          key={popAnn.id}
          ann={popAnn}
          anchor={popover.anchor}
          onClose={() => setPopover(null)}
          onUpdate={update}
          onDelete={remove}
          onCard={(a) => startCard(null, a)}
        />
      )}
    </div>
  );
}

function NoteEditor({ anchor, quote, onSave, onCancel }) {
  const [text, setText] = useState('');
  const [color, setColor] = useState('duvida');
  const ref = useRef(null);
  useEffect(() => ref.current?.focus(), []);
  return (
    <form class="popover" style={place(anchor, 340)} role="dialog" aria-label="Nova anotação"
      onSubmit={(e) => { e.preventDefault(); if (text.trim()) onSave(text.trim(), color); }}>
      <p class="ann-quote small">“{quote.length > 140 ? `${quote.slice(0, 140)}…` : quote}”</p>
      <label class="field">
        <span class="field-label">Anotação</span>
        <textarea ref={ref} rows={4} maxLength={10000} required value={text} onInput={(e) => setText(e.currentTarget.value)} />
      </label>
      <ColorPicker value={color} onChange={setColor} />
      <div class="actions">
        <button type="button" class="btn ghost" onClick={onCancel}>Cancelar</button>
        <button type="submit" class="btn primary">Salvar</button>
      </div>
    </form>
  );
}

function ColorPicker({ value, onChange }) {
  return (
    <div class="chips" role="group" aria-label="Cor">
      {COLORS.map(([k, label]) => (
        <button type="button" class="chip" aria-pressed={value === k} onClick={() => onChange(k)}>
          <span class={`swatch c-${k}`} aria-hidden="true" />{label}
        </button>
      ))}
    </div>
  );
}

function AnnotationPopover({ ann, anchor, onClose, onUpdate, onDelete, onCard }) {
  const [text, setText] = useState(ann.body || '');
  const first = useRef(null);
  useEffect(() => first.current?.focus(), []);
  const dirty = (text.trim() || null) !== (ann.body || null);

  async function save(e) {
    e.preventDefault();
    const body = text.trim() || null;
    const kind = ann.kind === 'insight' ? 'insight' : body ? 'note' : 'highlight';
    const next = await onUpdate(ann, { body, kind });
    if (next) onClose();
  }

  return (
    <form class="popover" style={place(anchor, 340)} role="dialog" aria-label={`${KIND_LABEL[ann.kind]} da página ${ann.page}`} onSubmit={save}>
      <div class="popover-head">
        <strong class="small">{KIND_LABEL[ann.kind]} · p. {ann.page}{ann.source === 'ai' && <span class="badge">IA</span>}</strong>
        <button type="button" ref={first} class="btn icon ghost" onClick={onClose} aria-label="Fechar">×</button>
      </div>
      {ann.quote && <p class="ann-quote small">“{ann.quote.length > 200 ? `${ann.quote.slice(0, 200)}…` : ann.quote}”</p>}
      <ColorPicker value={ann.color} onChange={(c) => onUpdate(ann, { color: c })} />
      <label class="field">
        <span class="field-label">{ann.kind === 'insight' ? 'Texto do insight' : 'Anotação'}</span>
        <textarea rows={3} maxLength={10000} value={text} onInput={(e) => setText(e.currentTarget.value)}
          placeholder={ann.kind === 'highlight' ? 'Adicionar uma anotação a este destaque' : ''} />
      </label>
      <div class="actions">
        <button type="button" class="btn ghost danger" onClick={() => onDelete(ann)}>Apagar</button>
        <button type="button" class="btn" onClick={() => onCard(ann)}>
          {ann.flashcard_count > 0 ? `Outro flashcard (${ann.flashcard_count})` : 'Criar flashcard'}
        </button>
        <button type="submit" class="btn primary" disabled={!dirty}>Salvar texto</button>
      </div>
    </form>
  );
}
