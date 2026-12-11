import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

const migrations = new URL("../drizzle/", import.meta.url);

function migrate(database) {
  const files = readdirSync(migrations).filter(name => name.endsWith(".sql")).sort();
  database.exec("PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; BEGIN IMMEDIATE");
  try {
    const version = database.prepare("PRAGMA user_version").get().user_version;
    if (version > files.length) throw new Error("此数据目录由较新的版本创建，请使用对应版本启动。");
    for (const name of files.slice(version)) {
      database.exec(readFileSync(new URL(name, migrations), "utf8"));
    }
    database.exec(`CREATE TABLE IF NOT EXISTS local_files (key TEXT PRIMARY KEY, content BLOB NOT NULL);
      PRAGMA user_version = ${files.length}; COMMIT`);
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
}

export function openStorage(directory) {
  mkdirSync(directory, { recursive: true });
  const database = new DatabaseSync(join(directory, "workspace.sqlite"));
  try {
    migrate(database);
  } catch (error) {
    database.close();
    throw error;
  }

  const readFile = database.prepare("SELECT content FROM local_files WHERE key = ?");
  const fileSize = database.prepare("SELECT length(content) AS size FROM local_files WHERE key = ?");
  const saveFile = database.prepare(`INSERT INTO local_files (key, content) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET content = excluded.content`);
  const deleteFile = database.prepare("DELETE FROM local_files WHERE key = ?");

  return {
    env: {
      LOCAL_MODE: true,
      DB: {
        prepare(sql) {
          const statement = database.prepare(sql);
          return {
            bind: (...values) => ({
              all: () => ({ results: statement.all(...values) }),
              first: () => statement.get(...values) ?? null,
              run: () => statement.run(...values),
            }),
          };
        },
        batch: statements => statements.map(statement => statement.all()),
      },
      BUCKET: {
        head: key => fileSize.get(key) ?? null,
        get(key) {
          const file = readFile.get(key);
          return file ? { body: file.content, size: file.content.byteLength } : null;
        },
        put: (key, bytes) => saveFile.run(key, Buffer.from(bytes)),
        delete: key => deleteFile.run(key),
      },
    },
    close: () => database.close(),
  };
}
