import { useState } from 'preact/hooks';
import { useResource, Loading } from '../components/ui.jsx';
import { ReviewDeck } from '../components/ReviewDeck.jsx';
import { localDate } from '../session.js';

export function Revisoes() {
  const [folders, error] = useResource('/folders');
  const [summary] = useResource(`/reviews/summary?today=${localDate()}`);
  const [folderId, setFolderId] = useState('');
  const [left, setLeft] = useState(null);

  if (!folders) return <Loading error={error} />;
  return (
    <>
      <div class="page-head">
        <div>
          <h1>Revisões</h1>
          <p class="muted">
            Flashcards voltam em 1, 7 e 30 dias. Errou? Volta amanhã e recomeça o ciclo.
            {summary && ` ${summary.next_7_days} nos próximos 7 dias · ${summary.active} em ciclo.`}
          </p>
        </div>
        {folders.length > 1 && (
          <label class="field inline">
            <span class="field-label">Pasta</span>
            <select value={folderId} onChange={(e) => setFolderId(e.currentTarget.value)}>
              <option value="">Todas</option>
              {folders.map((f) => <option value={f.id}>{f.name}</option>)}
            </select>
          </label>
        )}
      </div>
      <section class="card" aria-label={left != null ? `${left} revisão(ões) restante(s)` : 'Revisões'}>
        <ReviewDeck key={folderId} folderId={folderId || null} onCountChange={setLeft} />
      </section>
    </>
  );
}
