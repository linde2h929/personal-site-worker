CREATE TABLE projects (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  url TEXT,
  cover_key TEXT,
  cover_type TEXT,
  visible INTEGER NOT NULL DEFAULT 1 CHECK (visible IN (0, 1)),
  revision TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX projects_owner_visibility ON projects (owner, visible, id);
