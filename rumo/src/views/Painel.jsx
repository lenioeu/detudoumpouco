import { useResource, Loading } from '../components/ui.jsx';
import { CheckIn } from '../components/CheckIn.jsx';
import { daysUntil, fmtDate, fmtDur, STATUS_LABEL } from '../format.js';
import { localDate } from '../session.js';

const DAY_SHORT = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);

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

function Meter({ value, max, label }) {
  const p = Math.min(100, pct(value, max));
  return (
    <span class="meter" role="img" aria-label={label}>
      <span style={{ width: `${p}%` }} />
    </span>
  );
}

// Horas reais da semana × rotina, por dia.
function WeekCard({ dash }) {
  const w = dash.week;
  const max = Math.max(1, ...w.days.map((d) => Math.max(d.seconds, d.target_seconds)));
  const diff = w.done_seconds - w.prev_done_seconds;
  return (
    <section class="card week-card" aria-labelledby="week-h">
      <div class="week-head">
        <div>
          <h2 id="week-h">Semana</h2>
          <p class="hero">
            <span class="num">{fmtDur(w.done_seconds)}</span>
            {w.target_seconds > 0 && <span class="muted"> de {fmtDur(w.target_seconds)}</span>}
          </p>
          {w.target_seconds > 0 && <Meter value={w.done_seconds} max={w.target_seconds} label={`${pct(w.done_seconds, w.target_seconds)}% da rotina da semana`} />}
        </div>
        <ul class="week-facts small">
          <li><strong class="num">{dash.streak}</strong> {dash.streak === 1 ? 'dia seguido' : 'dias seguidos'}</li>
          <li>
            {diff === 0 ? 'Igual à' : <><strong class="num">{diff > 0 ? '+' : '−'}{fmtDur(Math.abs(diff))}</strong> {diff > 0 ? 'acima da' : 'abaixo da'}</>}
            {' '}semana passada até hoje
          </li>
          {w.focus_ratio != null && <li><strong class="num">{Math.round(w.focus_ratio * 100)}%</strong> de foco líquido</li>}
        </ul>
      </div>
      <div class="days" role="list" aria-label="Horas por dia da semana">
        {w.days.map((d) => {
          const isToday = d.date === dash.today;
          const future = d.date > dash.today;
          return (
            <div role="listitem" class={`day${isToday ? ' today' : ''}${future ? ' future' : ''}`}
              aria-label={`${DAY_SHORT[d.weekday]} ${fmtDate(d.date).slice(0, 5)}: ${fmtDur(d.seconds)}${d.target_seconds ? ` de ${fmtDur(d.target_seconds)}` : ''}`}
              title={`${fmtDur(d.seconds)}${d.target_seconds ? ` de ${fmtDur(d.target_seconds)} na rotina` : ' (sem estudo na rotina)'}`}>
              <span class="day-val num">{d.seconds >= 60 ? fmtDur(d.seconds) : ''}</span>
              <span class="day-plot">
                {d.target_seconds > 0 && <span class="day-target" style={{ bottom: `${(d.target_seconds / max) * 100}%` }} />}
                {d.seconds > 0 && <span class="day-bar" style={{ height: `${Math.max(3, (d.seconds / max) * 100)}%` }} />}
              </span>
              <span class="day-name">{isToday ? 'Hoje' : DAY_SHORT[d.weekday]}</span>
            </div>
          );
        })}
      </div>
      <p class="small muted legend-note"><span class="tick" aria-hidden="true" /> meta da rotina no dia · <a href="#/ajustes">ajustar rotina</a></p>
      {dash.by_discipline.length > 0 && (
        <div class="disc">
          <h3 class="h3">Onde foi o tempo</h3>
          <ul class="disc-list">
            {dash.by_discipline.slice(0, 5).map((d) => (
              <li>
                <span class="grow">{d.discipline}</span>
                <Meter value={d.seconds} max={dash.by_discipline[0].seconds} label={`${d.discipline}: ${fmtDur(d.seconds)}`} />
                <span class="num">{fmtDur(d.seconds)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

function AccuracyCard({ dash }) {
  const { week, prev_week: prev, weak } = dash.accuracy;
  const p = pct(week.correct, week.answered);
  const pp = pct(prev.correct, prev.answered);
  return (
    <section class="card acc-card" aria-labelledby="acc-h">
      <h2 id="acc-h">Acerto</h2>
      {week.answered ? (
        <>
          <p class="hero"><span class="num">{p}%</span> <span class="muted small">em {week.answered} questões na semana</span></p>
          {prev.answered > 0 && <p class="small muted">Semana passada: {pp}% ({prev.answered} questões)</p>}
        </>
      ) : (
        <p class="muted">Nenhuma questão nesta semana.</p>
      )}
      {weak.length > 0 && (
        <>
          <h3 class="h3">Pontos fracos (30 dias)</h3>
          <ul class="weak">
            {weak.map((s) => (
              <li>
                <a href={`#/questoes/praticar?assunto=${s.subject_id}`}>{s.discipline} — {s.subject_name}</a>
                <span class="num small">{pct(s.correct, s.answered)}% · {s.answered}</span>
              </li>
            ))}
          </ul>
        </>
      )}
      <a class="btn" href="#/questoes/erros">Caderno de erros</a>
    </section>
  );
}

function ReviewsCard() {
  const [r] = useResource(`/reviews/summary?today=${localDate()}`);
  if (!r) return null;
  return (
    <section class="card reviews-card" aria-labelledby="rev-h">
      <h2 id="rev-h">Revisões</h2>
      <p class="hero">
        <span class="num">{r.due}</span> <span class="muted small">{r.due === 1 ? 'vencida hoje' : 'vencidas hoje'}</span>
      </p>
      <p class="small muted">{r.next_7_days} nos próximos 7 dias · {r.active} em ciclo</p>
      {r.due > 0 ? <a class="btn primary" href="#/revisoes">Revisar agora</a> : <a class="btn" href="#/revisoes">Ver revisões</a>}
    </section>
  );
}

function RecentSessions({ list }) {
  if (!list.length) return null;
  return (
    <section class="card" aria-labelledby="rs-h">
      <h2 id="rs-h">Últimas sessões</h2>
      <ul class="recent-sessions">
        {list.map((s) => (
          <li>
            <a href={`#/sessao/${s.id}/fim`}>
              <span class="grow">
                <strong>{s.folder_name}</strong>
                <span class="muted small"> · {new Date(s.started_at).toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit' })}</span>
              </span>
              <span class="small">{fmtDur(s.focus_seconds)} de foco</span>
              <span class="small muted">{s.answered ? `${pct(s.correct, s.answered)}% em ${s.answered} questões` : 'sem questões'}</span>
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function Painel() {
  const [folders, error] = useResource('/folders');
  const t = new Date();
  const [dash] = useResource(`/stats/dashboard?today=${localDate(t)}&offset=${t.getTimezoneOffset()}`);
  const fstats = Object.fromEntries((dash?.folders || []).map((f) => [f.id, f]));

  return (
    <>
      <div class="page-head">
        <div>
          <h1>Painel</h1>
          <p class="muted">{t.toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' })}</p>
        </div>
        <a class="btn primary" href="#/pastas/nova">Nova pasta</a>
      </div>

      {folders && folders.length > 0 && <CheckIn folders={folders} />}

      {folders && folders.length > 0 && dash && (
        <div class="dash-grid">
          <WeekCard dash={dash} />
          <div class="dash-side">
            <ReviewsCard />
            <AccuracyCard dash={dash} />
          </div>
        </div>
      )}

      {!folders ? (
        <Loading error={error} />
      ) : folders.length === 0 ? (
        <section class="card empty">
          <h2>Nenhuma pasta ainda</h2>
          <p>Crie uma pasta para cada concurso: nome, banca, data da prova e os assuntos do edital com peso.</p>
          <a class="btn primary" href="#/pastas/nova">Criar a primeira pasta</a>
        </section>
      ) : (
        <>
          {folders.filter((f) => fstats[f.id]?.draft_week).map((f) => (
            <p class="draft-banner" role="status">
              <span>Reequilíbrio da semana de {fmtDate(fstats[f.id].draft_week).slice(0, 5)} pronto para <strong>{f.name}</strong>.</span>
              <a class="btn primary" href={`#/pastas/${f.id}`}>Ver prévia</a>
            </p>
          ))}
          <h2 class="section-title">Pastas</h2>
          <ul class="folder-grid" aria-label="Pastas">
            {folders.map((f) => {
              const s = fstats[f.id];
              return (
                <li key={f.id}>
                  <a class="card folder-card" href={`#/pastas/${f.id}`}>
                    <span class="folder-name">{f.name}</span>
                    <span class="muted">{[f.role, f.board].filter(Boolean).join(' · ') || 'Cargo e banca não informados'}</span>
                    <Countdown date={f.exam_date} />
                    {s && (
                      <span class="folder-week">
                        <span class="small">
                          Semana: <strong class="num">{fmtDur(s.week_seconds)}</strong>
                          {s.target_seconds > 0 && <span class="muted"> de {fmtDur(s.target_seconds)}{s.has_plan ? ' (plano)' : ''}</span>}
                        </span>
                        {s.target_seconds > 0 && <Meter value={s.week_seconds} max={s.target_seconds} label={`${pct(s.week_seconds, s.target_seconds)}% da meta da semana`} />}
                        <span class="small muted">
                          {s.answered ? `Acerto 30 dias: ${pct(s.correct, s.answered)}% (${s.answered})` : 'Sem questões em 30 dias'}
                          {s.due_reviews > 0 && <> · <span class="urgent">{s.due_reviews} {s.due_reviews === 1 ? 'revisão vencida' : 'revisões vencidas'}</span></>}
                        </span>
                      </span>
                    )}
                    <span class="folder-stats">
                      <span class="badge">{STATUS_LABEL[f.status]}</span>
                      <span>{f.discipline_count} matérias · {f.subject_count} assuntos</span>
                      <span>{f.pending_materials} na fila · {fmtDur(f.pending_est_display_seconds)}</span>
                    </span>
                  </a>
                </li>
              );
            })}
          </ul>
          {dash && <RecentSessions list={dash.recent_sessions} />}
        </>
      )}
    </>
  );
}
