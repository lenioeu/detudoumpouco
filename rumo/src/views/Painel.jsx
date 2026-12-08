import { useResource, Loading } from '../components/ui.jsx';
import { localDate } from '../session.js';
import { CheckIn } from '../components/CheckIn.jsx';
import { daysUntil, fmtDate, fmtDur, STATUS_LABEL } from '../format.js';

function Countdown({ date }) {
  const d = daysUntil(date);
  if (d === null) return <span class="muted">Sem data de prova</span>;
  if (d < 0) return <span class="muted">Prova em {fmtDate(date)}</span>;
  return (
    <span class={d <= 30 ? 'urgent' : ''}>
      <strong class="num">{d}</strong> {d === 1 ? 'dia' : 'dias'} até a prova · {fmtDate(date)}
    </span>
  );
}

function ReviewsCard() {
  const [r] = useResource(`/reviews/summary?today=${localDate()}`);
  if (!r || !r.active) return null;
  return (
    <section class="card reviews-card" aria-labelledby="rev-h">
      <div>
        <h2 id="rev-h">Revisões</h2>
        <p>
          {r.due > 0 ? <><strong class="num">{r.due}</strong> flashcard(s) para revisar hoje</> : 'Nada vencido hoje'}
          <span class="muted"> · {r.next_7_days} nos próximos 7 dias · {r.active} em ciclo</span>
        </p>
      </div>
      {r.due > 0 && <a class="btn primary" href="#/revisoes">Revisar agora</a>}
    </section>
  );
}

export function Painel() {
  const [folders, error] = useResource('/folders');

  return (
    <>
      <div class="page-head">
        <div>
          <h1>Painel</h1>
        </div>
        <a class="btn primary" href="#/pastas/nova">Nova pasta</a>
      </div>

      {folders && folders.length > 0 && <CheckIn folders={folders} />}
      {folders && folders.length > 0 && <ReviewsCard />}

      {!folders ? (
        <Loading error={error} />
      ) : folders.length === 0 ? (
        <section class="card empty">
          <h2>Nenhuma pasta ainda</h2>
          <p>Crie uma pasta para cada concurso: nome, banca, data da prova e os assuntos do edital com peso.</p>
          <a class="btn primary" href="#/pastas/nova">Criar a primeira pasta</a>
        </section>
      ) : (
        <ul class="folder-grid" aria-label="Pastas">
          {folders.map((f) => (
            <li key={f.id}>
              <a class="card folder-card" href={`#/pastas/${f.id}`}>
                <span class="folder-name">{f.name}</span>
                <span class="muted">{[f.role, f.board].filter(Boolean).join(' · ') || 'Cargo e banca não informados'}</span>
                <Countdown date={f.exam_date} />
                <span class="folder-stats">
                  <span class="badge">{STATUS_LABEL[f.status]}</span>
                  <span>{f.discipline_count} matérias · {f.subject_count} assuntos</span>
                  <span>{f.pending_materials} na fila · {fmtDur(f.pending_est_display_seconds)}</span>
                </span>
              </a>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
