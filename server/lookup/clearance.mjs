// Tra cứu đối chứng: chuẩn hóa nhãn tìm được, lọc theo nhóm trên máy, gán ký hiệu lệnh và ghi chú gợi ý.
import { stripDiacritics } from './vnt.mjs';
import { tagName } from './commands.mjs';

const norm = (s) => stripDiacritics(String(s)).replace(/[^a-z0-9]+/g, ' ').trim();

// Nhận diện trường theo nhãn cột (đã bỏ dấu). Server trả nhãn tiếng Việt; nhãn tiếng Anh để dự phòng.
const FIELD_PATTERNS = {
  name: [/^(nhan hieu|ten nhan( hieu)?|ten|name|trademark|mark|title|tieu de)$/, /^(nhan hieu|ten nhan)/],
  appNo: [/^so don/, /^application( number| no)?$/, /^app/],
  regNo: [/^so (bang|van bang|gcn|dang ky)/, /^registration( number| no)?$/, /^reg/],
  owner: [/^(chu don|chu so huu|chu bang|chu gcn|nguoi nop don)/, /^(owner|applicant|holder)/],
  classes: [/^nhom( sp dv| nice| san pham)?$/, /^nhom/, /^nice/, /^class/],
  status: [/^(trang thai|tinh trang)/, /^status/],
  expiry: [/^(ngay het han|het han|thoi han hieu luc|ngay het hieu luc)/, /^expir/],
  filing: [/^ngay nop/, /^filing/, /^application date/],
  goods: [/^(san pham|danh muc|sp dv|hang hoa)/, /^goods/],
  logo: [/^(mau nhan|logo|hinh)/, /^image/],
  link: [/^(link|deep link|url|ho so|chi tiet)/],
};

function pick(row, field) {
  const keys = Object.keys(row);
  for (const re of FIELD_PATTERNS[field]) {
    const k = keys.find((key) => re.test(norm(key)));
    if (k !== undefined && String(row[k]).trim() !== '') return String(row[k]).trim();
  }
  return '';
}

/** "03, 5, 10, 35" hoặc "Nhóm 03; Nhóm 05" → [3, 5, 10, 35] */
export function parseClasses(text) {
  const out = [];
  for (const m of String(text || '').matchAll(/\b(\d{1,2})\b/g)) {
    const n = Number(m[1]);
    if (n >= 1 && n <= 45 && !out.includes(n)) out.push(n);
  }
  return out;
}

/** Nhận dd/mm/yyyy, dd.mm.yyyy, dd-mm-yyyy, yyyy-mm-dd. Trả về yyyy-mm-dd hoặc ''. */
export function parseDate(text) {
  const s = String(text || '');
  let m = s.match(/\b(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})\b/);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = s.match(/\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})\b/);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return '';
}

export function statusKind(status) {
  const n = norm(status);
  if (!n) return '';
  if (/het hieu luc|het han|expired|ended|cham dut|rut don|tu bo/.test(n)) return 'expired';
  if (/tu choi|refus|reject/.test(n)) return 'refused';
  if (/cap bang|registered|granted|bao ho/.test(n)) return 'granted';
  if (/dang giai quyet|pending|processing|tham dinh|cong bo|chua cong bo|nop don/.test(n)) return 'pending';
  return '';
}

/** "4-0383272-000" → "383272" (cách ghi số bằng trong báo cáo); số đơn giữ nguyên. */
function shortNumber(regNo, appNo) {
  const m = String(regNo).match(/\b4-0*(\d{3,7})-\d{3}\b/);
  if (m) return m[1];
  if (regNo) return regNo;
  return appNo;
}

/** Một dòng kết quả (cột tùy server) → nhãn ứng viên với các trường đã nhận diện. */
export function normalizeCandidate(row) {
  const values = Object.values(row).map((v) => String(v));
  const appNo = pick(row, 'appNo').match(/\b4-\d{4}-\d{4,6}\b/)?.[0] || values.map((v) => v.match(/\b4-\d{4}-\d{4,6}\b/)?.[0]).find(Boolean) || pick(row, 'appNo');
  const regNo = pick(row, 'regNo');
  const classesText = pick(row, 'classes');
  const status = pick(row, 'status');
  const firstKey = Object.keys(row)[0];
  return {
    name: pick(row, 'name') || (firstKey ? String(row[firstKey]) : ''),
    appNo,
    regNo,
    number: shortNumber(regNo, appNo),
    owner: pick(row, 'owner'),
    classes: parseClasses(classesText),
    classesText,
    status,
    statusKind: statusKind(status),
    expiry: parseDate(pick(row, 'expiry')),
    filing: parseDate(pick(row, 'filing')),
    goods: pick(row, 'goods'),
    logo: pick(row, 'logo'),
    link: pick(row, 'link'),
    row,
  };
}

