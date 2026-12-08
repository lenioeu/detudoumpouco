import { lazy, Suspense } from 'preact/compat';
import { useEffect, useRef, useState } from 'preact/hooks';
import { api } from '../api.js';
import { go } from '../router.js';
import { ErrorMsg, Loading, Modal } from '../components/ui.jsx';
import { beep, clock } from '../session.js';
import { ReviewDeck } from '../components/ReviewDeck.jsx';
import { FlashcardEditor } from '../components/FlashcardEditor.jsx';
import { QuestionBlock, SessionCorrection } from '../components/Questions.jsx';

const Leitor = lazy(() => import('./Leitor.jsx').then((m) => ({ default: m.Leitor })));

const STUDY = ['teoria', 'lei_seca'];
const KIND_LINK = { video: 'Abrir vídeo', lei_seca: 'Abrir lei', questoes: 'Abrir questões', pdf: 'Abrir link' };

// Tempo decorrido de uma etapa (s), usando o relógio do servidor corrigido.
function elapsedOf(st, index, now) {
  let e = st.step_elapsed[index] || 0;
  const o = st.open_entry;
  if (o && o.step_index === index && !o.manual_pause) e += (now - Date.parse(o.started_at)) / 1000;
  return e;
}

export function Sessao() {
  const [st, setSt] = useState(undefined);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now());
  const [dialog, setDialog] = useState(null); // 'early' | 'timeup' | 'finish'
  const skew = useRef(0);
  const page = useRef(null);
  const alarmed = useRef(new Set());

  const apply = (s) => {
    if (s) skew.current = Date.parse(s.now) - Date.now();
    setSt(s);
    setNow(Date.now() + skew.current);
    if (s?.ended_at) go(`/sessao/${s.id}/fim`);
  };

  useEffect(() => {
    api.get('/sessions/active').then(apply, setError);
    const t = setInterval(() => setNow(Date.now() + skew.current), 1000);
    return () => clearInterval(t);
  }, []);

  async function act(path, data) {
    setBusy(true);
    setError(null);
    try {
      apply(await api.post(`/sessions/${st.id}/${path}`, data));
      setDialog(null);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  const cur = st && st.plan[st.current_step];
  const elapsed = st ? elapsedOf(st, st.current_step, now) : 0;
  const remaining = cur ? cur.minutes * 60 - elapsed : 0;

  // a página lida só vale para a etapa atual (e só quando há PDF aberto)
  useEffect(() => { page.current = null; }, [st?.current_step]);

  // título da aba com o cronômetro
  useEffect(() => {
    if (!cur) return;
    document.title = `${st.paused ? '(pausado) ' : ''}${clock(remaining)} · ${cur.label} — Rumo`;
    return () => { document.title = 'Rumo'; };
  }, [cur, remaining, st?.paused]);

  // alarme ao fim da etapa (uma vez por etapa)
  useEffect(() => {
    if (!cur || st.paused || remaining > 0 || alarmed.current.has(st.current_step)) return;
    alarmed.current.add(st.current_step);
    beep();
    if (cur.step !== 'pausa') setDialog('timeup');
  }, [remaining <= 0, st?.current_step, st?.paused]);

  if (st === undefined) return <div class="focus-loading"><Loading error={error} /></div>;
  if (st === null) {
    return (
      <div class="focus-empty card">
        <h1>Nenhuma sessão em andamento</h1>
        <p class="muted">Informe seu tempo no painel e clique em Começar.</p>
        <a class="btn primary" href="#/">Ir ao painel</a>
      </div>
    );
  }

  const blockSteps = st.plan.filter((p) => p.block === cur.block && p.step !== 'pausa');
  const blocks = [...new Set(st.plan.map((p) => p.block))];
  const blockPlanned = blockSteps.reduce((a, p) => a + p.minutes * 60, 0);
  const blockElapsed = blockSteps.reduce((a, p) => a + elapsedOf(st, p.index, now), 0);
  const sessionElapsed = (now - Date.parse(st.started_at)) / 1000;
  const hasMaterial = STUDY.includes(cur.step) && cur.material_id;
  const embedded = hasMaterial && cur.document_id;
  const pauseFor = st.paused && st.open_entry ? (now - Date.parse(st.open_entry.started_at)) / 1000 : 0;

  return (
    <div class="focus">
      <header class="focus-bar">
        <div class="focus-brand">
          <span class="brand-mini">Rumo</span>
          <span class="focus-folder">{st.folder_name}</span>
        </div>
        <ol class="steps" aria-label="Etapas da sessão">
          {st.plan.map((p) => {
            const state = p.index < st.current_step ? 'done' : p.index === st.current_step ? 'current' : 'todo';
            return (
              <li class={`step-pill ${state} sp-${p.step}`} aria-current={state === 'current' ? 'step' : undefined}>
                <span class="sr-only">{state === 'done' ? 'Concluída: ' : state === 'current' ? 'Atual: ' : ''}</span>
                {p.label} <span class="num">{p.minutes}′</span>
              </li>
            );
          })}
        </ol>
        <div class="focus-meta">
          <span class="small">
            Bloco {blocks.indexOf(cur.block) + 1}/{blocks.length}
            {cur.step !== 'pausa' && <> · <span class="num">{clock(blockPlanned - blockElapsed)}</span></>}
          </span>
          <span class="small dim">Sessão <span class="num">{clock(sessionElapsed)}</span></span>
          <button class="btn dark" onClick={() => setDialog('finish')}>Encerrar</button>
        </div>
      </header>

      <div class={`step-strip${remaining <= 0 ? ' over' : ''}`}>
        <div class="step-info">
          <span class="step-name">{cur.label}{cur.quick && ' rápidas'}</span>
          <span class="muted small">
            {cur.title || cur.subject || ''}
            {cur.title && cur.subject && <> · {cur.subject}</>}
          </span>
        </div>
        <div class="timer" role="timer" aria-live="off" aria-label={`Tempo restante da etapa: ${clock(remaining)}`}>
          <span class="num timer-big">{clock(remaining)}</span>
          <span class="small muted">
            {remaining <= 0 ? 'tempo da etapa esgotado' : `de ${cur.minutes} min`}
          </span>
        </div>
        <div class="step-actions">
          {cur.step !== 'pausa' && (
            st.paused
              ? <button class="btn" disabled={busy} onClick={() => act('resume')}>Retomar</button>
              : <button class="btn" disabled={busy} onClick={() => act('pause')}>Pausar</button>
          )}
          {cur.step === 'pausa' ? (
            <button class="btn primary" disabled={busy} onClick={() => act('next', { ended_early: remaining > 0, choice: 'adiantar' })}>
              {remaining > 0 ? 'Voltar antes' : 'Voltar a estudar'}
            </button>
          ) : remaining > 60 ? (
            <button class="btn primary" disabled={busy} onClick={() => setDialog('early')}>Terminei antes</button>
          ) : (
            <button class="btn primary" disabled={busy} onClick={() => (hasMaterial ? setDialog('timeup') : act('next', {}))}>
              Próxima etapa →
            </button>
          )}
        </div>
      </div>

      <ErrorMsg error={error} />

      <div class={`focus-body${embedded ? ' with-reader' : ''}`}>
        {st.paused && (
          <div class="paused-overlay" role="status">
            <p class="paused-title">Pausado</p>
            <p class="num paused-time">{clock(pauseFor)}</p>
            <button class="btn primary big" disabled={busy} onClick={() => act('resume')}>Retomar</button>
          </div>
        )}
        {embedded ? (
          <Suspense fallback={<p class="muted pad">Abrindo PDF…</p>}>
            <Leitor
              key={`${cur.document_id}-${st.current_step}`}
              id={cur.document_id}
              embedded
              query={{ m: cur.material_id, p: cur.material?.resume_page || cur.page_start || undefined }}
              onPage={(n) => { page.current = n; }}
            />
          </Suspense>
        ) : (
          <StepContent st={st} cur={cur} remaining={remaining} />
        )}
      </div>

      {dialog === 'early' && (
        <EarlyDialog
          cur={cur} elapsed={elapsed} remaining={remaining} page={page.current} busy={busy}
          onCancel={() => setDialog(null)}
          onConfirm={(data) => act('next', { ended_early: true, ...data })}
        />
      )}
      {dialog === 'timeup' && (
        <TimeUpDialog
          cur={cur} page={page.current} busy={busy}
          onExtend={() => act('extend', { minutes: 10 })}
          onNext={(data) => act('next', data)}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === 'finish' && (
        <Modal title="Encerrar a sessão?" onClose={() => setDialog(null)}>
          <p>O tempo cronometrado até aqui fica registrado.{hasMaterial && page.current ? ` O material fica marcado na página ${page.current}.` : ''}</p>
          <div class="actions">
            <button class="btn ghost" onClick={() => setDialog(null)}>Continuar estudando</button>
            <button class="btn primary" disabled={busy} onClick={() => act('finish', hasMaterial && page.current ? { resume_page: page.current } : {})}>
              Encerrar
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}

// ---------- conteúdo das etapas sem PDF ----------

// Trecho estudado mais recente da sessão (para gerar questões dele): o último PDF lido até a etapa atual.
function studiedSource(st) {
  for (let i = st.current_step; i >= 0; i--) {
    const m = st.plan[i]?.material;
    if (m?.document_id) {
      const from = m.page_start || 1;
      const to = Math.max(from, m.resume_page || m.page_end || from);
      return { documentId: m.document_id, from: Math.max(from, to - 9), to };
    }
  }
  return null;
}

function StepContent({ st, cur, remaining }) {
  const m = cur.material;
  const link = (cur.url || m?.url) && (
    <a class="btn primary" href={cur.url || m.url} target="_blank" rel="noopener noreferrer">
      {KIND_LINK[cur.kind || m?.kind] || 'Abrir'} ↗
    </a>
  );
  const subject = cur.subject ? <strong>{cur.subject}</strong> : 'o assunto do bloco';

  switch (cur.step) {
    case 'pausa':
      return (
        <div class="step-card calm">
          <h1>Pausa</h1>
          <p>Levante, beba água, olhe para longe da tela. {remaining > 0 ? 'Volte quando o cronômetro zerar.' : 'Hora de voltar.'}</p>
        </div>
      );
    case 'revisao':
      return (
        <div class="step-card">
          <h1>Revisão</h1>
          <p>Responda os flashcards vencidos desta pasta (1, 7 e 30 dias). Depois, se sobrar tempo, releia os destaques recentes.</p>
          <ReviewDeck folderId={st.folder_id} compact />
          <h2 class="h3">Destaques recentes</h2>
          <RecentAnnotations sessionId={st.id} />
        </div>
      );
    case 'teoria':
      return (
        <div class="step-card">
          <h1>Teoria{cur.title ? `: ${cur.title}` : ''}</h1>
          {cur.material_id ? (
            <>
              <p>Estude {subject}{cur.page_start ? `, a partir da página ${m?.resume_page || cur.page_start}` : ''}.</p>
              {link || <p class="muted">Este material não tem PDF nem link. Vincule um PDF na pasta para ler dentro do app.</p>}
            </>
          ) : (
            <p>A fila desta pasta está vazia. Estude {subject} livremente ou <a href={`#/pastas/${st.folder_id}`} target="_blank" rel="noopener">adicione materiais à fila</a>.</p>
          )}
        </div>
      );
    case 'lei_seca':
      return (
        <div class="step-card">
          <h1>Lei seca</h1>
          <p>Leia os artigos de lei de {subject}. Leitura ativa: sublinhe prazos, exceções e palavras como “salvo”, “vedado”, “exclusivamente”.</p>
          {link}
        </div>
      );
    case 'questoes':
      return (
        <div class="step-card">
          <h1>{cur.quick ? '3 questões rápidas' : 'Questões'}</h1>
          <p>
            {cur.quick ? 'Confira se o trecho ficou: resolva 3 questões rápidas sobre ' : 'Resolva questões de '}
            {subject}. O cronômetro grande é o do bloco; cada questão tem o seu, com a sua média.
          </p>
          {link}
          <QuestionBlock
            sessionId={st.id}
            folderId={st.folder_id}
            subjectId={cur.subject_id}
            subjectName={cur.subject}
            count={cur.quick ? 3 : 20}
            board={st.folder_board}
            source={studiedSource(st)}
          />
        </div>
      );
    case 'correcao':
      return (
        <div class="step-card">
          <h1>Correção</h1>
          <p>Revise os erros do bloco. Para cada um, confirme o motivo: <strong>não sabia</strong>, <strong>confundi</strong> ou <strong>falta de atenção</strong>, e volte ao trecho da teoria correspondente.</p>
          <SessionCorrection sessionId={st.id} />
          <p class="small muted">Questões resolvidas fora do app? Registre o motivo dos erros no seu caderno; as do app já estão em <a href="#/questoes/erros" target="_blank" rel="noopener">Caderno de erros ↗</a>.</p>
        </div>
      );
    case 'consolidar':
      return (
        <div class="step-card">
          <h1>Consolidar</h1>
          <p>Use o saldo para fixar o que acabou de estudar: transforme os destaques mais importantes desta sessão em flashcards.</p>
          <RecentAnnotations sessionId={st.id} scope="session" cards />
        </div>
      );
    default:
      return null;
  }
}

function RecentAnnotations({ sessionId, scope, cards = false }) {
  const [list, setList] = useState(null);
  const [editing, setEditing] = useState(null);
  useEffect(() => {
    api.get(`/sessions/${sessionId}/annotations${scope ? `?scope=${scope}` : ''}`).then(setList, () => setList([]));
  }, [sessionId, scope]);
  if (!list) return <p class="muted">Carregando…</p>;
  if (!list.length) return <p class="muted">{scope === 'session' ? 'Nenhum destaque nesta sessão.' : 'Ainda não há destaques nesta pasta.'}</p>;
  return (
    <ul class="recent-anns">
      {list.map((a) => (
        <li>
          <span class={`swatch c-${a.color || 'none'}`} aria-hidden="true" />
          <div class="grow">
            {a.quote && <p class="ann-quote">“{a.quote}”</p>}
            {a.body && <p class="ann-body">{a.body}</p>}
            <a class="small" href={`#/pdfs/${a.document_id}?a=${a.id}`} target="_blank" rel="noopener">
              {a.document_title}, p. {a.page} ↗
            </a>
            {cards && editing !== a.id && (
              a.flashcard_count > 0 ? (
                <p class="small ok-text">✓ {a.flashcard_count} flashcard{a.flashcard_count > 1 ? 's' : ''}{' '}
                  <button class="link-btn" onClick={() => setEditing(a.id)}>criar outro</button></p>
              ) : (
                <p><button class="btn" onClick={() => setEditing(a.id)}>Gerar flashcard</button></p>
              )
            )}
            {editing === a.id && (
              <FlashcardEditor
                quote={a.quote || a.body || ''}
                subjectId={a.subject_id}
                annotationId={a.id}
                onCancel={() => setEditing(null)}
                onSaved={() => {
                  setList((l) => l.map((x) => (x.id === a.id ? { ...x, flashcard_count: (x.flashcard_count || 0) + 1 } : x)));
                  setEditing(null);
                }}
              />
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}

// ---------- diálogos ----------

function MaterialChoice({ cur, page, value, onChange }) {
  return (
    <fieldset class="choice">
      <legend>E o material “{cur.title}”?</legend>
      <label class="inline">
        <input type="radio" name="mat" checked={value === 'done'} onChange={() => onChange('done')} />
        <span>Concluí o material</span>
      </label>
      <label class="inline">
        <input type="radio" name="mat" checked={value === 'stop'} onChange={() => onChange('stop')} />
        <span>Parei {page ? `na página ${page}` : 'no meio'} — volto daqui na próxima sessão</span>
      </label>
      {!cur.finishes_material && <p class="muted small">Este trecho do plano não fechava o material.</p>}
    </fieldset>
  );
}

const materialPayload = (choice, page) =>
  choice === 'done' ? { material_done: true } : page ? { resume_page: page } : {};

function EarlyDialog({ cur, elapsed, remaining, page, busy, onCancel, onConfirm }) {
  const saldo = Math.floor(remaining / 60);
  const hasMaterial = STUDY.includes(cur.step) && cur.material_id;
  const [mat, setMat] = useState(cur.finishes_material || !page ? 'done' : 'stop');
  const quick = STUDY.includes(cur.step) && elapsed < (cur.minutes * 60) / 2;
  const options = [
    ['consolidar', 'Consolidar', 'Revisar os destaques desta sessão e transformá-los em perguntas.'],
    ['adiantar', 'Adiantar a próxima etapa', 'Começar já a etapa seguinte.'],
    ...(saldo >= 20 ? [['proximo_fila', 'Puxar o próximo da fila', `Mais ${saldo} min de teoria com o próximo material.`]] : []),
    ...(quick ? [['questoes_rapidas', '3 questões rápidas do trecho', 'Terminou em menos da metade do tempo: confira se ficou.']] : []),
  ];
  const [choice, setChoice] = useState(quick ? 'questoes_rapidas' : 'consolidar');

  return (
    <Modal title="Terminei antes" onClose={onCancel}>
      <p>Você usou <strong class="num">{clock(elapsed)}</strong> de {cur.minutes} min. Saldo: <strong class="num">{saldo} min</strong>.</p>
      {hasMaterial && <MaterialChoice cur={cur} page={page} value={mat} onChange={setMat} />}
      <fieldset class="choice">
        <legend>O que fazer com o saldo?</legend>
        {options.map(([k, t, d]) => (
          <label class="option">
            <input type="radio" name="saldo" checked={choice === k} onChange={() => setChoice(k)} />
            <span><strong>{t}</strong><span class="muted small">{d}</span></span>
          </label>
        ))}
      </fieldset>
      <div class="actions">
        <button class="btn ghost" onClick={onCancel}>Voltar</button>
        <button class="btn primary" disabled={busy}
          onClick={() => onConfirm({ choice, ...(hasMaterial ? materialPayload(mat, page) : {}) })}>
          Confirmar
        </button>
      </div>
    </Modal>
  );
}

function TimeUpDialog({ cur, page, busy, onExtend, onNext, onClose }) {
  const hasMaterial = STUDY.includes(cur.step) && cur.material_id;
  if (!hasMaterial) {
    return (
      <Modal title={`Tempo de ${cur.label.toLowerCase()} acabou`} onClose={onClose}>
        <p>O cronômetro é um guia: você pode estender ou seguir.</p>
        <div class="actions">
          <button class="btn" disabled={busy} onClick={onExtend}>+10 min</button>
          <button class="btn primary" disabled={busy} onClick={() => onNext({})}>Próxima etapa →</button>
        </div>
      </Modal>
    );
  }
  return (
    <Modal title="O tempo acabou. E o material?" onClose={onClose}>
      <p>“{cur.title}”{page ? ` — você está na página ${page}.` : ''}</p>
      <div class="actions stack">
        <button class="btn" disabled={busy} onClick={onExtend}>+10 min</button>
        <button class="btn" disabled={busy} onClick={() => onNext(page ? { resume_page: page } : {})}>
          Parar aqui{page ? ` (p. ${page})` : ''}
        </button>
        <button class="btn primary" disabled={busy} onClick={() => onNext({ material_done: true })}>Concluí o material</button>
      </div>
      <p class="muted small">Ao parar, o material volta ao topo da fila e a próxima sessão abre nessa página.</p>
    </Modal>
  );
}
