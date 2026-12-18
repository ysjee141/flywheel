-- Task state machine, event chain, idempotency (DS-10 5.3, 5.4, 6; plan 8.3, appendix D.2).
-- Triggers catch code mistakes. They are no boundary against the database owner (plan 8.3 rule 8).
-- Tables with a text key are WITHOUT ROWID: a hidden rowid would be one more key to overwrite a row through.
-- NOT NULL columns have no DEFAULT: REPLACE resolution turns a NULL into the default past every trigger; without one it aborts.

CREATE TABLE task (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  parent_id TEXT REFERENCES task(id),
  plan_id TEXT,
  kind TEXT NOT NULL CHECK (kind IN ('feature','bugfix','docs','research','prd','design','plan','decision')),
  workflow_id TEXT NOT NULL,
  step_id TEXT,
  envelope_approval_id TEXT,
  state TEXT NOT NULL CHECK (state IN ('draft','ready','running','verifying','reviewing','awaiting_approval','merging',
    'done','failed','cancelled','blocked')),
  resume_state TEXT CHECK (resume_state IN ('ready','verifying','reviewing','awaiting_approval')),
  risk TEXT NOT NULL CHECK (risk IN ('R0','R1','R2','R3')),
  tainted INTEGER NOT NULL CHECK (tainted IN (0,1)),
  spec_json TEXT NOT NULL CHECK (json_valid(spec_json)),
  base_sha TEXT,
  head_sha TEXT,
  vault_version TEXT,
  attempt INTEGER NOT NULL CHECK (attempt >= 0),
  review_round INTEGER NOT NULL CHECK (review_round BETWEEN 0 AND 3),
  budget_micro_usd INTEGER NOT NULL CHECK (budget_micro_usd >= 0),
  run_id TEXT,
  pid INTEGER,
  pid_started_at INTEGER,
  version INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  CHECK ((state = 'blocked') = (resume_state IS NOT NULL))
) STRICT, WITHOUT ROWID;
CREATE INDEX task_by_state ON task(state, updated_at);
CREATE INDEX task_by_parent ON task(parent_id);

CREATE TABLE task_dependency (
  task_id TEXT NOT NULL REFERENCES task(id),
  depends_on TEXT NOT NULL REFERENCES task(id),
  PRIMARY KEY (task_id, depends_on),
  CHECK (task_id <> depends_on)
) STRICT, WITHOUT ROWID;

CREATE TABLE event (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id TEXT REFERENCES task(id),
  type TEXT NOT NULL,
  actor TEXT NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  payload_json TEXT NOT NULL CHECK (json_valid(payload_json)),
  prev_hash TEXT NOT NULL,
  hash TEXT NOT NULL UNIQUE,
  at INTEGER NOT NULL
) STRICT;
CREATE INDEX event_by_task ON event(task_id, seq);

CREATE TABLE idempotency (
  key TEXT PRIMARY KEY,
  request_sha256 TEXT NOT NULL,
  response_json TEXT NOT NULL CHECK (json_valid(response_json)),
  created_at INTEGER NOT NULL
) STRICT, WITHOUT ROWID;

-- The 27 fixed pairs. The other 4 of the 31 are blocked -> resume_state, in task_state_guard.
CREATE TABLE task_transition (
  from_state TEXT NOT NULL,
  to_state TEXT NOT NULL,
  PRIMARY KEY (from_state, to_state)
) STRICT, WITHOUT ROWID;
INSERT INTO task_transition(from_state, to_state) VALUES
  ('draft','ready'), ('draft','cancelled'),
  ('ready','running'), ('ready','cancelled'), ('ready','failed'),
  ('running','verifying'), ('running','ready'), ('running','blocked'), ('running','cancelled'),
  ('verifying','reviewing'), ('verifying','running'), ('verifying','ready'), ('verifying','blocked'), ('verifying','cancelled'),
  ('reviewing','ready'), ('reviewing','awaiting_approval'), ('reviewing','merging'), ('reviewing','blocked'), ('reviewing','cancelled'),
  ('awaiting_approval','merging'), ('awaiting_approval','cancelled'), ('awaiting_approval','blocked'),
  ('merging','done'), ('merging','verifying'), ('merging','failed'), ('merging','blocked'),
  ('blocked','cancelled');
CREATE TRIGGER task_transition_no_insert BEFORE INSERT ON task_transition BEGIN SELECT RAISE(ABORT, 'FW-E-TRANSITION'); END;
CREATE TRIGGER task_transition_no_update BEFORE UPDATE ON task_transition BEGIN SELECT RAISE(ABORT, 'FW-E-TRANSITION'); END;
CREATE TRIGGER task_transition_no_delete BEFORE DELETE ON task_transition BEGIN SELECT RAISE(ABORT, 'FW-E-TRANSITION'); END;

