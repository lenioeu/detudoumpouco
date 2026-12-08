import { useEffect, useRef, useState } from 'preact/hooks';
import { api } from '../api.js';
import { localDate } from '../session.js';
import { ErrorMsg } from './ui.jsx';

// Editor de flashcard a partir de um trecho. Pede sugestão à IA ao abrir; o usuário edita e salva.
// `ensureAnnotation` (opcional) cria a marcação de origem antes de salvar e devolve o id.
export function FlashcardEditor({ quote, subjectId, annotationId, ensureAnnotation, onSaved, onCancel, style, className = '' }) {
  const [front, setFront] = useState('');
  const [back, setBack] = useState('');
  const [fromAi, setFromAi] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const ref = useRef(null);

  async function suggest() {
    setLoading(true);
    setError(null);
    try {
      const s = await api.post('/ai/flashcard', { quote, subject_id: subjectId || null });
      setFront(s.front);
      setBack(s.back);
      setFromAi(true);
    } catch (err) {
      setError(new Error(`${err.message}. Escreva o cartão à mão.`));
    } finally {
      setLoading(false);
      requestAnimationFrame(() => ref.current?.focus());
    }
  }

  useEffect(() => { suggest(); }, []);

  async function save(e) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const annId = annotationId || (ensureAnnotation ? await ensureAnnotation() : null);
      const card = await api.post('/flashcards', {
        front, back, annotation_id: annId, subject_id: subjectId || null,
        source: fromAi ? 'ai' : 'user', today: localDate(),
      });
      onSaved?.(card, annId);
    } catch (err) {
      setError(err);
      setSaving(false);
    }
  }

  return (
    <form class={`flashcard-editor ${className}`} style={style} role="dialog" aria-label="Novo flashcard" onSubmit={save}>
      <p class="ann-quote small">“{quote.length > 160 ? `${quote.slice(0, 160)}…` : quote}”</p>
      {loading && <p class="muted small" role="status">A IA está sugerindo um cartão…</p>}
      <label class="field">
        <span class="field-label">Frente (pergunta)</span>
        <textarea ref={ref} rows={2} required maxLength={2000} value={front} disabled={loading}
          onInput={(e) => setFront(e.currentTarget.value)} />
      </label>
      <label class="field">
        <span class="field-label">Verso (resposta)</span>
        <textarea rows={3} required maxLength={4000} value={back} disabled={loading}
          onInput={(e) => setBack(e.currentTarget.value)} />
      </label>
      {fromAi && <p class="small muted"><span class="badge">IA</span> Sugestão da IA: revise antes de salvar.</p>}
      <ErrorMsg error={error} />
      <div class="actions">
        <button type="button" class="btn ghost" onClick={onCancel}>Cancelar</button>
        {!loading && <button type="button" class="btn ghost" onClick={suggest}>Sugerir de novo</button>}
        <button type="submit" class="btn primary" disabled={loading || saving}>{saving ? 'Salvando…' : 'Salvar flashcard'}</button>
      </div>
    </form>
  );
}
