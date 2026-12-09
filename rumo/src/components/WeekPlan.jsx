import { useState } from 'preact/hooks';
import { api } from '../api.js';
import { fmtDate, fmtDur } from '../format.js';
import { ErrorMsg, Modal, useResource } from './ui.jsx';

const min = (m) => fmtDur((m || 0) * 60);
const ddmm = (iso) => fmtDate(iso).slice(0, 5);

function Progress({ done, planned, label }) {
  const p = planned ? Math.min(100, Math.round((done / planned) * 100)) : 0;
  return (
    <span class="meter" role="img" aria-label={label}>
      <span style={{ width: `${p}%` }} class={done >= planned && planned ? 'full' : ''} />
    </span>
  );
}

// Prévia do reequilíbrio: o que muda e por quê, antes de aplicar.
function Preview({ folderId, onClose, onApplied }) {
  const [p, error] = useResource(`/plans/${folderId}/preview`);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);

  async function apply() {
    setBusy(true);
    setErr(null);
    try {
      await api.post(`/plans/${folderId}/apply`, {});
      onApplied();
    } catch (e) {
      setErr(e);
      setBusy(false);
    }
  }

  return (
    <Modal title="Prévia do reequilíbrio" onClose={onClose}>
      {!p ? (error ? <ErrorMsg error={error} /> : <p class="muted">Calculando…</p>) : !p.allocations.length ? (
        <p>Nada a reequilibrar: confira se a pasta tem assuntos com peso e se a rotina tem horas (Ajustes).</p>
      ) : (
        <>
          <p class="small muted">
            Semana de {ddmm(p.week_start)} · {min(p.total)} da sua rotina para esta pasta · base: {p.based_on}.
          </p>
          <ul class="rb-list">
            {p.allocations.map((a) => {
              const delta = a.prev_minutes != null ? a.minutes - a.prev_minutes : null;
              return (
                <li>
                  <div class="rb-head">
                    <strong>{a.discipline}</strong>
                    <span class="num">
                      {a.prev_minutes != null && <span class="muted">{min(a.prev_minutes)} → </span>}
                      <strong>{min(a.minutes)}</strong>
                      {delta ? <span class={`rb-delta ${delta > 0 ? 'up' : 'down'}`}> {delta > 0 ? '+' : '−'}{min(Math.abs(delta))}</span> : null}
                    </span>
                  </div>
                  <p class="small muted">
                    {a.accuracy == null ? 'sem questões' : `acerto ${Math.round(a.accuracy * 100)}% (${a.answered})`}
                    {' · '}peso {Math.round(a.weight_share * 100)}%
                    {a.prev_minutes != null && ` · fez ${min(a.done_minutes)} na semana anterior`}
                  </p>
                  {a.notes.length > 0 && <ul class="rb-notes small">{a.notes.map((n) => <li>{n}</li>)}</ul>}
                </li>
              );
            })}
          </ul>
          {p.mastered_new.length > 0 && (
            <div class="rb-mastered">
              <p class="small"><strong>Saem da fila</strong> (acerto acima de 85% em 3 blocos seguidos; voltam só em revisão):</p>
              <ul class="small">{p.mastered_new.map((s) => <li>{s.discipline} — {s.name}</li>)}</ul>
            </div>
          )}
          <details class="small muted">
            <summary>Como é calculado</summary>
            <p>Prioridade = peso no edital × (1 − acerto) + horas que faltaram na semana anterior. Cada matéria muda no máximo 30% por rodada,
              toda matéria tem um mínimo para não passar 7 dias sem estudo, e as sessões puxam no máximo 2 materiais novos por dia.</p>
          </details>
        </>
      )}
      <ErrorMsg error={err} />
      <div class="actions">
        <button class="btn ghost" onClick={onClose}>Cancelar</button>
        <button class="btn primary" disabled={busy || !p?.allocations?.length} onClick={apply}>{busy ? 'Aplicando…' : 'Aplicar'}</button>
      </div>
    </Modal>
  );
}

export function WeekPlan({ folderId }) {
  const [d, error, reload] = useResource(`/plans/${folderId}`);
  const [preview, setPreview] = useState(false);
  const [err, setErr] = useState(null);

  if (!d) return error ? <ErrorMsg error={error} /> : null;

  async function discard() {
    try {
      await api.del(`/plans/${folderId}/draft`);
      reload();
    } catch (e) {
      setErr(e);
    }
  }
  async function unmaster(s) {
    try {
      await api.post(`/plans/${folderId}/subjects/${s.subject_id}/unmaster`, {});
      reload();
    } catch (e) {
      setErr(e);
    }
  }

  const planned = d.progress.reduce((a, x) => a + (x.planned_minutes || 0), 0);
  const done = d.progress.reduce((a, x) => a + x.done_minutes, 0);
  return (
    <section class="card" aria-labelledby="crono-h">
      <div class="section-head">
        <div>
          <h2 id="crono-h">Cronograma da semana</h2>
          <p class="small muted">
            Semana de {ddmm(d.week_start)} ·{' '}
            {d.plan
              ? d.plan.carried
                ? `plano de ${ddmm(d.plan.week_start)} continua valendo`
                : `reequilibrado em ${new Date(d.plan.applied_at).toLocaleDateString('pt-BR')}`
              : 'sem reequilíbrio: a fila segue a ordem que você definiu'}
          </p>
        </div>
        <button class="btn" onClick={() => setPreview(true)}>Reequilibrar</button>
      </div>

      {d.draft && (
        <div class="draft-banner" role="status">
          <span>O reequilíbrio de domingo para a semana de {ddmm(d.draft.week_start)} está pronto.</span>
          <span class="actions start">
            <button class="btn primary" onClick={() => setPreview(true)}>Ver prévia</button>
            <button class="btn ghost" onClick={discard}>Descartar</button>
          </span>
        </div>
      )}

      {d.progress.length === 0 ? (
        <p class="muted">Nada estudado nesta pasta na semana. Reequilibre para distribuir {min(d.routine_minutes)} entre as matérias pelo peso e pelo acerto.</p>
      ) : (
        <>
          {d.plan && <p class="small"><strong class="num">{min(done)}</strong> de {min(planned)} planejados</p>}
          <ul class="plan-list">
            {d.progress.map((x) => (
              <li>
                <span class="grow">{x.discipline}</span>
                {x.planned_minutes != null && (
                  <Progress done={x.done_minutes} planned={x.planned_minutes} label={`${x.discipline}: ${min(x.done_minutes)} de ${min(x.planned_minutes)}`} />
                )}
                <span class="num small">
                  {min(x.done_minutes)}{x.planned_minutes != null ? <span class="muted"> / {min(x.planned_minutes)}</span> : <span class="muted"> (fora do plano)</span>}
                </span>
              </li>
            ))}
          </ul>
          {d.plan && <p class="small muted">As sessões desta pasta puxam primeiro a matéria com mais horas faltando no plano.</p>}
        </>
      )}

      {d.mastered.length > 0 && (
        <div class="mastered">
          <h3 class="h3">Assuntos dominados</h3>
          <p class="small muted">Fora da fila de teoria; continuam nas revisões.</p>
          <ul class="plan-list">
            {d.mastered.map((s) => (
              <li>
                <span class="grow">{s.discipline} — {s.name}</span>
                <button class="btn ghost" onClick={() => unmaster(s)}>Trazer de volta</button>
              </li>
            ))}
          </ul>
        </div>
      )}
      <ErrorMsg error={err} />
      {preview && <Preview folderId={folderId} onClose={() => setPreview(false)} onApplied={() => { setPreview(false); reload(); }} />}
    </section>
  );
}
