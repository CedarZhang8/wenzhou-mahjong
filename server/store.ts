import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { Material } from "./fairness.js";
import { roster } from "./chat.js";
export class Store {
  private db: DatabaseSync;
  readonly chatSeats;
  constructor(path: string) {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec(
      "PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS rooms(id TEXT PRIMARY KEY, data TEXT NOT NULL); CREATE TABLE IF NOT EXISTS materials(id TEXT PRIMARY KEY, data TEXT NOT NULL); CREATE TABLE IF NOT EXISTS archives(id TEXT PRIMARY KEY, data TEXT NOT NULL, expires INTEGER NOT NULL);",
    );
    this.chatSeats = roster(this.db);
  }
  transaction<T>(work: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = work();
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }
  save(room: { id: string }) {
    this.db
      .prepare(
        "INSERT INTO rooms VALUES(?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data",
      )
      .run(room.id, JSON.stringify(room));
  }
  loadAll(): unknown[] {
    return this.db
      .prepare("SELECT data FROM rooms")
      .all()
      .map((r) => JSON.parse(r.data as string));
  }
  material(id: string, create: () => Material): Material {
    const row = this.db
      .prepare("SELECT data FROM materials WHERE id=?")
      .get(id);
    if (row) return JSON.parse(row.data as string);
    const m = create();
    this.db
      .prepare("INSERT INTO materials VALUES(?,?)")
      .run(id, JSON.stringify(m));
    return m;
  }
  archive(id: string, data: unknown, expires: number) {
    this.db
      .prepare(
        "INSERT INTO archives VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data,expires=excluded.expires",
      )
      .run(id, JSON.stringify(data), expires);
  }
  getArchive(id: string): unknown | null {
    const r = this.db.prepare("SELECT data FROM archives WHERE id=?").get(id);
    return r ? JSON.parse(r.data as string) : null;
  }
  remove(id: string) {
    this.db.prepare("DELETE FROM rooms WHERE id=?").run(id);
  }
  purge(now: number) {
    this.db.prepare("DELETE FROM archives WHERE expires<=?").run(now);
    this.db.exec(
      "DELETE FROM materials WHERE id NOT IN (SELECT json_extract(data,'$.round.id') FROM rooms WHERE json_extract(data,'$.round.id') IS NOT NULL)",
    );
  }
  close() {
    this.db.close();
  }
}
