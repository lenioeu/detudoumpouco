import { useEffect, useState } from 'preact/hooks';
import { api } from '../api.js';
import { localDate } from '../session.js';
import { ErrorMsg } from './ui.jsx';
import { QuestionCard } from './Questions.jsx';

const STAGE_LABEL = ['1ª revisão (D+1)', '2ª revisão (D+7)', '3ª revisão (D+30)'];

// Baralho de revisões vencidas: frente → mostrar resposta → Acertei / Errei.
export function ReviewDeck({ folderId, onCountChange, compact = false }) {
  const [items, setItems] = useState(null);
  const [i, setI] = useState(0);
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [tally, setTally] = useState({ ok: 0, miss: 0 });

  useEffect(() => {
    const q = `today=${localDate()}${folderId ? `&folder_id=${folderId}` : ''}`;
    api.get(`/reviews/due?${q}`).then((list) => { setItems(list); onCountChange?.(list.length); }, setError);
  }, [folderId]);

  if (!items) return error ? <ErrorMsg error={error} /> : <p class="muted">Carregando revisões…</p>;
  if (items.length === 0) return <p class="muted">Nenhuma revisão vencida{folderId ? ' nesta pasta' : ''}.</p>;

  if (i >= items.length) {
    return (
      <div class="deck-done" role="status">
        <p><strong>Revisões do dia concluídas.</strong> {tally.ok} acerto(s), {tally.miss} erro(s).</p>
        <p class="muted small">Acertos seguem para o próximo intervalo; erros voltam amanhã.</p>
      </div>
    );
  }

  const it = items[i];
  const advance = () => {
    setShown(false);
    setI(i + 1);
    onCountChange?.(items.length - i - 1);
  };

  // Erro do caderno: responde a questão de novo; o resultado move a revisão.
  if (it.item_type === 'question') {
    return (
      <div class={`deck${compact ? ' compact' : ''}`}>
        <div class="deck-meta small muted">
          <span>{i + 1} de {items.length} · questão do caderno de erros</span>
          <span>{STAGE_LABEL[it.stage]}</span>
        </div>
        <QuestionCard
          key={it.review_id}
          q={{ ...it, id: it.question_id }}
          reviewId={it.review_id}
          onAnswered={(r) => setTally((t) => (r.correct ? { ...t, ok: t.ok + 1 } : { ...t, miss: t.miss + 1 }))}
          onNext={advance}
          nextLabel={i + 1 < items.length ? 'Próxima revisão' : 'Concluir'}
        />
      </div>
    );
  }

  async function grade(correct) {
    setBusy(true);
    setError(null);
    try {
      await api.post(`/reviews/${it.review_id}/answer`, { correct, today: localDate() });
      setTally((t) => (correct ? { ...t, ok: t.ok + 1 } : { ...t, miss: t.miss + 1 }));
      advance();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div class={`deck${compact ? ' compact' : ''}`}>
      <div class="deck-meta small muted">
        <span>{i + 1} de {items.length}</span>
        <span>{it.discipline ? `${it.discipline} — ${it.subject_name}` : 'Sem assunto'} · {STAGE_LABEL[it.stage]}</span>
      </div>
      <div class="flashcard" aria-live="polite">
        <p class="fc-front">{it.front}</p>
        {shown && <p class="fc-back">{it.back}</p>}
      </div>
      <div class="actions deck-actions">
        {it.document_id && (
          <a class="btn ghost" href={`#/pdfs/${it.document_id}?a=${it.annotation_id}`} target="_blank" rel="noopener">
            Ver trecho (p. {it.page}) ↗
          </a>
        )}
        {!shown ? (
          <button class="btn primary" onClick={() => setShown(true)} autoFocus>Mostrar resposta</button>
        ) : (
          <>
            <button class="btn danger-solid" disabled={busy} onClick={() => grade(false)}>Errei</button>
            <button class="btn ok-solid" disabled={busy} onClick={() => grade(true)}>Acertei</button>
          </>
        )}
      </div>
      <ErrorMsg error={error} />
    </div>
  );
}
