import { useState } from 'preact/hooks';
import { api } from '../api.js';
import { go } from '../router.js';
import { ErrorMsg, Field, Loading, useResource } from '../components/ui.jsx';
import { QuestionBlock, QuestionForm, QuestionGenerator, letter } from '../components/Questions.jsx';

export function QuestoesNav({ current }) {
  const items = [['banco', '#/questoes', 'Banco'], ['erros', '#/questoes/erros', 'Caderno de erros'], ['praticar', '#/questoes/praticar', 'Praticar']];
  return (
    <nav class="subnav" aria-label="Questões">
      {items.map(([k, href, label]) => <a href={href} aria-current={current === k ? 'page' : undefined}>{label}</a>)}
    </nav>
  );
}

// Filtro de pasta e assunto (assuntos da pasta escolhida).
export function ScopeFilter({ folderId, subjectId, onChange }) {
  const [folders] = useResource('/folders');
  const [subjects] = useResource('/subjects');
  const [folder] = useResource(folderId ? `/folders/${folderId}` : '/subjects');
  const scoped = folderId && folder?.subjects ? folder.subjects.map((s) => ({ ...s, id: s.subject_id || s.id })) : subjects;
  return (
    <div class="filters">
      <Field label="Pasta">
        <select value={folderId || ''} onChange={(e) => onChange({ folderId: e.currentTarget.value, subjectId: '' })}>
          <option value="">Todas</option>
          {folders?.map((f) => <option value={f.id}>{f.name}</option>)}
        </select>
      </Field>
      <Field label="Assunto">
        <select value={subjectId || ''} onChange={(e) => onChange({ folderId, subjectId: e.currentTarget.value })}>
          <option value="">Todos</option>
          {scoped?.map((s) => <option value={s.id}>{s.discipline} — {s.name}</option>)}
        </select>
      </Field>
    </div>
  );
}

const qs = (o) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(o)) if (v) p.set(k, v);
  const s = p.toString();
  return s ? `?${s}` : '';
};

export function Questoes({ query }) {
  const folderId = query.pasta || '';
  const subjectId = query.assunto || '';
  const [list, error, reload, setList] = useResource(`/questions${qs({ folder_id: folderId, subject_id: subjectId })}`);
  const [docs] = useResource('/documents');
  const [mode, setMode] = useState(null); // nova | gerar
  const [genDoc, setGenDoc] = useState('');
  const [editing, setEditing] = useState(null);
  const [delError, setDelError] = useState(null);

  async function remove(q) {
    if (!confirm('Apagar esta questão e o histórico de respostas dela?')) return;
    try {
      await api.del(`/questions/${q.id}`);
      setList(list.filter((x) => x.id !== q.id));
    } catch (err) {
      setDelError(err);
    }
  }

  const doc = docs?.find((d) => d.id === genDoc);
  return (
    <>
      <div class="page-head">
        <div>
          <h1>Questões</h1>
          <p class="muted">Cadastre questões ou gere com a IA a partir dos seus PDFs. Erros vão para o caderno e voltam em 1, 7 e 30 dias.</p>
        </div>
        <div class="actions">
          <button class="btn" onClick={() => setMode(mode === 'gerar' ? null : 'gerar')} aria-expanded={mode === 'gerar'}>Gerar de um PDF</button>
          <button class="btn primary" onClick={() => setMode(mode === 'nova' ? null : 'nova')} aria-expanded={mode === 'nova'}>Nova questão</button>
        </div>
      </div>
      <QuestoesNav current="banco" />

      {mode === 'nova' && (
        <section class="card">
          <h2>Nova questão</h2>
          <QuestionForm subjectId={subjectId} onCancel={() => setMode(null)} onSaved={() => { setMode(null); reload(); }} />
        </section>
      )}
      {mode === 'gerar' && (
        <section class="card">
          <h2>Gerar questões de um PDF</h2>
          <Field label="PDF">
            <select value={genDoc} onChange={(e) => setGenDoc(e.currentTarget.value)}>
              <option value="">Escolha o PDF</option>
              {docs?.map((d) => <option value={d.id}>{d.title}</option>)}
            </select>
          </Field>
          {docs && !docs.length && <p class="muted">Envie um PDF em <a href="#/pdfs">PDFs</a> primeiro.</p>}
          {doc && (
            <QuestionGenerator key={doc.id} documentId={doc.id} numPages={doc.pages} from={1} to={Math.min(2, doc.pages || 2)}
              subjectId={subjectId} onCancel={() => setMode(null)} onSaved={() => { setMode(null); reload(); }} />
          )}
        </section>
      )}

      <ScopeFilter folderId={folderId} subjectId={subjectId}
        onChange={(f) => go(`/questoes${qs({ pasta: f.folderId, assunto: f.subjectId })}`)} />
      <ErrorMsg error={delError} />

      {!list ? <Loading error={error} /> : list.length === 0 ? (
        <section class="card empty">
          <p>Nenhuma questão {folderId || subjectId ? 'neste filtro' : 'ainda'}.</p>
          <p class="muted small">Dica: no leitor de PDF, use “Gerar questões” para criar questões das páginas que você acabou de estudar.</p>
        </section>
      ) : (
        <>
          <p class="small muted">{list.length} questão(ões). <a href={`#/questoes/praticar${qs({ pasta: folderId, assunto: subjectId })}`}>Praticar estas →</a></p>
          <ul class="q-list">
            {list.map((q) => (
              <li class="card q-item">
                {editing === q.id ? (
                  <QuestionForm initial={q} onCancel={() => setEditing(null)}
                    onSaved={(nq) => { setList(list.map((x) => (x.id === nq.id ? nq : x))); setEditing(null); }} />
                ) : (
                  <>
                    <div class="q-meta small muted">
                      <span>{q.discipline} — {q.subject_name}{q.board ? ` · ${q.board}` : ''}</span>
                      <span>
                        {q.source === 'ai' && <span class="badge">IA</span>}
                        {q.attempts ? ` ${q.attempts - q.wrong}/${q.attempts} acertos` : ' nunca respondida'}
                      </span>
                    </div>
                    <p class="q-statement clamp">{q.statement}</p>
                    <p class="small muted">Gabarito: {letter(q.answer)}{q.document_title ? ` · ${q.document_title}${q.page ? `, p. ${q.page}` : ''}` : ''}</p>
                    <div class="actions start">
                      <button class="btn ghost" onClick={() => setEditing(q.id)}>Editar</button>
                      <button class="btn ghost danger" onClick={() => remove(q)}>Apagar</button>
                    </div>
                  </>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}

export function Praticar({ query }) {
  const folderId = query.pasta || '';
  const subjectId = query.assunto || '';
  return (
    <>
      <div class="page-head">
        <div>
          <h1>Praticar</h1>
          <p class="muted">Primeiro as questões nunca respondidas, depois as que você errou. Fora de sessão, o tempo não conta nas horas da semana.</p>
        </div>
      </div>
      <QuestoesNav current="praticar" />
      <ScopeFilter folderId={folderId} subjectId={subjectId}
        onChange={(f) => go(`/questoes/praticar${qs({ pasta: f.folderId, assunto: f.subjectId })}`)} />
      <section class="card">
        <QuestionBlock key={`${folderId}|${subjectId}`} folderId={folderId || null} subjectId={subjectId || null} count={10} />
      </section>
    </>
  );
}
