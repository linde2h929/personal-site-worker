CREATE TABLE bookmarks (
  id INTEGER PRIMARY KEY,
  owner TEXT NOT NULL,
  name TEXT NOT NULL,
  url TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX bookmarks_owner ON bookmarks (owner);
--> statement-breakpoint
CREATE TABLE tasks (
  id INTEGER PRIMARY KEY,
  owner TEXT NOT NULL,
  title TEXT NOT NULL,
  due_on TEXT,
  completed INTEGER NOT NULL DEFAULT 0 CHECK (completed IN (0, 1))
);
--> statement-breakpoint
CREATE INDEX tasks_owner_status ON tasks (owner, completed, due_on);
