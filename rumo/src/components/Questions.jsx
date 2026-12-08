import { useEffect, useRef, useState } from 'preact/hooks';
import { api } from '../api.js';
import { clock, localDate } from '../session.js';
import { fmtDate } from '../format.js';
import { ErrorMsg, Field, useResource } from './ui.jsx';

export const letter = (i) => String.fromCharCode(65 + i);
export const REASONS = [
  ['nao_sabia', 'Não sabia'],
  ['confundi', 'Confundi'],
  ['atencao', 'Falta de atenção'],
];
export const REASON_LABEL = Object.fromEntries(REASONS);
const STAGE_TEXT = ['volta amanhã', 'volta em 7 dias', 'volta em 30 dias', 'dominada'];

const subjectText = (q) => (q.discipline ? `${q.discipline} — ${q.subject_name}` : '');

// ---------- motivo do erro ----------

export function ReasonChips({ answerId, value, onChange }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  async function pick(r) {
    setBusy(true);
    setError(null);
    try {
      await api.patch(`/questions/answers/${answerId}`, { error_reason: r });
      onChange?.(r);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div class="reason-chips" role="group" aria-label="Motivo do erro">
      {REASONS.map(([k, label]) => (
        <button type="button" class={`chip${value === k ? ' on' : ''}`} aria-pressed={value === k} disabled={busy} onClick={() => pick(k)}>
          {label}
        </button>
      ))}
      <ErrorMsg error={error} />
    </div>
  );
}

// ---------- uma questão ----------

// Responde uma questão: cronômetro da questão (com a média do usuário), alternativa, correção e motivo do erro.
export function QuestionCard({ q, sessionId, reviewId, avgSeconds, onAnswered, onNext, nextLabel = 'Próxima questão', position }) {
  const [chosen, setChosen] = useState(null);
  const [result, setResult] = useState(null);
  const [reason, setReason] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const started = useRef(Date.now());
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    if (result) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [result]);

  const seconds = Math.round(((result?.at || now) - started.current) / 1000);
  const slow = avgSeconds && seconds > avgSeconds * 1.5;

  async function submit(e) {
    e.preventDefault();
    if (chosen == null || result) return;
    setBusy(true);
    setError(null);
    try {
      const r = await api.post(`/questions/${q.id}/answer`, {
        chosen, seconds, session_id: sessionId || null, review_id: reviewId || null, today: localDate(),
      });
      setResult({ ...r, at: Date.now() });
      onAnswered?.(r);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  const optClass = (i) => {
    if (!result) return chosen === i ? 'opt on' : 'opt';
    if (i === result.answer) return 'opt right';
    if (i === chosen) return 'opt wrong';
    return 'opt';
  };

  return (
    <form class="question" onSubmit={submit}>
      <div class="q-meta small muted">
        {position && <span>{position}</span>}
        <span>{[subjectText(q), q.board].filter(Boolean).join(' · ')}</span>
        <span class={`q-timer num${slow ? ' slow' : ''}`} aria-label={`Tempo nesta questão: ${clock(seconds)}`}>
          {clock(seconds)}{avgSeconds ? <span class="muted"> · sua média {clock(avgSeconds)}</span> : null}
        </span>
      </div>
      {(q.negative_command || q.source === 'ai') && (
        <div class="q-badges">
          {q.negative_command && <span class="badge warn">Comando negativo</span>}
          {q.source === 'ai' && <span class="badge">IA</span>}
        </div>
      )}
      <p class="q-statement">{q.statement}</p>
      <fieldset class="options" disabled={!!result || busy}>
        <legend class="sr-only">Alternativas</legend>
        {q.options.map((o, i) => (
          <label class={optClass(i)}>
            <input type="radio" name={`q-${q.id}`} checked={chosen === i} onChange={() => setChosen(i)} />
            <span class="opt-letter" aria-hidden="true">{letter(i)}</span>
            <span class="grow">{o}</span>
            {result && i === result.answer && <span class="sr-only"> (correta)</span>}
            {result && i === chosen && i !== result.answer && <span class="sr-only"> (sua resposta)</span>}
          </label>
        ))}
      </fieldset>
      <ErrorMsg error={error} />

      {!result ? (
        <div class="actions">
          <button type="submit" class="btn primary" disabled={chosen == null || busy}>Responder</button>
        </div>
      ) : (
        <div class={`q-result ${result.correct ? 'ok' : 'miss'}`} role="status">
          <p><strong>{result.correct ? 'Acertou.' : `Errou. A correta é a ${letter(result.answer)}.`}</strong>
            {result.review && <span class="muted"> Revisão: {STAGE_TEXT[result.review.stage]}{result.review.stage < 3 ? ` (${fmtDate(result.review.due_date)})` : ''}.</span>}
          </p>
          {result.explanation && <p class="q-expl">{result.explanation}</p>}
          {!result.correct && (
            <>
              <p class="small"><strong>Por que errou?</strong> O motivo vai para o caderno de erros.</p>
              <ReasonChips answerId={result.answer_id} value={reason} onChange={setReason} />
            </>
          )}
          <div class="actions">
            {result.document_id && (
              <a class="btn ghost" href={`#/pdfs/${result.document_id}${result.page ? `?p=${result.page}` : ''}`} target="_blank" rel="noopener">
                Voltar ao trecho{result.page ? ` (p. ${result.page})` : ''} ↗
              </a>
            )}
            {onNext && (
              <button type="button" class="btn primary" disabled={!result.correct && !reason} onClick={onNext}
                title={!result.correct && !reason ? 'Escolha o motivo do erro' : undefined}>
                {nextLabel}
              </button>
            )}
          </div>
        </div>
      )}
    </form>
  );
}

// ---------- edição ----------

const blank = (subjectId = '', board = '') => ({
  subject_id: subjectId, board, statement: '', options: ['', '', '', '', ''], answer: 0, explanation: '', negative_command: false,
});

function SubjectSelect({ subjects, value, onChange }) {
  return (
    <Field label="Assunto">
      <select required value={value || ''} onChange={(e) => onChange(e.currentTarget.value)}>
        <option value="" disabled>Escolha o assunto</option>
        {subjects.map((s) => <option value={s.id}>{s.discipline} — {s.name}</option>)}
      </select>
    </Field>
  );
}

export function QuestionFields({ value: v, onChange, idPrefix }) {
  const set = (patch) => onChange({ ...v, ...patch });
  const setOpt = (i, text) => set({ options: v.options.map((o, j) => (j === i ? text : o)) });
  const removeOpt = (i) => set({
    options: v.options.filter((_, j) => j !== i),
    answer: v.answer === i ? 0 : v.answer > i ? v.answer - 1 : v.answer,
  });
  return (
    <div class="q-fields">
      <Field label="Enunciado">
        <textarea rows={3} required maxLength={6000} value={v.statement} onInput={(e) => set({ statement: e.currentTarget.value })} />
      </Field>
      <fieldset class="opt-edit">
        <legend class="field-label">Alternativas (marque a correta)</legend>
        {v.options.map((o, i) => (
          <div class="opt-row">
            <input type="radio" name={`${idPrefix}-ans`} checked={v.answer === i} onChange={() => set({ answer: i })}
              aria-label={`Alternativa ${letter(i)} é a correta`} />
            <span class="opt-letter" aria-hidden="true">{letter(i)}</span>
            <input class="grow" required maxLength={2000} value={o} aria-label={`Alternativa ${letter(i)}`}
              onInput={(e) => setOpt(i, e.currentTarget.value)} />
            {v.options.length > 2 && (
              <button type="button" class="btn ghost icon" aria-label={`Remover alternativa ${letter(i)}`} onClick={() => removeOpt(i)}>×</button>
            )}
          </div>
        ))}
        {v.options.length < 6 && (
          <button type="button" class="link-btn small" onClick={() => set({ options: [...v.options, ''] })}>+ alternativa</button>
        )}
      </fieldset>
      <Field label="Explicação (opcional)">
        <textarea rows={2} maxLength={6000} value={v.explanation || ''} onInput={(e) => set({ explanation: e.currentTarget.value })} />
      </Field>
      <label class="check">
        <input type="checkbox" checked={!!v.negative_command} onChange={(e) => set({ negative_command: e.currentTarget.checked })} />
        Comando negativo (“incorreta”, “exceto”)
      </label>
    </div>
  );
}

// Cadastro/edição manual.
export function QuestionForm({ initial, subjectId, board, documentId, page, onSaved, onCancel }) {
  const [subjects] = useResource('/subjects');
  const [v, setV] = useState(() => (initial ? { ...initial } : blank(subjectId, board)));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  async function save(e) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const data = { ...v, document_id: initial?.document_id ?? documentId ?? null, page: initial?.page ?? page ?? null };
      const q = initial?.id ? await api.patch(`/questions/${initial.id}`, data) : await api.post('/questions', data);
      onSaved?.(q);
    } catch (err) {
      setError(err);
      setSaving(false);
    }
  }

  return (
    <form class="q-form" onSubmit={save} aria-label={initial?.id ? 'Editar questão' : 'Nova questão'}>
      <div class="row-2">
        {subjects && <SubjectSelect subjects={subjects} value={v.subject_id} onChange={(id) => setV({ ...v, subject_id: id })} />}
        <Field label="Banca (opcional)">
          <input maxLength={100} value={v.board || ''} onInput={(e) => setV({ ...v, board: e.currentTarget.value })} />
        </Field>
      </div>
      <QuestionFields value={v} onChange={setV} idPrefix={initial?.id || 'nova'} />
      <ErrorMsg error={error} />
      <div class="actions">
        {onCancel && <button type="button" class="btn ghost" onClick={onCancel}>Cancelar</button>}
        <button type="submit" class="btn primary" disabled={saving}>{saving ? 'Salvando…' : 'Salvar questão'}</button>
      </div>
    </form>
  );
}

