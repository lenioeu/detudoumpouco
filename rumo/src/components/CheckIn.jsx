import { useEffect, useState } from 'preact/hooks';
import { api } from '../api.js';
import { go } from '../router.js';
import { ErrorMsg } from './ui.jsx';
import { fmtDur } from '../format.js';
import { localDate, weekStartIso } from '../session.js';

const OPTIONS = [30, 60, 120, 270];
const label = (m) => (m < 60 ? `${m} min` : fmtDur(m * 60));

export function CheckIn({ folders }) {
  const [minutes, setMinutes] = useState(null);
  const [other, setOther] = useState('');
  const [suggest, setSuggest] = useState(null);
  const [folderId, setFolderId] = useState('');
  const [preview, setPreview] = useState(null);
  const [active, setActive] = useState(undefined);
  const [error, setError] = useState(null);
  const [starting, setStarting] = useState(false);

  useEffect(() => {
    const q = `today=${localDate()}&since=${encodeURIComponent(weekStartIso())}`;
    Promise.all([api.get('/me'), api.get('/me/routine'), api.get(`/sessions/suggest?${q}`), api.get('/sessions/active')]).then(
      ([me, routine, sug, act]) => {
        const today = routine.days[new Date().getDay()] || me.default_session_min;
        if (OPTIONS.includes(today)) setMinutes(today);
        else { setMinutes('outro'); setOther(String(today)); }
        setSuggest(sug);
        setFolderId(sug.suggested_id || '');
        setActive(act);
      },
      setError
    );
  }, []);

  const chosen = minutes === 'outro' ? Number(other) : minutes;
  const valid = Number.isInteger(chosen) && chosen >= 5 && chosen <= 720;

  useEffect(() => {
    if (!folderId || !valid) return setPreview(null);
    const t = setTimeout(() => {
      api.get(`/sessions/preview?folder_id=${folderId}&minutes=${chosen}&today=${localDate()}`).then(setPreview, () => setPreview(null));
    }, 250);
    return () => clearTimeout(t);
  }, [folderId, chosen, valid]);

  async function start(e) {
    e.preventDefault();
    setError(null);
    setStarting(true);
    try {
      await api.post(`/sessions?today=${localDate()}`, { folder_id: folderId, available_minutes: chosen });
      go('/sessao');
    } catch (err) {
      setError(err);
      setStarting(false);
    }
  }

  if (active) {
    const step = active.plan[active.current_step];
    return (
      <section class="card checkin" aria-labelledby="checkin-h">
        <h2 id="checkin-h">Sessão em andamento</h2>
        <p>{active.folder_name} · etapa {active.current_step + 1} de {active.plan.length}: <strong>{step.label}</strong>{step.title && <> — {step.title}</>}</p>
        <a class="btn primary big" href="#/sessao">Retomar sessão</a>
      </section>
    );
  }
  if (!suggest || !folders.length) return <ErrorMsg error={error} />;

  const reasonFor = suggest.suggested_id === folderId ? suggest.reason : null;

  return (
    <form class="card checkin" aria-labelledby="checkin-h" onSubmit={start}>
      <h2 id="checkin-h">Quanto tempo você tem hoje?</h2>
      <div class="chips time-chips" role="radiogroup" aria-label="Tempo disponível">
        {OPTIONS.map((m) => (
          <label class="chip big" key={m}>
            <input type="radio" name="tempo" class="sr-only" checked={minutes === m} onChange={() => setMinutes(m)} />
            {label(m)}
          </label>
        ))}
        <label class="chip big">
          <input type="radio" name="tempo" class="sr-only" checked={minutes === 'outro'} onChange={() => setMinutes('outro')} />
          Outro
        </label>
        {minutes === 'outro' && (
          <label class="inline">
            <input type="number" min="5" max="720" class="w-num" value={other} aria-label="Minutos disponíveis"
              onInput={(e) => setOther(e.currentTarget.value)} />
            <span>min</span>
          </label>
        )}
      </div>

      <div class="checkin-folder">
        <label class="field">
          <span class="field-label">Pasta de hoje</span>
          <select value={folderId} onChange={(e) => setFolderId(e.currentTarget.value)}>
            {suggest.folders.map((f) => <option value={f.id}>{f.name}</option>)}
          </select>
        </label>
        {reasonFor && <p class="muted small">Sugerida: {reasonFor}.</p>}
      </div>

      {preview && (
        <ol class="plan-preview" aria-label="Plano da sessão">
          {preview.map((s) => (
            <li class={`pp pp-${s.step}`} style={{ flexGrow: s.minutes }} title={s.title || s.subject || ''}>
              <span>{s.label}</span> <span class="num">{s.minutes}′</span>
            </li>
          ))}
        </ol>
      )}

      <ErrorMsg error={error} />
      <div class="actions">
        <button class="btn primary big" type="submit" disabled={!valid || !folderId || starting}>
          {starting ? 'Montando…' : 'Começar'}
        </button>
      </div>
    </form>
  );
}
