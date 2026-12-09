import { useState } from 'preact/hooks';
import { api } from '../api.js';
import { go } from '../router.js';
import { ErrorMsg, Field, Loading, useResource } from '../components/ui.jsx';
import { FolderFields } from './NovaPasta.jsx';
import { WeekPlan } from '../components/WeekPlan.jsx';
import {
  daysUntil, fmtDate, fmtDur, KIND_LABEL, MATERIAL_STATUS_LABEL, STATUS_LABEL,
} from '../format.js';

export function Pasta({ id }) {
  const [folder, error, reload, setFolder] = useResource(`/folders/${id}`);
  if (!folder) return <Loading error={error} />;
  return (
    <>
      <FolderHeader folder={folder} reload={reload} />
      <WeekPlan folderId={folder.id} />
      <Subjects folder={folder} reload={reload} />
      <Queue folder={folder} setFolder={setFolder} reload={reload} />
    </>
  );
}

// ---------- cabeçalho / dados da pasta ----------

function FolderHeader({ folder, reload }) {
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState(null);
  const [error, setError] = useState(null);
  const d = daysUntil(folder.exam_date);

  async function save(e) {
    e.preventDefault();
    try {
      await api.patch(`/folders/${folder.id}`, { ...form, exam_date: form.exam_date || null });
      setEditing(false);
      reload();
    } catch (err) { setError(err); }
  }

  async function archive() {
    if (!confirm(`Arquivar a pasta "${folder.name}"? O histórico é mantido.`)) return;
    await api.del(`/folders/${folder.id}`);
    go('/');
  }

  if (editing) {
    return (
      <form class="card" onSubmit={save}>
        <h1>Editar pasta</h1>
        <FolderFields value={form} onChange={setForm} />
        <ErrorMsg error={error} />
        <div class="actions">
          <button type="button" class="btn ghost" onClick={() => setEditing(false)}>Cancelar</button>
          <button class="btn primary" type="submit">Salvar</button>
        </div>
      </form>
    );
  }

  return (
    <div class="page-head">
      <div>
        <p class="crumb"><a href="#/">Painel</a> / Pasta</p>
        <h1>{folder.name}</h1>
        <p class="muted">
          {[folder.role, folder.board].filter(Boolean).join(' · ')}
          {folder.exam_date && (
            <> · prova em {fmtDate(folder.exam_date)}
              {d !== null && d >= 0 && <strong class={d <= 30 ? 'urgent' : ''}> ({d} {d === 1 ? 'dia' : 'dias'})</strong>}
            </>
          )}
          {' · '}<span class="badge">{STATUS_LABEL[folder.status]}</span>
        </p>
      </div>
      <div class="actions">
        <button class="btn" onClick={() => {
          setForm({ name: folder.name, role: folder.role || '', board: folder.board || '', exam_date: folder.exam_date || '', status: folder.status });
          setError(null);
          setEditing(true);
        }}>Editar dados</button>
        <button class="btn ghost" onClick={archive}>Arquivar</button>
      </div>
    </div>
  );
}

// ---------- assuntos com peso ----------

function Subjects({ folder, reload }) {
  const [form, setForm] = useState({ discipline: '', name: '', weight: 1 });
  const [error, setError] = useState(null);
  const groups = {};
  for (const s of folder.subjects) (groups[s.discipline] ||= []).push(s);
  const totalWeight = folder.subjects.reduce((a, s) => a + s.weight, 0) || 1;

  async function add(e) {
    e.preventDefault();
    setError(null);
    try {
      await api.post(`/folders/${folder.id}/subjects`, { ...form, weight: Number(form.weight) });
      setForm({ discipline: form.discipline, name: '', weight: form.weight });
      reload();
    } catch (err) { setError(err); }
  }

  async function setWeight(s, value) {
    const w = Number(value);
    if (!Number.isFinite(w) || w === s.weight) return;
    setError(null);
    try {
      await api.patch(`/folders/${folder.id}/subjects/${s.id}`, { weight: w });
      reload();
    } catch (err) { setError(err); }
  }

  async function remove(s) {
    setError(null);
    try {
      await api.del(`/folders/${folder.id}/subjects/${s.id}`);
      reload();
    } catch (err) { setError(err); }
  }

  return (
    <section class="card" aria-labelledby="assuntos-h">
      <h2 id="assuntos-h">Assuntos e pesos</h2>
      {folder.subjects.length === 0 && <p class="muted">Nenhum assunto ainda. Adicione abaixo.</p>}
      {Object.entries(groups).map(([disc, list]) => {
        const share = list.reduce((a, s) => a + s.weight, 0) / totalWeight;
        return (
          <div class="discipline" key={disc}>
            <h3>{disc} <span class="muted small">· {Math.round(share * 100)}% do peso da pasta</span></h3>
            <ul class="subject-list">
              {list.map((s) => (
                <li key={s.id}>
                  <span class="grow">{s.name}</span>
                  <label class="inline">
                    <span class="small muted">Peso</span>
                    <input type="number" min="0" max="100" step="0.5" class="w-num" value={s.weight}
                      aria-label={`Peso de ${s.name}`}
                      onChange={(e) => setWeight(s, e.currentTarget.value)} />
                  </label>
                  <button class="btn ghost" onClick={() => remove(s)}>Remover<span class="sr-only"> {s.name}</span></button>
                </li>
              ))}
            </ul>
          </div>
        );
      })}

      <form class="add-row" onSubmit={add}>
        <datalist id="disc-pasta">{Object.keys(groups).map((d) => <option value={d} />)}</datalist>
        <Field label="Matéria">
          <input required list="disc-pasta" value={form.discipline} onInput={(e) => setForm({ ...form, discipline: e.currentTarget.value })} />
        </Field>
        <Field label="Assunto">
          <input required value={form.name} onInput={(e) => setForm({ ...form, name: e.currentTarget.value })} />
        </Field>
        <Field label="Peso">
          <input type="number" class="w-num" min="0" max="100" step="0.5" value={form.weight}
            onInput={(e) => setForm({ ...form, weight: e.currentTarget.value })} />
        </Field>
        <button class="btn" type="submit">Adicionar assunto</button>
      </form>
      <ErrorMsg error={error} />
    </section>
  );
}