CREATE TRIGGER task_state_guard BEFORE UPDATE OF state ON task
WHEN NOT EXISTS (SELECT 1 FROM task_transition WHERE from_state = OLD.state AND to_state = NEW.state)
  AND NOT (OLD.state = 'blocked' AND NEW.state = OLD.resume_state)
BEGIN SELECT RAISE(ABORT, 'FW-E-TRANSITION'); END;

-- A task may not resume past the state it stopped in, or blocked would skip verification and review.
CREATE TRIGGER task_resume_guard BEFORE UPDATE OF state, resume_state ON task
WHEN (NEW.state = 'blocked') <> (NEW.resume_state IS NOT NULL)
  OR (NEW.state = 'blocked' AND NOT CASE OLD.state
    WHEN 'blocked' THEN NEW.resume_state = OLD.resume_state
    WHEN 'running' THEN NEW.resume_state = 'ready'
    WHEN 'verifying' THEN NEW.resume_state IN ('ready','verifying')
    WHEN 'reviewing' THEN NEW.resume_state IN ('ready','verifying','reviewing')
    ELSE NEW.resume_state IN ('ready','verifying','reviewing','awaiting_approval') END)
BEGIN SELECT RAISE(ABORT, 'FW-E-TRANSITION'); END;

CREATE TRIGGER task_risk_guard BEFORE UPDATE OF risk ON task
WHEN NEW.risk < OLD.risk BEGIN SELECT RAISE(ABORT, 'FW-E-RISK-LOWER'); END;

CREATE TRIGGER task_taint_guard BEFORE UPDATE OF tainted ON task
WHEN OLD.tainted = 1 AND NEW.tainted = 0 BEGIN SELECT RAISE(ABORT, 'FW-E-TAINT'); END;
CREATE TRIGGER task_taint_inherit AFTER INSERT ON task
WHEN NEW.tainted = 0 AND (SELECT tainted FROM task WHERE id = NEW.parent_id) = 1
BEGIN UPDATE task SET tainted = 1 WHERE id = NEW.id; END;
-- One recursive query, so it does not depend on PRAGMA recursive_triggers.
CREATE TRIGGER task_taint_spread AFTER UPDATE OF tainted ON task
WHEN NEW.tainted = 1 AND OLD.tainted = 0
BEGIN UPDATE task SET tainted = 1 WHERE tainted = 0 AND id IN (
  WITH RECURSIVE d(id) AS (SELECT id FROM task WHERE parent_id = NEW.id
    UNION SELECT t.id FROM task t JOIN d ON t.parent_id = d.id) SELECT id FROM d); END;

CREATE TRIGGER task_fixed_fields BEFORE UPDATE OF id, parent_id, spec_json ON task
BEGIN SELECT RAISE(ABORT, 'FW-E-CONFLICT'); END;
CREATE TRIGGER task_no_delete BEFORE DELETE ON task BEGIN SELECT RAISE(ABORT, 'FW-E-CONFLICT'); END;

-- REPLACE deletes the old row without firing DELETE triggers, so an insert over an existing key is refused first.
CREATE TRIGGER task_insert_guard BEFORE INSERT ON task
WHEN NEW.state <> 'draft' OR EXISTS (SELECT 1 FROM task WHERE id = NEW.id)
BEGIN SELECT RAISE(ABORT, 'FW-E-CONFLICT'); END;
CREATE TRIGGER event_insert_guard BEFORE INSERT ON event
WHEN EXISTS (SELECT 1 FROM event WHERE seq = NEW.seq OR idempotency_key = NEW.idempotency_key OR hash = NEW.hash)
BEGIN SELECT RAISE(ABORT, 'FW-E-CONFLICT'); END;
CREATE TRIGGER event_no_update BEFORE UPDATE ON event BEGIN SELECT RAISE(ABORT, 'FW-E-CONFLICT'); END;
-- a stored response is replayed as the result; rows may only be deleted, after 30 days (DS-10 6)
CREATE TRIGGER idempotency_insert_guard BEFORE INSERT ON idempotency
WHEN EXISTS (SELECT 1 FROM idempotency WHERE key = NEW.key) BEGIN SELECT RAISE(ABORT, 'FW-E-CONFLICT'); END;
CREATE TRIGGER idempotency_no_update BEFORE UPDATE ON idempotency BEGIN SELECT RAISE(ABORT, 'FW-E-CONFLICT'); END;
CREATE TRIGGER event_no_delete BEFORE DELETE ON event BEGIN SELECT RAISE(ABORT, 'FW-E-CONFLICT'); END;
