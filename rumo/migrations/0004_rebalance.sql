-- Etapa 8: reequilíbrio semanal. Assunto dominado sai da fila da pasta (só volta em revisão).
ALTER TABLE folder_subjects ADD COLUMN mastered_at TEXT;
CREATE INDEX idx_week_plans_folder ON week_plans(folder_id, week_start);