// ---------- fila de materiais ----------

const emptyMaterial = (subjects) => ({
  subject_id: subjects[0]?.id || '', kind: 'pdf', title: '', est_minutes: 25, page_start: '', page_end: '', url: '', document_id: '',
});

function MaterialForm({ subjects, documents, initial, onSubmit, onCancel, submitLabel }) {
  const [m, setM] = useState(initial);
  const set = (k) => (e) => setM({ ...m, [k]: e.currentTarget.value });
  const submit = (e) => {
    e.preventDefault();
    onSubmit({
      subject_id: m.subject_id,
      kind: m.kind,
      title: m.title,
      est_minutes: Number(m.est_minutes),
      page_start: m.page_start === '' ? null : Number(m.page_start),
      page_end: m.page_end === '' ? null : Number(m.page_end),
      url: m.url || null,
      document_id: m.kind === 'pdf' || m.kind === 'lei_seca' ? m.document_id || null : null,
    });
  };
  return (
    <form class="material-form" onSubmit={submit}>
      <Field label="Título">
        <input required maxLength={200} value={m.title} onInput={set('title')} placeholder="Apostila — cap. 3" />
      </Field>
      <Field label="Assunto">
        <select required value={m.subject_id} onChange={set('subject_id')}>
          {subjects.map((s) => <option value={s.id}>{s.discipline} — {s.name}</option>)}
        </select>
      </Field>
      <Field label="Tipo">
        <select value={m.kind} onChange={set('kind')}>
          {Object.entries(KIND_LABEL).map(([k, v]) => <option value={k}>{v}</option>)}
        </select>
      </Field>
      <Field label="Tempo estimado (min)">
        <input type="number" min="1" max="1440" required value={m.est_minutes} onInput={set('est_minutes')} />
      </Field>
      {(m.kind === 'pdf' || m.kind === 'lei_seca') && (
        <>
          <Field label="Arquivo PDF" hint={documents.length ? null : 'Envie PDFs na aba PDFs.'}>
            <select value={m.document_id} onChange={set('document_id')}>
              <option value="">Nenhum</option>
              {documents.map((d) => <option value={d.id}>{d.title}{d.pages ? ` (${d.pages} p.)` : ''}</option>)}
            </select>
          </Field>
          <Field label="Página inicial"><input type="number" min="1" value={m.page_start} onInput={set('page_start')} /></Field>
          <Field label="Página final"><input type="number" min="1" value={m.page_end} onInput={set('page_end')} /></Field>
        </>
      )}
      {(m.kind === 'video' || m.kind === 'lei_seca' || m.kind === 'questoes') && (
        <Field label="Link (opcional)"><input type="url" value={m.url} onInput={set('url')} placeholder="https://" /></Field>
      )}
      <div class="actions span-all">
        {onCancel && <button type="button" class="btn ghost" onClick={onCancel}>Cancelar</button>}
        <button class="btn primary" type="submit">{submitLabel}</button>
      </div>
    </form>
  );
}

