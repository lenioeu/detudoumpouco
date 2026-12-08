-- Schema D1 (SQLite) do MVP — app de estudo guiado
-- Datas em ISO 8601 (TEXT). Durações em segundos (INTEGER).

-- D1 já aplica chaves estrangeiras por padrão (PRAGMA removido da migração).

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  email TEXT UNIQUE NOT NULL,
  name TEXT,
  default_session_min INTEGER NOT NULL DEFAULT 50,
  review_weekday INTEGER,                 -- 0=domingo … 6=sábado (dia de revisão)
  pace_factor REAL NOT NULL DEFAULT 1.0,  -- tempo_real / tempo_estimado (média móvel)
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Horas disponíveis por dia da semana (rotina)
CREATE TABLE routine (
  user_id TEXT NOT NULL REFERENCES users(id),
  weekday INTEGER NOT NULL,               -- 0..6
  minutes INTEGER NOT NULL,
  PRIMARY KEY (user_id, weekday)
);

-- Concurso perseguido
CREATE TABLE folders (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  name TEXT NOT NULL,                     -- ex.: PGE-ES
  role TEXT,                              -- ex.: Procurador do Estado
  board TEXT,                             -- banca
  exam_date TEXT,
  status TEXT NOT NULL DEFAULT 'previsto',-- previsto|autorizado|banca_definida|edital_publicado|prova_realizada
  archived INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Assuntos são do usuário (progresso compartilhado entre pastas)
CREATE TABLE subjects (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  discipline TEXT NOT NULL,               -- matéria, ex.: Direito Administrativo
  name TEXT NOT NULL,                     -- assunto, ex.: Licitações
  UNIQUE (user_id, discipline, name)
);

-- Pasta × assunto com peso do edital
CREATE TABLE folder_subjects (
  folder_id TEXT NOT NULL REFERENCES folders(id),
  subject_id TEXT NOT NULL REFERENCES subjects(id),
  weight REAL NOT NULL DEFAULT 1.0,       -- peso relativo no edital
  incidence REAL NOT NULL DEFAULT 1.0,    -- incidência na banca (1.0 até existir raio-X)
  PRIMARY KEY (folder_id, subject_id)
);

-- Arquivos do usuário (PDF no R2)
CREATE TABLE documents (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  title TEXT NOT NULL,
  r2_key TEXT NOT NULL,
  pages INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Trechos do PDF mapeados a assuntos
CREATE TABLE document_ranges (
  id TEXT PRIMARY KEY,
  document_id TEXT NOT NULL REFERENCES documents(id),
  subject_id TEXT NOT NULL REFERENCES subjects(id),
  page_start INTEGER NOT NULL,
  page_end INTEGER NOT NULL,
  source TEXT NOT NULL DEFAULT 'user'     -- user|ai
);

-- Fila de materiais da pasta
CREATE TABLE materials (
  id TEXT PRIMARY KEY,
  folder_id TEXT NOT NULL REFERENCES folders(id),
  subject_id TEXT NOT NULL REFERENCES subjects(id),
  kind TEXT NOT NULL,                     -- pdf|video|lei_seca|questoes
  title TEXT NOT NULL,
  document_id TEXT REFERENCES documents(id),
  page_start INTEGER,
  page_end INTEGER,
  url TEXT,
  est_seconds INTEGER NOT NULL,           -- estimativa base
  queue_pos INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pendente',-- pendente|em_andamento|concluido|revisao_rapida
  resume_page INTEGER                     -- onde parou ("Parar aqui")
);
CREATE INDEX idx_materials_queue ON materials(folder_id, status, queue_pos);

-- Sessão de estudo
CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  folder_id TEXT NOT NULL REFERENCES folders(id),
  available_seconds INTEGER NOT NULL,     -- check-in de tempo
  started_at TEXT NOT NULL,
  ended_at TEXT
);

-- Cada trecho cronometrado (etapa, pausa)
CREATE TABLE time_entries (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES sessions(id),
  step TEXT NOT NULL,                     -- revisao|teoria|lei_seca|pausa|questoes|correcao|consolidar
  material_id TEXT REFERENCES materials(id),
  subject_id TEXT REFERENCES subjects(id),
  started_at TEXT NOT NULL,
  ended_at TEXT,
  seconds INTEGER,                        -- preenchido ao fechar
  ended_early INTEGER NOT NULL DEFAULT 0  -- "Terminei antes"
);
CREATE INDEX idx_time_session ON time_entries(session_id);

-- Destaques, anotações e insights no PDF
CREATE TABLE annotations (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  document_id TEXT NOT NULL REFERENCES documents(id),
  subject_id TEXT REFERENCES subjects(id),
  kind TEXT NOT NULL,                     -- highlight|note|insight
  color TEXT,                             -- importante|duvida|cai_em_prova
  page INTEGER NOT NULL,
  rects TEXT NOT NULL,                    -- JSON: [{x,y,w,h}] normalizados 0..1
  quote TEXT,                             -- texto selecionado
  body TEXT,                              -- nota do usuário ou insight
  source TEXT NOT NULL DEFAULT 'user',    -- user|ai
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_annotations_doc ON annotations(document_id, page);

CREATE TABLE flashcards (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  subject_id TEXT REFERENCES subjects(id),
  annotation_id TEXT REFERENCES annotations(id), -- trecho de origem
  front TEXT NOT NULL,
  back TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'user',    -- user|ai
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE questions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  subject_id TEXT NOT NULL REFERENCES subjects(id),
  board TEXT,
  statement TEXT NOT NULL,
  options TEXT NOT NULL,                  -- JSON: ["A ...","B ...",...]
  answer INTEGER NOT NULL,                -- índice da correta
  explanation TEXT,
  negative_command INTEGER NOT NULL DEFAULT 0,
  source TEXT NOT NULL DEFAULT 'user',    -- user|ai
  document_id TEXT REFERENCES documents(id)
);

CREATE TABLE answers (
  id TEXT PRIMARY KEY,
  session_id TEXT REFERENCES sessions(id),
  question_id TEXT NOT NULL REFERENCES questions(id),
  chosen INTEGER NOT NULL,
  correct INTEGER NOT NULL,               -- 0|1
  seconds INTEGER,
  error_reason TEXT,                      -- nao_sabia|confundi|atencao
  answered_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_answers_question ON answers(question_id);

-- Revisão espaçada (erros e flashcards)
CREATE TABLE reviews (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  item_type TEXT NOT NULL,                -- flashcard|question
  item_id TEXT NOT NULL,
  stage INTEGER NOT NULL DEFAULT 0,       -- 0→D+1, 1→D+7, 2→D+30, 3→concluída
  due_date TEXT NOT NULL,
  last_result INTEGER                     -- 0|1
);
CREATE INDEX idx_reviews_due ON reviews(user_id, due_date);

-- Plano semanal por pasta e histórico de reequilíbrio
CREATE TABLE week_plans (
  id TEXT PRIMARY KEY,
  folder_id TEXT NOT NULL REFERENCES folders(id),
  week_start TEXT NOT NULL,               -- segunda-feira
  allocations TEXT NOT NULL,              -- JSON: [{discipline, minutes}]
  reasons TEXT,                           -- JSON: explicações exibidas na prévia
  applied_at TEXT,
  UNIQUE (folder_id, week_start)
);
