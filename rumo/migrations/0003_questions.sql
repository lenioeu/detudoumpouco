-- Etapa 6: questões e caderno de erros.
ALTER TABLE questions ADD COLUMN page INTEGER;          -- página do trecho de origem no PDF
ALTER TABLE questions ADD COLUMN created_at TEXT;
CREATE INDEX idx_questions_user_subject ON questions(user_id, subject_id);
CREATE INDEX idx_answers_session ON answers(session_id);
CREATE INDEX idx_reviews_item ON reviews(item_type, item_id);
