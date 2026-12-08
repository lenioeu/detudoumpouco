import { useEffect, useState } from 'preact/hooks';
import { api } from '../api.js';
import { ErrorMsg, Field, Loading } from '../components/ui.jsx';
import { fmtDur, WEEKDAYS } from '../format.js';

export function Ajustes() {
  const [me, setMe] = useState(null);
  const [days, setDays] = useState(null);
  const [error, setError] = useState(null);
  const [saved, setSaved] = useState('');

  useEffect(() => {
    Promise.all([api.get('/me'), api.get('/me/routine')]).then(
      ([u, r]) => { setMe(u); setDays(r.days); },
      setError
    );
  }, []);

  if (!me || !days) return <Loading error={error} />;

  async function save(e) {
    e.preventDefault();
    setError(null);
    setSaved('');
    try {
      const u = await api.patch('/me', {
        name: me.name || null,
        default_session_min: Number(me.default_session_min),
        review_weekday: me.review_weekday === '' || me.review_weekday === null ? null : Number(me.review_weekday),
      });
      const r = await api.put('/me/routine', { days: days.map(Number) });
      setMe(u);
      setDays(r.days);
      setSaved('Ajustes salvos.');
    } catch (err) {
      setError(err);
    }
  }

  const total = days.reduce((a, b) => a + Number(b || 0), 0) * 60;

  return (
    <form onSubmit={save}>
      <div class="page-head"><h1>Ajustes</h1></div>

      <section class="card">
        <h2>Você</h2>
        <div class="grid-2">
          <Field label="Nome">
            <input value={me.name || ''} onInput={(e) => setMe({ ...me, name: e.currentTarget.value })} />
          </Field>
          <Field label="E-mail" hint="Vem do Cloudflare Access.">
            <input value={me.email} disabled />
          </Field>
          <Field label="Duração padrão do bloco (min)">
            <input type="number" min="10" max="720" required value={me.default_session_min}
              onInput={(e) => setMe({ ...me, default_session_min: e.currentTarget.value })} />
          </Field>
          <Field label="Dia de revisão da semana">
            <select value={me.review_weekday ?? ''} onChange={(e) => setMe({ ...me, review_weekday: e.currentTarget.value })}>
              <option value="">Nenhum</option>
              {WEEKDAYS.map((d, i) => <option value={i}>{d}</option>)}
            </select>
          </Field>
        </div>
        <p class="muted">Fator de ritmo atual: <strong class="num">{me.pace_factor.toFixed(2)}</strong> (recalibrado pelas sessões).</p>
      </section>

      <section class="card">
        <h2>Rotina</h2>
        <p class="muted">Minutos disponíveis em cada dia. Esse valor vem pré-marcado no check-in. Total: {fmtDur(total)} por semana.</p>
        <div class="routine">
          {WEEKDAYS.map((d, i) => (
            <Field label={d}>
              <input type="number" min="0" max="1440" step="5" value={days[i]}
                onInput={(e) => setDays(days.map((v, j) => (j === i ? e.currentTarget.value : v)))} />
            </Field>
          ))}
        </div>
      </section>

      <ErrorMsg error={error} />
      <div class="actions">
        <span role="status" class="ok">{saved}</span>
        <button class="btn primary" type="submit">Salvar</button>
      </div>
    </form>
  );
}
