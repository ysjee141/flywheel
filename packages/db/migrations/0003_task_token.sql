-- Task tokens for agent.sock (DS-10 5.8, plan 5.4.6 rule 1). Only the token's SHA-256 is kept. A task gets a new
-- token for each run, so the key is the hash and at most one token of a task is live. The rules of 0001_init.sql
-- hold here too.

CREATE TABLE task_token (
  token_sha256 TEXT PRIMARY KEY CHECK (length(token_sha256) = 64),
  task_id TEXT NOT NULL REFERENCES task(id),
  issued_at INTEGER NOT NULL,
  revoked_at INTEGER
) STRICT, WITHOUT ROWID;
CREATE INDEX task_token_by_task ON task_token(task_id);

CREATE TRIGGER task_token_insert_guard BEFORE INSERT ON task_token
WHEN NEW.revoked_at IS NOT NULL
  OR EXISTS (SELECT 1 FROM task_token WHERE token_sha256 = NEW.token_sha256)
  OR EXISTS (SELECT 1 FROM task_token WHERE task_id = NEW.task_id AND revoked_at IS NULL)
BEGIN SELECT RAISE(ABORT, 'FW-E-CONFLICT'); END;
-- the only change is revoking a live token; a revoked one stays revoked
CREATE TRIGGER task_token_update_guard BEFORE UPDATE ON task_token
WHEN NEW.token_sha256 IS NOT OLD.token_sha256 OR NEW.task_id IS NOT OLD.task_id OR NEW.issued_at IS NOT OLD.issued_at
  OR OLD.revoked_at IS NOT NULL
BEGIN SELECT RAISE(ABORT, 'FW-E-CONFLICT'); END;
CREATE TRIGGER task_token_no_delete BEFORE DELETE ON task_token BEGIN SELECT RAISE(ABORT, 'FW-E-CONFLICT'); END;