function yearsBefore(isoDay, years) {
  const [y, m, d] = isoDay.split('-').map(Number);
  return `${y - years}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/**
 * Gán ký hiệu, xét phạm vi nhóm và gợi ý ghi chú cho một nhãn ứng viên.
 * Quy tắc phạm vi: nhãn khớp lệnh "mọi nhóm" (L1) được giữ ở bất kỳ nhóm nào;
 * nhãn chỉ khớp lệnh "nhóm liên quan" được giữ khi có ít nhất một nhóm trong danh sách.
 */
export function assess(candidate, { parsedRows, mainClass, mainClasses, relatedClasses, searchDate }) {
  const mains = (Array.isArray(mainClasses) && mainClasses.length ? mainClasses : [mainClass]).filter(Boolean);
  const codes = tagName(candidate.name, parsedRows);
  const allScopeCodes = new Set(parsedRows.filter((r) => r.scope === 'all').map((r) => r.code));
  const scopeClasses = new Set([...mains, ...relatedClasses].filter(Boolean));
  const hasAllScope = codes.some((c) => allScopeCodes.has(c));
  const classKnown = candidate.classes.length > 0;
  const inRelated = candidate.classes.some((c) => scopeClasses.has(c));
  const sameClass = candidate.classes.some((c) => mains.includes(c));

  // Không nhận diện được nhóm thì không dám loại: giữ lại để người tra cứu xem.
  const inScope = hasAllScope || inRelated || !classKnown;

  const notes = [];
  const expired = candidate.statusKind === 'expired' || (!candidate.statusKind && candidate.expiry && candidate.expiry < searchDate);
  if (expired) {
    if (candidate.expiry) notes.push(candidate.expiry < yearsBefore(searchDate, 3) ? 'Hết hạn quá 3 năm' : 'Hết hạn chưa quá 3 năm');
    else notes.push('Hết hiệu lực, chưa rõ ngày');
  } else if (candidate.statusKind === 'refused') notes.push('Đơn bị từ chối');
  if (classKnown && !sameClass) notes.push('Khác nhóm');

  return {
    codes,
    inScope,
    sameClass,
    scopeNote: !classKnown ? 'Chưa đọc được nhóm' : hasAllScope && !inRelated ? 'Ngoài nhóm liên quan (giữ vì khớp L1)' : '',
    suggestedNote: notes.join('; '),
  };
}

const uniq = (arr) => [...new Set(arr)];

/** Gộp nhiều lượt kết quả, bỏ trùng theo số đơn (hoặc tên + số bằng khi thiếu số đơn). */
export function mergeCandidates(lists) {
  const byKey = new Map();
  for (const list of lists) {
    for (const c of list) {
      const key = c.appNo || `${norm(c.name)}|${c.regNo}`;
      const cur = byKey.get(key);
      if (!cur) {
        byKey.set(key, { ...c, sources: [...(c.sources || [])] });
        continue;
      }
      // bản có danh mục sản phẩm thì thay bản chưa có
      const merged = !cur.goods && c.goods ? { ...cur, ...c } : cur;
      merged.sources = uniq([...(cur.sources || []), ...(c.sources || [])]);
      byKey.set(key, merged);
    }
  }
  return [...byKey.values()];
}

/** Xếp: khớp L1 trước, rồi cùng nhóm chính, rồi khớp nhiều lệnh hơn, rồi theo tên. */
export function sortCandidates(list) {
  const rank = (c) => (c.codes.includes('L1') ? 0 : 1) * 100 + (c.sameClass ? 0 : 1) * 10 - Math.min(9, c.codes.length);
  return [...list].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name, 'vi'));
}

export const GRADES = [
  { grade: 'A', label: 'very good', range: '> = 80%', percent: 80 },
  { grade: 'B', label: 'good', range: '70~79%', percent: 70 },
  { grade: 'C', label: 'fairly good', range: '60~69%', percent: 60 },
  { grade: 'D', label: 'fair', range: '51~59%', percent: 51 },
  { grade: 'E', label: 'poor', range: '40~49%', percent: 40 },
  { grade: 'F', label: 'very poor', range: '< 40%', percent: 30 },
];

/**
 * Số nhãn tìm được theo từng dòng lệnh và từng nhóm, như cột "Số kết quả hiển thị" trong bảng lệnh mẫu.
 * Dòng "45 nhóm" đếm một lần cho mọi nhóm; dòng khác đếm riêng từng nhóm chính, rồi gộp các nhóm mở rộng.
 * Chỉ đếm trên các nhãn ứng dụng đã lấy về; `exact` cho biết phần đó đã lấy hết từ server hay chưa.
 * @param {{rows:{code:string,type:string,scope:string,terms:any[]}[], mainClasses:number[], relatedClasses:number[],
 *          candidates:{id:string,codes:string[],classes:number[]}[], exact:{all:boolean, related:boolean}}} args
 */
export function buildBreakdown({ rows, mainClasses, relatedClasses, candidates, exact }) {
  const two = (n) => String(n).padStart(2, '0');
  const groupsFor = (scope) =>
    scope === 'all'
      ? [{ key: 'all', label: '45 nhóm', classes: null }]
      : [
          ...mainClasses.map((c) => ({ key: String(c), label: two(c), classes: [c] })),
          ...(relatedClasses.length ? [{ key: 'related', label: `Mở rộng: ${relatedClasses.map(two).join(', ')}`, classes: relatedClasses }] : []),
        ];
  return rows
    .filter((r) => r.terms.length)
    .map((r) => ({
      code: r.code,
      type: r.type || '',
      scope: r.scope,
      groups: groupsFor(r.scope).map((g) => {
        const hits = candidates.filter((c) => c.codes.includes(r.code) && (g.classes === null || c.classes.some((x) => g.classes.includes(x))));
        return { key: g.key, label: g.label, count: hits.length, exact: r.scope === 'all' ? exact.all : exact.related, ids: hits.map((c) => c.id) };
      }),
    }));
}
