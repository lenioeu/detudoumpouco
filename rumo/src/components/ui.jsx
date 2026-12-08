import { useEffect, useState } from 'preact/hooks';
import { api } from '../api.js';

// Carrega um recurso da API; devolve [data, error, reload, setData].
export function useResource(path) {
  const [state, setState] = useState({ data: null, error: null });
  const load = () =>
    api.get(path).then(
      (data) => setState({ data, error: null }),
      (error) => setState({ data: null, error })
    );
  useEffect(() => { load(); }, [path]);
  return [state.data, state.error, load, (data) => setState({ data, error: null })];
}

export function Loading({ error }) {
  if (error) return <p class="alert" role="alert">{error.message}</p>;
  return <p class="muted" aria-live="polite">Carregando…</p>;
}

export function ErrorMsg({ error }) {
  if (!error) return null;
  return <p class="alert" role="alert">{error.message || String(error)}</p>;
}

export function Field({ label, hint, children }) {
  return (
    <label class="field">
      <span class="field-label">{label}</span>
      {children}
      {hint && <span class="field-hint">{hint}</span>}
    </label>
  );
}
