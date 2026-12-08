-- Etapa 4: sessão guiada.
-- Plano da sessão (JSON com as etapas), etapa atual e pausa manual.
ALTER TABLE sessions ADD COLUMN plan TEXT;
ALTER TABLE sessions ADD COLUMN current_step INTEGER NOT NULL DEFAULT 0;
ALTER TABLE sessions ADD COLUMN paused INTEGER NOT NULL DEFAULT 0;
CREATE INDEX idx_sessions_user ON sessions(user_id, ended_at);

-- Cada trecho cronometrado aponta para a etapa do plano (pausas manuais também).
ALTER TABLE time_entries ADD COLUMN step_index INTEGER;
CREATE INDEX idx_time_material ON time_entries(material_id);

-- Data de conclusão do material (para a média móvel do fator de ritmo).
ALTER TABLE materials ADD COLUMN completed_at TEXT;
