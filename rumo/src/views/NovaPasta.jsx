import { useState } from 'preact/hooks';
import { api } from '../api.js';
import { go } from '../router.js';
import { ErrorMsg, Field } from '../components/ui.jsx';
import { STATUS_LABEL } from '../format.js';

const emptyRow = () => ({ key: crypto.randomUUID(), discipline: '', name: '', weight: 1 });

export function FolderFields({ value, onChange }) {
  const set = (k) => (e) => onChange({ ...value, [k]: e.currentTarget.value });
  return (
    <div class="grid-2">
      <Field label="Nome da pasta" hint="Ex.: PGE-ES">
        <input required maxLength={120} value={value.name} onInput={set('name')} />
      </Field>
      <Field label="Cargo">
        <input maxLength={120} value={value.role} onInput={set('role')} placeholder="Procurador do Estado" />
      </Field>
      <Field label="Banca">
        <input maxLength={120} value={value.board} onInput={set('board')} placeholder="Cebraspe" />
      </Field>
      <Field label="Data da prova">
        <input type="date" value={value.exam_date} onInput={set('exam_date')} />
      </Field>
      <Field label="Situação">
        <select value={value.status} onChange={set('status')}>
          {Object.entries(STATUS_LABEL).map(([k, v]) => <option value={k}>{v}</option>)}
        </select>
      </Field>
    </div>
  );
}

export function NovaPasta() {
  const [folder, setFolder] = useState({ name: '', role: '', board: '', exam_date: '', status: 'previsto' });
  const [rows, setRows] = useState([emptyRow()]);
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);

  const setRow = (key, k, v) => setRows(rows.map((r) => (r.key === key ? { ...r, [k]: v } : r)));
  const disciplines = [...new Set(rows.map((r) => r.discipline.trim()).filter(Boolean))];

  async function submit(e) {
    e.preventDefault();
    setError(null);
    const subjects = rows
      .filter((r) => r.discipline.trim() || r.name.trim())
      .map((r) => ({ discipline: r.discipline, name: r.name, weight: Number(r.weight) }));
    if (subjects.some((s) => !s.discipline.trim() || !s.name.trim())) {
      setError(new Error('Cada assunto precisa de matéria e nome.'));
      return;
    }
    setSaving(true);
    try {
      const f = await api.post('/folders', { ...folder, exam_date: folder.exam_date || null, subjects });
      go(`/pastas/${f.id}`);
    } catch (err) {
      setError(err);
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit}>
      <div class="page-head">
        <h1>Nova pasta</h1>
      </div>

      <section class="card">
        <h2>Concurso</h2>
        <FolderFields value={folder} onChange={setFolder} />
      </section>

      <section class="card">
        <h2>Assuntos do edital</h2>
        <p class="muted">
          O peso é relativo dentro da pasta (ex.: 2 vale o dobro de 1). Assuntos com o mesmo nome em outras pastas
          compartilham o progresso.
        </p>
        <datalist id="disciplinas">{disciplines.map((d) => <option value={d} />)}</datalist>
        <table class="table">
          <thead>
            <tr><th scope="col">Matéria</th><th scope="col">Assunto</th><th scope="col" class="w-num">Peso</th><th><span class="sr-only">Ações</span></th></tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={r.key}>
                <td>
                  <input aria-label={`Matéria do assunto ${i + 1}`} list="disciplinas" value={r.discipline}
                    onInput={(e) => setRow(r.key, 'discipline', e.currentTarget.value)} placeholder="Direito Administrativo" />
                </td>
                <td>
                  <input aria-label={`Nome do assunto ${i + 1}`} value={r.name}
                    onInput={(e) => setRow(r.key, 'name', e.currentTarget.value)} placeholder="Licitações" />
                </td>
                <td>
                  <input aria-label={`Peso do assunto ${i + 1}`} type="number" min="0" max="100" step="0.5" value={r.weight}
                    onInput={(e) => setRow(r.key, 'weight', e.currentTarget.value)} />
                </td>
                <td>
                  <button type="button" class="btn ghost" onClick={() => setRows(rows.length > 1 ? rows.filter((x) => x.key !== r.key) : [emptyRow()])}>
                    Remover<span class="sr-only"> assunto {i + 1}</span>
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <button type="button" class="btn" onClick={() => setRows([...rows, { ...emptyRow(), discipline: rows.at(-1)?.discipline || '' }])}>
          Adicionar assunto
        </button>
      </section>

      <ErrorMsg error={error} />
      <div class="actions">
        <a class="btn ghost" href="#/">Cancelar</a>
        <button class="btn primary" type="submit" disabled={saving}>{saving ? 'Salvando…' : 'Criar pasta'}</button>
      </div>
    </form>
  );
}
