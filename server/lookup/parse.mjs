// Chuyển kết quả tool (JSON có cấu trúc hoặc văn bản tiếng Việt) thành các dòng cho bảng và Excel.
// Server trả gì thì cột theo đó: không gắn cứng tên trường. Không đọc được thì trả rows = [] và giữ nguyên raw.
import { stripDiacritics } from './vnt.mjs';

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const norm = (s) => stripDiacritics(String(s)).replace(/[^a-z0-9]+/g, ' ').trim();

// Thứ tự ưu tiên cột (so khớp trên nhãn đã bỏ dấu, chữ thường).
const COLUMN_PRIORITY = [
  /^(nhan hieu|ten nhan|ten nhan hieu|name|trademark|mark|title|ten)\b/,
  /^(so don|application|app number|application number|so don quoc te)/,
  /^(so bang|so van bang|registration)/,
  /^(chu don|chu so huu|chu bang|owner|applicant|holder)/,
  /^(dia chi|address)/,
  /^(nhom|nice)/,
  /^(trang thai|tinh trang|status)/,
  /^(ngay nop|filing|application date)/,
  /^(ngay cong bo|publication)/,
  /^(ngay cap|registration date|grant)/,
  /^(ngay het han|expir)/,
  /^(dai dien|representative|agent)/,
  /^(san pham|danh muc|goods)/,
  /^(mau nhan|logo|image|hinh)/,
  /^(link|url|deep link|ho so|chi tiet)/,
];

function columnRank(label) {
  const n = norm(label);
  const i = COLUMN_PRIORITY.findIndex((re) => re.test(n));
  return i === -1 ? COLUMN_PRIORITY.length : i;
}

function orderColumns(rows) {
  const seen = [];
  for (const r of rows) for (const k of Object.keys(r)) if (!seen.includes(k)) seen.push(k);
  return seen
    .map((label, idx) => ({ label, idx, rank: columnRank(label) }))
    .sort((a, b) => a.rank - b.rank || a.idx - b.idx)
    .map((c) => c.label);
}

