import Database from 'better-sqlite3';
export const db = new Database(process.env.DB_FILE ?? 'interlock.db');
db.pragma('journal_mode = WAL');
db.exec(`
CREATE TABLE IF NOT EXISTS junctions(id TEXT PRIMARY KEY, state TEXT NOT NULL, ctrl TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS events(event_id TEXT PRIMARY KEY, junction_id TEXT, received_at INTEGER);
CREATE TABLE IF NOT EXISTS vehicle_seq(junction_id TEXT, vehicle_id TEXT, last_seq INTEGER, PRIMARY KEY(junction_id, vehicle_id));
CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER, junction_id TEXT, type TEXT, direction TEXT, mode TEXT, detail TEXT);
CREATE TRIGGER IF NOT EXISTS audit_no_update BEFORE UPDATE ON audit BEGIN SELECT RAISE(ABORT,'audit log is immutable'); END;
CREATE TRIGGER IF NOT EXISTS audit_no_delete BEFORE DELETE ON audit BEGIN SELECT RAISE(ABORT,'audit log is immutable'); END;`);

export const transaction = <T>(fn: () => T): T => db.transaction(fn)();

export const saveJunction = (id: string, state: unknown, ctrl: unknown) =>
  db.prepare('INSERT OR REPLACE INTO junctions VALUES (?,?,?)').run(id, JSON.stringify(state), JSON.stringify(ctrl));
export const loadJunctions = () =>
  (db.prepare('SELECT * FROM junctions').all() as any[]).map(r => ({ state: JSON.parse(r.state), ctrl: JSON.parse(r.ctrl) }));
export const hasEvent = (id: string) => !!db.prepare('SELECT 1 FROM events WHERE event_id=?').get(id);
export const markEvent = (id: string, j: string) => db.prepare('INSERT INTO events VALUES (?,?,?)').run(id, j, Date.now());
export const getSeq = (j: string, v: string): number | undefined =>
  (db.prepare('SELECT last_seq FROM vehicle_seq WHERE junction_id=? AND vehicle_id=?').get(j, v) as any)?.last_seq;
export const setSeq = (j: string, v: string, n: number) =>
  db.prepare('INSERT OR REPLACE INTO vehicle_seq VALUES (?,?,?)').run(j, v, n);
export const writeAudit = (j: string, type: string, direction: string | null, mode: string, detail: string) =>
  db.prepare('INSERT INTO audit(ts,junction_id,type,direction,mode,detail) VALUES (?,?,?,?,?,?)').run(Date.now(), j, type, direction, mode, detail);
export function history(j: string, f: { type?: string; direction?: string; mode?: string; limit?: number }) {
  const w = ['junction_id=?']; const a: any[] = [j];
  for (const k of ['type', 'direction', 'mode'] as const) if (f[k]) { w.push(`${k}=?`); a.push(f[k]); }
  return db.prepare(`SELECT * FROM audit WHERE ${w.join(' AND ')} ORDER BY id DESC LIMIT ?`).all(...a, Math.min(f.limit ?? 100, 500));
}
