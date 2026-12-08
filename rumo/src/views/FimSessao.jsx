import { Loading, useResource } from '../components/ui.jsx';
import { fmtDur } from '../format.js';
import { clock } from '../session.js';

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

      <section class="card">
        <h2>Próximos passos</h2>
        {s.flashcards_created > 0 ? (
          <p><strong class="num">{s.flashcards_created}</strong> flashcard(s) criado(s) nesta sessão. Revisões agendadas: a primeira é amanhã, depois em 7 e 30 dias.</p>
        ) : (
          <p class="muted">Nenhum flashcard criado nesta sessão. Na etapa Consolidar, transforme destaques em flashcards para revisá-los em 1, 7 e 30 dias.</p>
        )}
        {s.reviews_done > 0 && <p>{s.reviews_done} revisão(ões) respondida(s).</p>}
        <a class="btn" href={`#/pastas/${s.folder_id}`}>Ver a fila da pasta</a>
      </section>
    </>
  );
}