function cleanValue(v) {
  return String(v ?? '')
    .replace(/!?\[([^\]]*)\]\((https?:\/\/[^)\s]+)\)/g, '$2') // [xem](url) → url
    .replace(/\*\*|__|`/g, '')
    .replace(/\s+\n/g, '\n')
    .trim();
}

function flatten(obj, prefix = '', depth = 0, out = {}) {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v === null || v === undefined) out[key] = '';
    else if (Array.isArray(v)) {
      out[key] = v
        .map((x) => (isPlainObject(x) ? Object.values(flatten(x, '', depth + 1)).filter(Boolean).join(' – ') : String(x)))
        .join('; ');
    } else if (isPlainObject(v)) {
      if (depth < 2) flatten(v, key, depth + 1, out);
      else out[key] = JSON.stringify(v);
    } else out[key] = String(v);
  }
  return out;
}

function findRecordArray(node, depth = 0) {
  if (Array.isArray(node)) {
    return node.length && node.every(isPlainObject) ? { arr: node, parent: null } : null;
  }
  if (!isPlainObject(node) || depth > 4) return null;
  let best = null;
  for (const v of Object.values(node)) {
    const hit = findRecordArray(v, depth + 1);
    if (hit && (!best || hit.arr.length > best.arr.length)) best = { arr: hit.arr, parent: hit.parent ?? node };
  }
  return best;
}

function totalFromObject(obj) {
  if (!isPlainObject(obj)) return null;
  for (const [k, v] of Object.entries(obj)) {
    if (/^(total|total_?count|total_?hits|total_?results|count)$/i.test(k) && Number.isFinite(Number(v))) return Number(v);
  }
  return null;
}

function fromStructured(data, format) {
  if (data === undefined || data === null) return null;
  const hit = findRecordArray(data);
  if (!hit) return null;
  return {
    format,
    rows: hit.arr.map((o) => flatten(o)),
    total: totalFromObject(hit.parent) ?? totalFromObject(data),
  };
}

function fromJsonText(text) {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = (fenced ? fenced[1] : text).trim();
  if (!/^[[{]/.test(candidate)) return null;
  try {
    return fromStructured(JSON.parse(candidate), 'json');
  } catch {
    return null;
  }
}

function splitTableRow(line) {
  const cells = line.trim().replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/);
  return cells.map((c) => cleanValue(c.replace(/\\\|/g, '|')));
}

function fromMarkdownTable(text) {
  const lines = text.split(/\r?\n/);
  let best = null;
  for (let i = 0; i < lines.length - 1; i++) {
    if (!/^\s*\|.+\|\s*$/.test(lines[i])) continue;
    if (!/^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(lines[i + 1])) continue;
    const header = splitTableRow(lines[i]);
    const rows = [];
    let j = i + 2;
    for (; j < lines.length && /^\s*\|.*\|\s*$/.test(lines[j]); j++) {
      const cells = splitTableRow(lines[j]);
      const row = {};
      header.forEach((h, c) => {
        row[h || `Cột ${c + 1}`] = cells[c] ?? '';
      });
      rows.push(row);
    }
    if (rows.length && (!best || rows.length > best.length)) best = rows;
    i = j;
  }
  return best ? { format: 'table', rows: best, total: null } : null;
}

const LABEL_RE = /^\s*(?:[-*•]\s*)?(?:\*\*|__)?([^:*_\n|]{1,48}?)(?:\*\*|__)?\s*:\s*(?:\*\*|__)?\s*(.*)$/;
const HEADER_RE = /^\s*(?:#{1,6}\s+|\d+[.)]\s+)(.+)$/;

function parseLabel(line) {
  const m = line.match(LABEL_RE);
  if (!m) return null;
  const label = cleanValue(m[1]);
  if (!label || /^https?$/i.test(label) || /\/\//.test(m[1])) return null;
  return { label, value: cleanValue(m[2]) };
}

/** Văn bản dạng khối "Nhãn: giá trị" (mỗi bản ghi một khối) hoặc mỗi bản ghi một dòng ngăn bằng " | ". */
function fromBlocks(text) {
  const lines = text.replace(/```[a-z]*\n?/gi, '').split(/\r?\n/);
  const blocks = [];
  let cur = null;
  const push = () => {
    if (cur && Object.keys(cur.fields).length) blocks.push(cur);
    cur = null;
  };
  const start = (title) => {
    push();
    cur = { title: title ? cleanValue(title) : '', fields: {}, last: null };
  };
  const addField = (label, value) => {
    if (!cur) start('');
    if (label in cur.fields) start(''); // nhãn lặp lại: bản ghi mới bắt đầu mà không có dòng ngăn
    cur.fields[label] = value;
    cur.last = label;
  };

  for (const rawLine of lines) {
    const line = rawLine.trimEnd();
    if (!line.trim() || /^\s*(-{3,}|={3,}|\*{3,})\s*$/.test(line)) {
      push();
      continue;
    }
    // Một bản ghi trên một dòng: "1. TÊN | Số đơn: … | Chủ đơn: …"
    if (line.includes(' | ')) {
      const segs = line.replace(/^\s*(?:\d+[.)]\s+|[-*•]\s+)/, '').split(/\s+\|\s+/);
      const labeled = segs.map(parseLabel);
      if (labeled.filter(Boolean).length >= 2) {
        start('');
        segs.forEach((seg, i) => {
          if (labeled[i]) addField(labeled[i].label, labeled[i].value);
          else if (i === 0) cur.title = cleanValue(seg);
        });
        push();
        continue;
      }
    }
    const header = line.match(HEADER_RE);
    if (header) {
      const asField = parseLabel(header[1]);
      start(asField ? '' : header[1]);
      if (asField) addField(asField.label, asField.value);
      continue;
    }
    const field = parseLabel(line);
    if (field) {
      addField(field.label, field.value);
      continue;
    }
    // Dòng văn bản thường: tiêu đề của khối mới, hoặc phần nối tiếp của trường trước đó.
    if (!cur) start(line.replace(/^\s*[-*•]\s+/, ''));
    else if (cur.last) cur.fields[cur.last] += `\n${cleanValue(line)}`;
    else if (!cur.title) cur.title = cleanValue(line);
  }
  push();
  if (!blocks.length) return null;

  // Giữ các khối cùng "dạng" với khối nhiều trường nhất (một bản ghi đầy đủ): chia sẻ ít nhất 2 nhãn với nó.
  // Cách này loại phần mở đầu kiểu "total: 3 / trang: 1" kể cả khi chỉ có một bản ghi.
  const reference = blocks.reduce((a, b) => (Object.keys(b.fields).length > Object.keys(a.fields).length ? b : a));
  const common = new Set(Object.keys(reference.fields));
  let records = common.size >= 3 ? blocks.filter((b) => Object.keys(b.fields).filter((k) => common.has(k)).length >= 2) : [];
  if (!records.length) return null;

  const hasNameField = [...common].some((k) => columnRank(k) === 0);
  const rows = records.map((b) => {
    const row = {};
    if (b.title && !hasNameField) row['Nhãn hiệu'] = b.title.replace(/^\d+[.)]\s+/, '');
    else if (b.title) row['Tiêu đề'] = b.title;
    return Object.assign(row, b.fields);
  });
  return { format: 'blocks', rows, total: null };
}

function totalFromText(text) {
  const patterns = [
    /\btotal\b\**\s*[=:]\s*\**\s*([\d.,]+)/i,
    /tổng(?:\s+số)?(?:\s+kết\s+quả)?\**\s*[=:]?\s*\**\s*([\d.,]+)/i,
    /tìm\s+thấy\s+\**([\d.,]+)/i,
  ];
  for (const re of patterns) {
    const m = text.match(re);
    if (m) {
      const n = Number(m[1].replace(/[.,]/g, ''));
      if (Number.isFinite(n)) return n;
    }
  }
  return null;
}

/** @returns {{format:string, rows:Record<string,string>[], columns:string[], total:number|null, raw:string}} */
export function parseResult({ text = '', structured } = {}) {
  const found =
    fromStructured(structured, 'structured') ||
    (text && (fromJsonText(text) || fromMarkdownTable(text) || fromBlocks(text))) ||
    null;
  const rows = found?.rows ?? [];
  return {
    format: found?.format ?? 'raw',
    rows,
    columns: orderColumns(rows),
    total: found?.total ?? totalFromText(text),
    raw: text,
  };
}

/** Số đơn dạng 4-YYYY-NNNNN đầu tiên trong một dòng (để gọi get_trademark_detail). */
export function findApplicationNumber(row) {
  for (const v of Object.values(row || {})) {
    const m = String(v).match(/\b4-\d{4}-\d{4,6}\b/);
    if (m) return m[0];
  }
  return null;
}