function Queue({ folder, setFolder, reload }) {
  const [documents] = useResource('/documents');
  const [editing, setEditing] = useState(null);
  const [adding, setAdding] = useState(false);
  const [showDone, setShowDone] = useState(false);
  const [error, setError] = useState(null);
  const [announce, setAnnounce] = useState('');

  const all = folder.materials;
  const visible = showDone ? all : all.filter((m) => m.status !== 'concluido');
  const pending = all.filter((m) => m.status !== 'concluido');
  const pace = folder.pace_factor ?? 1;

  async function move(m, dir) {
    // Move entre os itens visíveis, preservando a posição relativa dos ocultos.
    const idx = visible.findIndex((x) => x.id === m.id);
    const target = visible[idx + dir];
    if (!target) return;
    const order = all.map((x) => x.id);
    const a = order.indexOf(m.id);
    const b = order.indexOf(target.id);
    [order[a], order[b]] = [order[b], order[a]];
    setError(null);
    try {
      const materials = await api.put(`/folders/${folder.id}/queue`, { order });
      setFolder({ ...folder, materials });
      setAnnounce(`${m.title} agora na posição ${idx + dir + 1}.`);
      requestAnimationFrame(() => document.getElementById(`mv-${m.id}-${dir < 0 ? 'up' : 'down'}`)?.focus());
    } catch (err) { setError(err); }
  }

  async function create(data) {
    setError(null);
    try {
      await api.post(`/folders/${folder.id}/materials`, data);
      setAdding(false);
      reload();
    } catch (err) { setError(err); }
  }

  async function update(m, data) {
    setError(null);
    try {
      await api.patch(`/materials/${m.id}`, data);
      setEditing(null);
      reload();
    } catch (err) { setError(err); }
  }

  async function remove(m) {
    if (!confirm(`Remover "${m.title}" da fila?`)) return;
    setError(null);
    try { await api.del(`/materials/${m.id}`); reload(); } catch (err) { setError(err); }
  }

  return (
    <section class="card" aria-labelledby="fila-h">
      <div class="section-head">
        <div>
          <h2 id="fila-h">Fila de materiais</h2>
          <p class="muted">
            {pending.length} pendente(s) · {fmtDur(pending.reduce((a, m) => a + m.est_display_seconds, 0))} estimados
            {pace !== 1 && <> (ritmo ×{pace.toFixed(2)})</>}. A sessão guiada puxa sempre do topo.
          </p>
        </div>
        <label class="inline">
          <input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.currentTarget.checked)} />
          <span>Mostrar concluídos</span>
        </label>
      </div>

      <p class="sr-only" role="status">{announce}</p>

      {visible.length === 0 && <p class="muted">Fila vazia.</p>}
      <ol class="queue">
        {visible.map((m, i) => (
          <li key={m.id} class={m.status === 'concluido' ? 'done' : ''}>
            {editing === m.id ? (
              <MaterialForm
                subjects={folder.subjects}
                documents={documents || []}
                submitLabel="Salvar"
                initial={{
                  subject_id: m.subject_id, kind: m.kind, title: m.title,
                  est_minutes: Math.round(m.est_seconds / 60),
                  page_start: m.page_start ?? '', page_end: m.page_end ?? '', url: m.url ?? '', document_id: m.document_id ?? '',
                }}
                onSubmit={(d) => update(m, d)}
                onCancel={() => setEditing(null)}
              />
            ) : (
              <div class="queue-item">
                <span class="pos num" aria-hidden="true">{i + 1}</span>
                <div class="grow">
                  <div class="q-title">{m.title}</div>
                  <div class="small muted">
                    <span class="badge">{KIND_LABEL[m.kind]}</span> {m.discipline} — {m.subject_name}
                    {m.page_start && <> · p. {m.page_start}{m.page_end ? `–${m.page_end}` : ''}</>}
                    {m.resume_page && <> · parou na p. {m.resume_page}</>}
                  </div>
                </div>
                <span class="num est" title="Estimativa ajustada ao seu ritmo">{fmtDur(m.est_display_seconds)}</span>
                <select aria-label={`Situação de ${m.title}`} value={m.status} onChange={(e) => update(m, { status: e.currentTarget.value })}>
                  {Object.entries(MATERIAL_STATUS_LABEL).map(([k, v]) => <option value={k}>{v}</option>)}
                </select>
                <div class="btn-group">
                  {m.document_id && (
                    <a class="btn" href={`#/pdfs/${m.document_id}?m=${m.id}`}>Abrir PDF<span class="sr-only"> de {m.title}</span></a>
                  )}
                  <button id={`mv-${m.id}-up`} class="btn icon" disabled={i === 0} onClick={() => move(m, -1)} aria-label={`Subir ${m.title}`}>↑</button>
                  <button id={`mv-${m.id}-down`} class="btn icon" disabled={i === visible.length - 1} onClick={() => move(m, 1)} aria-label={`Descer ${m.title}`}>↓</button>
                  <button class="btn ghost" onClick={() => setEditing(m.id)}>Editar<span class="sr-only"> {m.title}</span></button>
                  <button class="btn ghost" onClick={() => remove(m)}>Remover<span class="sr-only"> {m.title}</span></button>
                </div>
              </div>
            )}
          </li>
        ))}
      </ol>

      {folder.subjects.length === 0 ? (
        <p class="muted">Cadastre ao menos um assunto para adicionar materiais.</p>
      ) : adding ? (
        <MaterialForm subjects={folder.subjects} documents={documents || []} initial={emptyMaterial(folder.subjects)} submitLabel="Adicionar à fila"
          onSubmit={create} onCancel={() => setAdding(false)} />
      ) : (
        <button class="btn primary" onClick={() => { setError(null); setAdding(true); }}>Adicionar material</button>
      )}
      <ErrorMsg error={error} />
    </section>
  );
}
