// Lịch sử các lần chạy, lưu trong một file SQLite.
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';

const JSON_FIELDS = ['input', 'progress', 'summary', 'result', 'state'];
const LIGHT = 'id, tool, title, status, error, summary, created_at, finished_at';

const parse = (row) => {
  if (!row) return null;
  const out = { ...row };
  for (const k of JSON_FIELDS) if (k in out) out[k] = out[k] ? JSON.parse(out[k]) : null;
  return out;
};

/** Nhóm kết quả dùng cho bộ lọc ở trang Lịch sử. */
function matchesOutcome(run, outcome) {
  const s = run.summary || {};
  if (outcome === 'error') return run.status === 'error';
  if (run.status !== 'done') return false;
  if (run.tool === 'lookup') return outcome === 'none' && s.inScope === 0;
  if (outcome === 'mismatch') return s.mismatch > 0;
  if (outcome === 'review') return s.review > 0;
  if (outcome === 'match') return !s.mismatch && !s.review && !s.not_found && (s.exact || s.format || s.reordered) > 0;
  return false;
}

export class Runs {
  constructor(file) {
    this.db = new DatabaseSync(file);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS runs (
        id TEXT PRIMARY KEY, tool TEXT NOT NULL, title TEXT NOT NULL, status TEXT NOT NULL, error TEXT,
        input TEXT, progress TEXT, summary TEXT, result TEXT, state TEXT,
        created_at TEXT NOT NULL, finished_at TEXT
      );
      CREATE INDEX IF NOT EXISTS runs_created ON runs (created_at DESC);
      CREATE TABLE IF NOT EXISTS feedback (
        id TEXT PRIMARY KEY, tool TEXT NOT NULL, kind TEXT NOT NULL, message TEXT NOT NULL,
        run_id TEXT, run_title TEXT, context TEXT, done INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
      );
    `);
    // Lần chạy dở dang của lần mở server trước không thể chạy tiếp.
    this.db.prepare("UPDATE runs SET status = 'error', error = 'Máy chủ đã khởi động lại khi đang chạy. Hãy chạy lại.', finished_at = ? WHERE status IN ('queued', 'running')").run(new Date().toISOString());
  }

  create(tool, title, input) {
    const id = randomUUID();
    this.db.prepare('INSERT INTO runs (id, tool, title, status, input, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(id, tool, title, 'queued', JSON.stringify(input), new Date().toISOString());
    return id;
  }

  update(id, fields) {
    const keys = Object.keys(fields);
    const values = keys.map((k) => (JSON_FIELDS.includes(k) && fields[k] !== null ? JSON.stringify(fields[k]) : fields[k]));
    this.db.prepare(`UPDATE runs SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...values, id);
  }

  finish(id, status, fields = {}) {
    this.update(id, { status, progress: null, finished_at: new Date().toISOString(), ...fields });
  }

  get(id) {
    return parse(this.db.prepare('SELECT * FROM runs WHERE id = ?').get(id));
  }

  status(id) {
    return this.db.prepare('SELECT status FROM runs WHERE id = ?').get(id)?.status ?? null;
  }

  remove(id) {
    this.db.prepare('DELETE FROM runs WHERE id = ?').run(id);
    // Phản hồi vẫn giữ lời người dùng viết, nhưng bỏ tên file và nội dung tài liệu của lần chạy đã xoá.
    this.db.prepare('UPDATE feedback SET run_id = NULL, run_title = NULL, context = NULL WHERE run_id = ?').run(id);
  }

  addFeedback({ tool, kind, message, run, context }) {
    this.db.prepare('INSERT INTO feedback (id, tool, kind, message, run_id, run_title, context, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(randomUUID(), tool, kind, message, run?.id ?? null, run?.title ?? null, context ? JSON.stringify(context) : null, new Date().toISOString());
  }

  listFeedback() {
    return this.db.prepare('SELECT * FROM feedback ORDER BY done, created_at DESC').all()
      .map((f) => {
        const context = f.context ? JSON.parse(f.context) : null;
        if (context && !context.items) {                         // phản hồi lưu trước khi báo được nhiều mục
          const { item: x } = context;
          context.items = x ? [{ title: `Mục ${x.number}: ${x.key}`, level: x.status, lines: [['Kiểm tra', x.value_1 || '(trống)'], ['Đối chiếu', x.value_2 || '(không thấy)']] }] : [];
        }
        return { ...f, done: !!f.done, context };
      });
  }

  setFeedbackDone(id, done) {
    this.db.prepare('UPDATE feedback SET done = ? WHERE id = ?').run(done ? 1 : 0, id);
  }

  removeFeedback(id) {
    this.db.prepare('DELETE FROM feedback WHERE id = ?').run(id);
  }

  list({ tool, from, to, outcome, page = 1, size = 10 }) {
    const where = [];
    const args = [];
    if (tool) { where.push('tool = ?'); args.push(tool); }
    if (from) { where.push('created_at >= ?'); args.push(from); }
    if (to) { where.push('created_at < ?'); args.push(to); }
    const rows = this.db.prepare(`SELECT ${LIGHT} FROM runs ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY created_at DESC`).all(...args).map(parse);
    const hits = outcome ? rows.filter((r) => matchesOutcome(r, outcome)) : rows;
    const any = hits.length > 0 || !!this.db.prepare('SELECT 1 FROM runs LIMIT 1').get();
    return { total: hits.length, any, runs: hits.slice((page - 1) * size, page * size) };
  }
}
