CREATE TABLE IF NOT EXISTS users_sbis (
 id uuid PRIMARY KEY, name text NOT NULL, email text NOT NULL UNIQUE, password text NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions_sbis (
 token text PRIMARY KEY, user_id uuid NOT NULL REFERENCES users_sbis, expires timestamptz NOT NULL
);
ALTER TABLE users_sbis
 ADD COLUMN IF NOT EXISTS role text NOT NULL DEFAULT 'user' CHECK(role IN ('user','admin')),
 ADD COLUMN IF NOT EXISTS reset_hash text,
 ADD COLUMN IF NOT EXISTS reset_expires timestamptz;
CREATE TABLE IF NOT EXISTS validations (
 id uuid PRIMARY KEY, title text NOT NULL, owner uuid NOT NULL REFERENCES users_sbis,
 started timestamptz NOT NULL DEFAULT now(), ended timestamptz, ngs2 boolean NOT NULL
);
CREATE TABLE IF NOT EXISTS members (
 validation_id uuid REFERENCES validations, user_id uuid REFERENCES users_sbis, PRIMARY KEY(validation_id,user_id)
);
CREATE TABLE IF NOT EXISTS checks (
 validation_id uuid REFERENCES validations, code text NOT NULL,
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','pass','fail','na')),
 note text NOT NULL DEFAULT '', version integer NOT NULL DEFAULT 0,
 editor uuid REFERENCES users_sbis, updated timestamptz, PRIMARY KEY(validation_id,code)
);
CREATE TABLE IF NOT EXISTS requirement_steps (
 code text PRIMARY KEY, steps text NOT NULL, version integer NOT NULL
);
ALTER TABLE checks DROP CONSTRAINT IF EXISTS checks_status_check;
ALTER TABLE checks ADD CONSTRAINT checks_status_check CHECK(status IN ('pending','pass','fail','na','retest'));
ALTER TABLE checks ADD COLUMN IF NOT EXISTS correction_resolved boolean NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS validation_issues (
 id serial PRIMARY KEY, validation_id uuid NOT NULL REFERENCES validations,
 author_id uuid NOT NULL REFERENCES users_sbis, created timestamptz NOT NULL DEFAULT now(),
 title text NOT NULL, description text NOT NULL, module text NOT NULL, steps text NOT NULL,
 expected text NOT NULL, evidence text NOT NULL, ticket text
);
CREATE INDEX IF NOT EXISTS validation_issues_validation_idx ON validation_issues(validation_id);
ALTER TABLE validation_issues ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'pending'
 CHECK(status IN ('pending','corrected'));
