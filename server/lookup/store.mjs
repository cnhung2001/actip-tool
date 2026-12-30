// Lưu trên đĩa: cache kết quả gốc của từng lượt gọi (để tra lại không tốn lượt), bộ đếm lượt theo ngày/tháng,
// và vài thiết lập nhớ lại (nhóm liên quan theo từng nhóm chính, số kết quả mỗi trang đã dùng được).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const pad = (n) => String(n).padStart(2, '0');
const localDay = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

function sortKeys(v) {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys(v[k])]));
  return v;
}

export class Store {
  constructor(dir, { dailyLimit = 20, monthlyLimit = 100 } = {}) {
    this.dir = dir;
    this.cacheDir = path.join(dir, 'cache');
    this.dailyLimit = dailyLimit;
    this.monthlyLimit = monthlyLimit;
    fs.mkdirSync(this.cacheDir, { recursive: true });
  }

  // ----- tệp JSON nhỏ -----
  _read(name, fallback) {
    try {
      return JSON.parse(fs.readFileSync(path.join(this.dir, name), 'utf8'));
    } catch {
      return fallback;
    }
  }

  _write(name, data) {
    const file = path.join(this.dir, name);
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
    fs.renameSync(tmp, file);
  }

  // ----- cache theo (tool, tham số) -----
  key(tool, args) {
    return crypto.createHash('sha1').update(JSON.stringify({ tool, args: sortKeys(args) })).digest('hex');
  }

  getCached(tool, args) {
    try {
      return JSON.parse(fs.readFileSync(path.join(this.cacheDir, `${this.key(tool, args)}.json`), 'utf8'));
    } catch {
      return null;
    }
  }

  putCached(tool, args, payload) {
    const entry = { tool, args, savedAt: new Date().toISOString(), ...payload };
    const file = path.join(this.cacheDir, `${this.key(tool, args)}.json`);
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(entry));
    fs.renameSync(tmp, file);
    return entry;
  }

  // ----- bộ đếm lượt (chỉ đếm lượt gọi qua ứng dụng này) -----
  usage() {
    const days = this._read('usage.json', { days: {} }).days || {};
    const today = localDay();
    const month = today.slice(0, 7);
    const usedToday = days[today] || 0;
    const usedMonth = Object.entries(days).reduce((sum, [d, n]) => (d.startsWith(month) ? sum + n : sum), 0);
    return {
      date: today,
      today: usedToday,
      month: usedMonth,
      dailyLimit: this.dailyLimit,
      monthlyLimit: this.monthlyLimit,
      leftToday: Math.max(0, this.dailyLimit - usedToday),
      leftMonth: Math.max(0, this.monthlyLimit - usedMonth),
    };
  }

  /** @returns {string|null} lý do không được gọi thêm, hoặc null nếu còn lượt */
  blockReason(n = 1) {
    const u = this.usage();
    if (u.today + n > u.dailyLimit) return `Đã dùng ${u.today}/${u.dailyLimit} lượt hôm nay. Chờ sang ngày mai, hoặc nâng VNT_DAILY_LIMIT trong .env nếu hạn mức thật cao hơn.`;
    if (u.month + n > u.monthlyLimit) return `Đã dùng ${u.month}/${u.monthlyLimit} lượt tháng này. Chờ sang tháng sau, hoặc nâng VNT_MONTHLY_LIMIT trong .env nếu hạn mức thật cao hơn.`;
    return null;
  }

  record(n = 1) {
    const data = this._read('usage.json', { days: {} });
    data.days = data.days || {};
    const today = localDay();
    data.days[today] = (data.days[today] || 0) + n;
    this._write('usage.json', data);
  }

  // ----- thiết lập nhớ lại -----
  settings() {
    return this._read('settings.json', {});
  }

  saveSettings(patch) {
    const next = { ...this.settings(), ...patch };
    this._write('settings.json', next);
    return next;
  }
}