// ---------- geração pela IA ----------

// Gera 3–5 questões a partir de páginas de um PDF. O texto é extraído aqui; a IA devolve rascunhos
// que o usuário revisa antes de salvar. `pdf` (opcional) é o documento já aberto no leitor.
export function QuestionGenerator({ documentId, pdf, numPages, from = 1, to, subjectId, board, onSaved, onCancel }) {
  const [subjects] = useResource('/subjects');
  const [cfg, setCfg] = useState({ from, to: to || from, count: 3, subject_id: subjectId || '', board: board || '' });
  const [drafts, setDrafts] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const last = numPages || 9999;

  async function generate(e) {
    e.preventDefault();
    setError(null);
    const a = Math.max(1, Math.min(cfg.from, last));
    const b = Math.max(a, Math.min(cfg.to, last, a + 9));
    setBusy(true);
    try {
      let text;
      if (pdf) {
        const { pagesText } = await import('../pdf/text.js');
        text = await pagesText(pdf, a, b);
      } else {
        const { documentText } = await import('../pdf/text.js');
        text = (await documentText(documentId, a, b)).text;
      }
      if (text.replace(/\s/g, '').length < 150) {
        throw new Error('Estas páginas quase não têm texto selecionável (PDF escaneado?). Escolha outras páginas.');
      }
      const list = await api.post('/questions/generate', { text, count: cfg.count, subject_id: cfg.subject_id || null, board: cfg.board || null });
      setCfg({ ...cfg, from: a, to: b });
      setDrafts(list.map((q) => ({ ...q, include: true })));
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const items = drafts.filter((d) => d.include).map(({ include, ...d }) => ({ ...d, source: 'ai' }));
      const created = await api.post('/questions', {
        items, subject_id: cfg.subject_id, board: cfg.board || null, document_id: documentId, page: cfg.from,
      });
      onSaved?.(created);
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  }

  if (drafts) {
    const n = drafts.filter((d) => d.include).length;
    return (
      <div class="q-gen">
        <p class="small muted"><span class="badge">IA</span> Rascunhos das páginas {cfg.from}–{cfg.to}. Confira gabarito e alternativas antes de salvar.</p>
        <ol class="drafts">
          {drafts.map((d, i) => (
            <li class={d.include ? '' : 'excluded'}>
              <label class="check">
                <input type="checkbox" checked={d.include} onChange={(e) => setDrafts(drafts.map((x, j) => (j === i ? { ...x, include: e.currentTarget.checked } : x)))} />
                Incluir a questão {i + 1}
              </label>
              {d.include && (
                <QuestionFields value={d} idPrefix={`draft-${i}`} onChange={(nv) => setDrafts(drafts.map((x, j) => (j === i ? nv : x)))} />
              )}
            </li>
          ))}
        </ol>
        <ErrorMsg error={error} />
        <div class="actions">
          <button type="button" class="btn ghost" onClick={() => setDrafts(null)}>Gerar de novo</button>
          {onCancel && <button type="button" class="btn ghost" onClick={onCancel}>Cancelar</button>}
          <button type="button" class="btn primary" disabled={!n || busy || !cfg.subject_id} onClick={save}>
            {busy ? 'Salvando…' : `Salvar ${n} ${n === 1 ? 'questão' : 'questões'}`}
          </button>
        </div>
      </div>
    );
  }

  const set = (k) => (e) => setCfg({ ...cfg, [k]: e.currentTarget.type === 'number' || k === 'count' ? Number(e.currentTarget.value) : e.currentTarget.value });
  return (
    <form class="q-gen" onSubmit={generate}>
      <div class="row-3">
        <Field label="Da página"><input type="number" min={1} max={last} required value={cfg.from} onInput={set('from')} /></Field>
        <Field label="Até a página" hint="máx. 10 páginas"><input type="number" min={1} max={last} required value={cfg.to} onInput={set('to')} /></Field>
        <Field label="Quantidade">
          <select value={cfg.count} onChange={set('count')}>{[3, 4, 5].map((n) => <option value={n}>{n}</option>)}</select>
        </Field>
      </div>
      <div class="row-2">
        {subjects && <SubjectSelect subjects={subjects} value={cfg.subject_id} onChange={(id) => setCfg({ ...cfg, subject_id: id })} />}
        <Field label="Banca (opcional)"><input maxLength={100} value={cfg.board} onInput={set('board')} /></Field>
      </div>
      <ErrorMsg error={error} />
      {busy && <p class="muted small" role="status">Lendo as páginas e pedindo as questões à IA…</p>}
      <div class="actions">
        {onCancel && <button type="button" class="btn ghost" onClick={onCancel}>Cancelar</button>}
        <button type="submit" class="btn primary" disabled={busy || !cfg.subject_id}>{busy ? 'Gerando…' : 'Gerar questões'}</button>
      </div>
    </form>
  );
}

// ---------- bloco de questões (sessão ou prática livre) ----------

// source: { documentId, from, to } para gerar do trecho estudado quando não houver questões.
export function QuestionBlock({ sessionId, folderId, subjectId, subjectName, count = 10, source, board, onTally }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [i, setI] = useState(0);
  const [tally, setTally] = useState({ ok: 0, miss: 0 });
  const [mode, setMode] = useState(null); // gerar | cadastrar
  const [round, setRound] = useState(0);

  useEffect(() => {
    const p = new URLSearchParams({ count: String(count) });
    if (subjectId) p.set('subject_id', subjectId);
    if (folderId) p.set('folder_id', folderId);
    if (sessionId) p.set('session_id', sessionId);
    setData(null);
    api.get(`/questions/next?${p}`).then((d) => { setData(d); setI(0); }, setError);
  }, [sessionId, folderId, subjectId, count, round]);

  const reload = () => { setMode(null); setRound((r) => r + 1); };

  if (error) return <ErrorMsg error={error} />;
  if (!data) return <p class="muted">Carregando questões…</p>;

  const adders = (
    <>
      {mode === 'gerar' && source?.documentId && (
        <section class="card inset">
          <h2 class="h3">Gerar questões do trecho com a IA</h2>
          <QuestionGenerator documentId={source.documentId} from={source.from} to={source.to} subjectId={subjectId} board={board}
            onSaved={reload} onCancel={() => setMode(null)} />
        </section>
      )}
      {mode === 'cadastrar' && (
        <section class="card inset">
          <h2 class="h3">Cadastrar questão</h2>
          <QuestionForm subjectId={subjectId} board={board} onSaved={reload} onCancel={() => setMode(null)} />
        </section>
      )}
      {!mode && (
        <div class="actions start">
          {source?.documentId && <button class="btn" onClick={() => setMode('gerar')}>Gerar do trecho com IA</button>}
          <button class="btn" onClick={() => setMode('cadastrar')}>Cadastrar questão</button>
        </div>
      )}
    </>
  );

  const list = data.questions;
  if (!list.length) {
    return (
      <div class="q-empty">
        <p>{tally.ok + tally.miss > 0 ? 'Acabaram as questões disponíveis.' : `Ainda não há questões${subjectName ? ` de ${subjectName}` : ''} no seu banco.`}</p>
        {adders}
      </div>
    );
  }

  if (i >= list.length) {
    const n = tally.ok + tally.miss;
    return (
      <div class="deck-done" role="status">
        <p><strong>Bloco concluído:</strong> {tally.ok} de {n} ({n ? Math.round((tally.ok / n) * 100) : 0}%).</p>
        {tally.miss > 0 && <p class="small">Os erros foram para o caderno e voltam para revisão amanhã.</p>}
        <div class="actions start">
          <button class="btn" onClick={reload}>Mais questões</button>
        </div>
        {adders}
      </div>
    );
  }

  const q = list[i];
  return (
    <div class="q-block">
      {data.scope === 'folder' && subjectName && i === 0 && (
        <p class="small muted">Sem questões de {subjectName}; mostrando questões dos outros assuntos da pasta.</p>
      )}
      <p class="small muted q-tally" aria-live="polite">{tally.ok} acerto(s) · {tally.miss} erro(s)</p>
      <QuestionCard
        key={q.id}
        q={q}
        position={`${i + 1} de ${list.length}`}
        sessionId={sessionId}
        avgSeconds={data.avg_seconds}
        onAnswered={(r) => {
          const t = r.correct ? { ...tally, ok: tally.ok + 1 } : { ...tally, miss: tally.miss + 1 };
          setTally(t);
          onTally?.(t);
        }}
        onNext={() => setI(i + 1)}
        nextLabel={i + 1 < list.length ? 'Próxima questão' : 'Ver resultado do bloco'}
      />
    </div>
  );
}

// ---------- correção da sessão ----------

export function SessionCorrection({ sessionId }) {
  const [list, error, , setList] = useResource(`/questions/answers/session/${sessionId}`);
  if (!list) return error ? <ErrorMsg error={error} /> : <p class="muted">Carregando…</p>;
  if (!list.length) return <p class="muted">Nenhuma questão respondida nesta sessão.</p>;
  const ok = list.filter((a) => a.correct).length;
  const wrong = list.filter((a) => !a.correct);
  return (
    <div class="correction">
      <p><strong class="num">{ok} de {list.length}</strong> ({Math.round((ok / list.length) * 100)}%) nesta sessão.
        {wrong.length > 0 ? ' Revise cada erro e confirme o motivo.' : ' Nenhum erro: aproveite para consolidar.'}</p>
      <ol class="err-list">
        {wrong.map((a) => (
          <li class="err-item">
            <p class="small muted">{subjectText(a)}</p>
            <p class="q-statement">{a.statement}</p>
            <p class="small">
              <span class="tag-wrong">Sua resposta: {letter(a.chosen)}) {a.options[a.chosen]}</span><br />
              <span class="tag-right">Correta: {letter(a.answer)}) {a.options[a.answer]}</span>
            </p>
            {a.explanation && <p class="q-expl">{a.explanation}</p>}
            <ReasonChips answerId={a.answer_id} value={a.error_reason}
              onChange={(r) => setList(list.map((x) => (x.answer_id === a.answer_id ? { ...x, error_reason: r } : x)))} />
            {a.document_id && (
              <a class="small" href={`#/pdfs/${a.document_id}${a.page ? `?p=${a.page}` : ''}`} target="_blank" rel="noopener">
                Voltar ao trecho: {a.document_title}{a.page ? `, p. ${a.page}` : ''} ↗
              </a>
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}
