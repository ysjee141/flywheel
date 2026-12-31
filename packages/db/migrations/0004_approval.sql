-- Approvals (DS-10 5.9, plan 9.5, appendix D.2). A row shows where a request stands; it is no proof of approval:
-- the Executor checks the signature itself (plan 9.5.2). The rules of 0001_init.sql hold here too.

CREATE TABLE approval (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES task(id),
  -- the task's version when it asked: a task that has moved on since is not moved by this request's end
  task_version INTEGER NOT NULL,
  action TEXT NOT NULL,
  payload_json TEXT NOT NULL CHECK (json_valid(payload_json)),
  payload_hash TEXT NOT NULL CHECK (length(payload_hash) = 64),
  view_json TEXT NOT NULL CHECK (json_valid(view_json)),
  nonce TEXT NOT NULL UNIQUE CHECK (length(nonce) >= 22),
  status TEXT NOT NULL CHECK (status IN ('pending','approved','denied','expired','consumed','revoked')),
  requested_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL CHECK (expires_at > requested_at),
  decided_at INTEGER,
  decided_by TEXT,
  credential_id TEXT,
  signature TEXT,
  consumed_at INTEGER,
  outcome TEXT CHECK (outcome IN ('succeeded','failed','unknown')),
  CHECK (status NOT IN ('approved','denied','consumed') OR (decided_at IS NOT NULL AND decided_by IS NOT NULL)),
  CHECK (status NOT IN ('approved','consumed') OR (credential_id IS NOT NULL AND signature IS NOT NULL)),
  CHECK ((status = 'consumed') = (consumed_at IS NOT NULL) AND (status = 'consumed') = (outcome IS NOT NULL))
) STRICT, WITHOUT ROWID;
CREATE INDEX approval_by_status ON approval(status);

CREATE TRIGGER approval_insert_guard BEFORE INSERT ON approval
WHEN NEW.status <> 'pending' OR coalesce(NEW.decided_at, NEW.decided_by, NEW.credential_id, NEW.signature) IS NOT NULL
  OR EXISTS (SELECT 1 FROM approval WHERE id = NEW.id OR nonce = NEW.nonce)
BEGIN SELECT RAISE(ABORT, 'FW-E-CONFLICT'); END;
CREATE TRIGGER approval_fixed_fields BEFORE UPDATE OF id, task_id, task_version, action, payload_json, payload_hash, view_json,
  nonce, requested_at, expires_at ON approval
BEGIN SELECT RAISE(ABORT, 'FW-E-CONFLICT'); END;
-- Every change is one of these steps, and a decision once written stays as it is.
CREATE TRIGGER approval_update_guard BEFORE UPDATE ON approval
WHEN NOT ((OLD.status = 'pending' AND NEW.status IN ('approved','denied','expired','revoked'))
    OR (OLD.status = 'approved' AND NEW.status IN ('consumed','expired','revoked')))
  OR (OLD.status = 'approved' AND (NEW.decided_at IS NOT OLD.decided_at OR NEW.decided_by IS NOT OLD.decided_by
    OR NEW.credential_id IS NOT OLD.credential_id OR NEW.signature IS NOT OLD.signature))
BEGIN SELECT RAISE(ABORT, 'FW-E-CONFLICT'); END;
CREATE TRIGGER approval_no_delete BEFORE DELETE ON approval BEGIN SELECT RAISE(ABORT, 'FW-E-CONFLICT'); END;
