import { useState } from 'preact/hooks';
import { go } from '../router.js';
import { fmtDate } from '../format.js';
import { localDate } from '../session.js';
import { Loading, useResource } from '../components/ui.jsx';
import { REASONS, REASON_LABEL, ReasonChips, letter } from '../components/Questions.jsx';
import { QuestoesNav, ScopeFilter } from './Questoes.jsx';

const qs = (o) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(o)) if (v) p.set(k, v);
  const s = p.toString();
  return s ? `?${s}` : '';
};

function reviewText(e, today) {
  if (e.stage == null) return null;
  if (e.stage >= 3) return 'Dominada (passou nas 3 revisões)';
  if (e.due_date <= today) return 'Revisão vencida';
  return `Próxima revisão: ${fmtDate(e.due_date)}`;
}

export function Erros({ query }) {
  const folderId = query.pasta || '';
  const subjectId = query.assunto || '';
  const [list, error, , setList] = useResource(`/errors${qs({ folder_id: folderId, subject_id: subjectId })}`);
  const [reason, setReason] = useState('all');
  const [showDone, setShowDone] = useState(false);
  const [open, setOpen] = useState(null);
  const today = localDate();

  const head = (
    <>
      <div class="page-head">
        <div>
          <h1>Caderno de erros</h1>
          <p class="muted">Cada questão errada fica aqui com o motivo. Ela volta para revisão em 1, 7 e 30 dias; errou de novo, recomeça.</p>
        </div>
        <a class="btn primary" href="#/revisoes">Revisar vencidos</a>
      </div>
      <QuestoesNav current="erros" />
      <ScopeFilter folderId={folderId} subjectId={subjectId}
        onChange={(f) => go(`/questoes/erros${qs({ pasta: f.folderId, assunto: f.subjectId })}`)} />
    </>
  );
  if (!list) return <>{head}<Loading error={error} /></>;

  const active = list.filter((e) => showDone || e.stage == null || e.stage < 3);
  const count = (k) => active.filter((e) => (k === 'none' ? !e.error_reason : e.error_reason === k)).length;
  const shown = active.filter((e) => reason === 'all' || (reason === 'none' ? !e.error_reason : e.error_reason === reason));
  const done = list.length - list.filter((e) => e.stage == null || e.stage < 3).length;

  return (
    <>
      {head}
      {list.length === 0 ? (
        <section class="card empty"><p>Nenhum erro registrado{folderId || subjectId ? ' neste filtro' : ''}. Bom sinal — ou hora de resolver questões.</p></section>
      ) : (
        <>
          <div class="chips" role="group" aria-label="Filtrar por motivo">
            {[['all', 'Todos', active.length], ...REASONS.map(([k, l]) => [k, l, count(k)]), ['none', 'Sem motivo', count('none')]].map(([k, l, n]) => (
              <button class={`chip${reason === k ? ' on' : ''}`} aria-pressed={reason === k} onClick={() => setReason(k)}>
                {l} <span class="chip-n">{n}</span>
              </button>
            ))}
            {done > 0 && (
              <label class="check small">
                <input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.currentTarget.checked)} /> Mostrar dominadas ({done})
              </label>
            )}
          </div>
          <ol class="err-list">
            {shown.map((e) => (
              <li class="card err-item">
                <div class="q-meta small muted">
                  <span>{e.discipline} — {e.subject_name}{e.board ? ` · ${e.board}` : ''}</span>
                  <span>errou {e.wrong} de {e.attempts} · {new Date(e.wrong_at.replace(' ', 'T') + 'Z').toLocaleDateString('pt-BR')}</span>
                </div>
                <p class="q-statement clamp">{e.statement}</p>
                <p class="small">
                  <span class="tag-wrong">Marcou {letter(e.chosen)}) {e.options[e.chosen]}</span><br />
                  <span class="tag-right">Correta {letter(e.answer)}) {e.options[e.answer]}</span>
                </p>
                {e.explanation && (
                  open === e.id ? <p class="q-expl">{e.explanation}</p> : (
                    <button class="link-btn small" onClick={() => setOpen(e.id)}>Ver explicação</button>
                  )
                )}
                <ReasonChips answerId={e.answer_id} value={e.error_reason}
                  onChange={(r) => setList(list.map((x) => (x.id === e.id ? { ...x, error_reason: r } : x)))} />
                <p class="small muted">
                  {reviewText(e, today)}
                  {e.document_id && (
                    <> · <a href={`#/pdfs/${e.document_id}${e.page ? `?p=${e.page}` : ''}`}>Voltar ao trecho{e.page ? ` (p. ${e.page})` : ''}</a></>
                  )}
                </p>
              </li>
            ))}
          </ol>
          {!shown.length && <p class="muted">Nenhum erro com esse motivo.</p>}
          <p class="small muted">Motivos: {REASONS.map(([k]) => `${REASON_LABEL[k]} ${count(k)}`).join(' · ')}</p>
        </>
      )}
    </>
  );
}
