-- Outbox, leases and fencing (DS-10 5.5, 5.6; plan 8.7, appendix D.2). The rules of 0001_init.sql hold here too:
-- text keys are WITHOUT ROWID, NOT NULL columns have no DEFAULT, and an insert over an existing key is refused,
-- because REPLACE deletes the old row without firing DELETE triggers.

CREATE TABLE outbox (
  id TEXT PRIMARY KEY,
  event_seq INTEGER NOT NULL REFERENCES event(seq),
  kind TEXT NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  payload_json TEXT NOT NULL CHECK (json_valid(payload_json)),
  status TEXT NOT NULL CHECK (status IN ('pending','sending','sent','dead')),
  attempts INTEGER NOT NULL CHECK (attempts BETWEEN 0 AND 5),
  next_at INTEGER NOT NULL,
  remote_ref TEXT,
  last_error TEXT
) STRICT, WITHOUT ROWID;
CREATE INDEX outbox_due ON outbox(status, next_at);

CREATE TRIGGER outbox_insert_guard BEFORE INSERT ON outbox
WHEN NEW.status <> 'pending' OR NEW.attempts <> 0
  OR EXISTS (SELECT 1 FROM outbox WHERE id = NEW.id OR idempotency_key = NEW.idempotency_key)
BEGIN SELECT RAISE(ABORT, 'FW-E-CONFLICT'); END;
CREATE TRIGGER outbox_fixed_fields BEFORE UPDATE OF id, event_seq, kind, idempotency_key, payload_json ON outbox
BEGIN SELECT RAISE(ABORT, 'FW-E-CONFLICT'); END;
-- sent and dead are final; a row in sending goes back to pending on a failure or at start-up recovery
CREATE TRIGGER outbox_status_guard BEFORE UPDATE OF status ON outbox
WHEN NOT ((OLD.status = 'pending' AND NEW.status = 'sending')
  OR (OLD.status = 'sending' AND NEW.status IN ('pending','sent','dead')))
BEGIN SELECT RAISE(ABORT, 'FW-E-CONFLICT'); END;
-- Every change comes with a status change, so a row is not hurried, relabelled or given extra tries in place.
-- A try is counted only when a send fails (recovery returns sending to pending without one); the 5th failure is dead.
CREATE TRIGGER outbox_update_guard BEFORE UPDATE ON outbox
WHEN NEW.status = OLD.status
  OR NOT (NEW.attempts = OLD.attempts OR (NEW.attempts = OLD.attempts + 1 AND OLD.status = 'sending' AND NEW.status IN ('pending','dead')))
  OR (NEW.status = 'dead') <> (NEW.attempts = 5)
BEGIN SELECT RAISE(ABORT, 'FW-E-CONFLICT'); END;
CREATE TRIGGER outbox_no_delete BEFORE DELETE ON outbox BEGIN SELECT RAISE(ABORT, 'FW-E-CONFLICT'); END;

-- A fence only goes up, one step at a time, and is never removed: an older token must never become the newest again.
CREATE TABLE fence_counter (
  resource TEXT PRIMARY KEY,
  value INTEGER NOT NULL CHECK (value > 0)
) STRICT, WITHOUT ROWID;
CREATE TRIGGER fence_counter_insert_guard BEFORE INSERT ON fence_counter
WHEN NEW.value <> 1 OR EXISTS (SELECT 1 FROM fence_counter WHERE resource = NEW.resource)
BEGIN SELECT RAISE(ABORT, 'FW-E-CONFLICT'); END;
CREATE TRIGGER fence_counter_step BEFORE UPDATE ON fence_counter
WHEN NEW.resource <> OLD.resource OR NEW.value <> OLD.value + 1
BEGIN SELECT RAISE(ABORT, 'FW-E-CONFLICT'); END;
CREATE TRIGGER fence_counter_no_delete BEFORE DELETE ON fence_counter BEGIN SELECT RAISE(ABORT, 'FW-E-CONFLICT'); END;

-- Release deletes the row. Renewal changes expires_at only.
CREATE TABLE lease (
  resource TEXT PRIMARY KEY REFERENCES fence_counter(resource),
  task_id TEXT NOT NULL REFERENCES task(id),
  fence INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
) STRICT, WITHOUT ROWID;
CREATE INDEX lease_by_task ON lease(task_id);
CREATE TRIGGER lease_insert_guard BEFORE INSERT ON lease
WHEN EXISTS (SELECT 1 FROM lease WHERE resource = NEW.resource)
  OR NEW.fence IS NOT (SELECT value FROM fence_counter WHERE resource = NEW.resource)
BEGIN SELECT RAISE(ABORT, 'FW-E-CONFLICT'); END;
CREATE TRIGGER lease_fixed_fields BEFORE UPDATE OF resource, task_id, fence ON lease
BEGIN SELECT RAISE(ABORT, 'FW-E-CONFLICT'); END;
