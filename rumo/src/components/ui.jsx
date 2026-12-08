import { useEffect, useRef, useState } from 'preact/hooks';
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

// Diálogo modal simples: foca o primeiro controle e fecha com Esc.
export function Modal({ title, children, onClose }) {
  const ref = useRef(null);
  useEffect(() => {
    const el = ref.current;
    el?.querySelector('button, input, select, textarea')?.focus();
    const onKey = (e) => e.key === 'Escape' && onClose?.();
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, []);
  return (
    <div class="modal-backdrop">
      <div class="modal" role="dialog" aria-modal="true" aria-label={title} ref={ref}>
        <h2>{title}</h2>
        {children}
      </div>
    </div>
  );
}
