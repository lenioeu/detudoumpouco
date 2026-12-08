import { Loading, useResource } from '../components/ui.jsx';
import { fmtDur } from '../format.js';
import { clock, localDate, weekStartIso } from '../session.js';
import { useEffect, useState } from 'preact/hooks';
import { api } from '../api.js';
import { fmtDate } from '../format.js';

function dayLabel(iso) {
  const t = new Date();
  const tomorrow = localDate(new Date(t.getFullYear(), t.getMonth(), t.getDate() + 1));
  if (iso === localDate(t)) return `Hoje (${fmtDate(iso).slice(0, 5)})`;
  if (iso === tomorrow) return `Amanhã (${fmtDate(iso).slice(0, 5)})`;
  return fmtDate(iso);
}

// Horas da semana e próxima sessão sugerida (para amanhã, com o tempo da rotina).
function NextSession({ folderId }) {
  const [data, setData] = useState(null);
  useEffect(() => {
    const t = new Date();
    const tomorrow = new Date(t.getFullYear(), t.getMonth(), t.getDate() + 1);
    Promise.all([
      api.get(`/stats/dashboard?today=${localDate()}&offset=${t.getTimezoneOffset()}`),
      api.get(`/sessions/suggest?today=${localDate(tomorrow)}&since=${encodeURIComponent(weekStartIso())}`),
      api.get('/me/routine'),
    ]).then(([dash, sug, routine]) => setData({ dash, sug, minutes: routine.days[tomorrow.getDay()] }), () => setData(false));
  }, []);
  if (!data) return null;
  const { dash, sug, minutes } = data;
  const next = sug.folders?.find((f) => f.id === sug.suggested_id);
  const w = dash.week;
  return (
    <section class="card" aria-labelledby="ns-h">
      <h2 id="ns-h">Próximos passos</h2>
      <p>
        Semana: <strong class="num">{fmtDur(w.done_seconds)}</strong>
        {w.target_seconds > 0 && <> de {fmtDur(w.target_seconds)} ({Math.round((w.done_seconds / w.target_seconds) * 100)}% da rotina)</>}.
      </p>
      {next && (
        <p>
          Próxima sessão sugerida: <strong>{next.name}</strong>
          {minutes > 0 ? `, amanhã, ${fmtDur(minutes * 60)}` : ', na próxima vez que estudar'} — {sug.reason}.
        </p>
      )}
      <div class="actions start">
        <a class="btn primary" href="#/">Voltar ao painel</a>
        <a class="btn" href={`#/pastas/${folderId}`}>Ver a fila da pasta</a>
      </div>
    </section>
  );
}

export function FimSessao({ id }) {
  const [s, error] = useResource(`/sessions/${id}/summary`);
  if (!s) return <Loading error={error} />;
  const total = Math.max(1, s.total_seconds);
  const pct = Math.round(s.focus_ratio * 100);

  return (
    <>
      <div class="page-head">
        <div>
          <p class="crumb"><a href="#/">Painel</a> / Fim da sessão</p>
          <h1>Sessão concluída · {s.folder_name}</h1>
          <p class="muted">{new Date(s.started_at).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}</p>
        </div>
        <a class="btn primary" href="#/">Voltar ao painel</a>
      </div>

      <div class="stats">
        <div class="card stat"><span class="stat-n num">{fmtDur(s.total_seconds)}</span><span class="muted">tempo total (planejado {fmtDur(s.available_seconds)})</span></div>
        <div class="card stat"><span class="stat-n num">{pct}%</span><span class="muted">foco líquido ({fmtDur(s.focus_seconds)} em etapa)</span></div>
        <div class="card stat"><span class="stat-n num">{s.completed_materials.length}</span><span class="muted">material(is) concluído(s)</span></div>
      </div>

      <section class="card" aria-labelledby="tl-h">
        <h2 id="tl-h">Linha do tempo</h2>
        <div class="timeline-bar" aria-hidden="true">
          {s.timeline.map((t) => (
            <span class={`tl tl-${t.step}${t.manual_pause ? ' tl-manual' : ''}`} style={{ flexGrow: Math.max(t.seconds, total / 200) }}
              title={`${t.label} · ${clock(t.seconds)}`} />
          ))}
        </div>
        <ol class="timeline">
          {s.timeline.map((t) => (
            <li>
              <span class={`dot tl-${t.step}${t.manual_pause ? ' tl-manual' : ''}`} aria-hidden="true" />
              <span class="num tl-time">{new Date(t.started_at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</span>
              <span class="grow">
                <strong>{t.manual_pause ? 'Pausa (manual)' : t.label}</strong>
                {(t.material_title || t.subject) && <span class="muted small"> · {t.material_title || t.subject}</span>}
                {t.ended_early && <span class="badge">terminou antes</span>}
              </span>
              <span class="num">{clock(t.seconds)}</span>
            </li>
          ))}
        </ol>
      </section>

      {(s.completed_materials.length > 0 || s.stopped_materials.length > 0) && (
        <section class="card">
          <h2>Materiais</h2>
          <ul class="plain">
            {s.completed_materials.map((m) => <li>{m.title} — concluído</li>)}
            {s.stopped_materials.map((m) => (
              <li>{m.title} — parou na p. {m.resume_page}; volta ao topo da fila na próxima sessão</li>
            ))}
          </ul>
          <p class="muted small">Fator de ritmo atual: {s.pace_factor.toFixed(2)} (recalibrado após 3 materiais concluídos).</p>
        </section>
      )}

      {s.accuracy?.length > 0 && (
        <section class="card" aria-labelledby="acc-h">
          <h2 id="acc-h">Acerto por assunto</h2>
          <ul class="acc-list">
            {s.accuracy.map((a) => {
              const pct = Math.round((a.correct / a.answered) * 100);
              return (
                <li>
                  <span class="grow">{a.discipline} — {a.subject_name}</span>
                  <span class="acc-bar" aria-hidden="true"><span style={{ width: `${pct}%` }} class={pct >= 70 ? 'good' : pct >= 50 ? 'mid' : 'low'} /></span>
                  <span class="num">{a.correct}/{a.answered} · {pct}%</span>
                </li>
              );
            })}
          </ul>
          {s.accuracy.some((a) => a.wrong > 0) && (
            <p class="small muted">Os erros estão no <a href="#/questoes/erros">caderno de erros</a> e voltam para revisão amanhã.</p>
          )}
        </section>
      )}

      <section class="card" aria-labelledby="next-h">
        <h2 id="next-h">O que foi agendado</h2>
        {s.scheduled?.length ? (
          <ul class="plain sched">
            {s.scheduled.map((r) => (
              <li>
                <strong>{dayLabel(r.due_date)}</strong>:{' '}
                {[r.flashcards && `${r.flashcards} flashcard${r.flashcards > 1 ? 's' : ''}`, r.questions && `${r.questions} ${r.questions > 1 ? 'questões erradas' : 'questão errada'}`].filter(Boolean).join(' e ')}
              </li>
            ))}
          </ul>
        ) : (
          <p class="muted">Nada novo para revisar. Na etapa Consolidar, transforme destaques em flashcards; erros de questões entram sozinhos.</p>
        )}
        {s.scheduled?.length > 0 && <p class="small muted">Depois da primeira revisão, cada item volta em 7 e em 30 dias. Errou, recomeça amanhã.</p>}
      </section>

      <NextSession folderId={s.folder_id} />
    </>
  );
}
