// API cho màn hình "Tra cứu đối chứng": lập kế hoạch gọi (ít lượt nhất), chạy, lọc trên máy, xuất file.
import { CODE_DEFS, DEFAULT_MAX_TERMS, analyzeMark, generateCommandTable, parseRow, buildMergedQuery } from './commands.mjs';
import { parseResult } from './parse.mjs';
import { normalizeCandidate, assess, mergeCandidates, sortCandidates, parseClasses, buildBreakdown, GRADES } from './clearance.mjs';
import { buildReportDocx, buildCommandsDocx, decodeImage } from './report.mjs';
import { buildXlsx } from './xlsx.mjs';
import { stripDiacritics } from './vnt.mjs';

const str = (v, max = 500) => (typeof v === 'string' || typeof v === 'number' ? String(v).trim().slice(0, max) : '');
const pad2 = (n) => String(n).padStart(2, '0');
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
};
const slugify = (s) => stripDiacritics(s).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'nhan-hieu';
const listOf = (v) => (Array.isArray(v) ? v : String(v || '').split(/[\n,;]+/)).map((s) => String(s).trim()).filter(Boolean);

// Nhóm liên quan mặc định lấy từ bảng lệnh mẫu của người dùng (nhóm 03). Nhóm khác: người dùng nhập một lần, ứng dụng nhớ lại.
const SEED_RELATED = { 3: [1, 5, 21, 35, 40, 42, 44] };
const PAGE_SIZE_LADDER = [100, 50, 30, 20, 15, 10];

export function createClearanceApi({ store, session, paidCall }) {
  /** Nhóm liên quan đã nhớ cho đúng tổ hợp nhóm chính này; chưa có thì gộp của từng nhóm chính. */
  function relatedFor(mainClasses) {
    const mains = (Array.isArray(mainClasses) ? mainClasses : [mainClasses]).filter(Boolean);
    const saved = store.settings().related || {};
    const exact = saved[mains.join(',')];
    if (exact) return exact.filter((c) => !mains.includes(c));
    const union = mains.flatMap((c) => saved[c] || SEED_RELATED[c] || []);
    return [...new Set(union)].filter((c) => !mains.includes(c)).sort((a, b) => a - b);
  }

  function readInput(body) {
    const input = body.input && typeof body.input === 'object' ? body.input : {};
    // Nhóm chính có thể là một hoặc nhiều nhóm: "03", "20 & 37", "29, 30, 35".
    const mainClasses = parseClasses(Array.isArray(input.mainClasses) ? input.mainClasses.join(',') : str(input.mainClass, 120));
    const mainClass = mainClasses[0] || 0;
    const relatedClasses = parseClasses(Array.isArray(input.relatedClasses) ? input.relatedClasses.join(',') : str(input.relatedClasses, 300)).filter((c) => !mainClasses.includes(c));
    return {
      mark: str(input.mark, 200),
      mainClass,
      mainClasses,
      relatedClasses,
      goods: str(input.goods, 4000),
      applicant: str(input.applicant, 300),
      searchDate: /^\d{4}-\d{2}-\d{2}$/.test(str(input.searchDate, 10)) ? str(input.searchDate, 10) : today(),
    };
  }

  function readRows(body) {
    const rows = Array.isArray(body.rows) ? body.rows : [];
    return rows
      .filter((r) => r && typeof r === 'object' && /^L\d{1,2}$/.test(str(r.code, 4)))
      .slice(0, 20)
      .map((r) => parseRow({ code: str(r.code, 4), type: str(r.type, 120), terms: str(r.terms, 6000), scope: r.scope === 'all' ? 'all' : 'related' }));
  }

  /** Số kết quả mỗi trang: .env > mức đã dùng được lần trước > mức tối đa khai trong schema > thang thử dần. */
  function pageSizeCandidates() {
    const fromEnv = Number.parseInt(process.env.VNT_PAGE_SIZE || '', 10);
    if (fromEnv > 0) return [fromEnv];
    const known = store.settings().pageSize;
    // Schema sinh tự động đôi khi ghi mức tối đa là số nguyên lớn nhất: chỉ tin khi con số hợp lý.
    const declared = session.tools.get('search_trademarks')?.inputSchema?.properties?.page_size?.maximum;
    const schemaMax = declared > 0 && declared <= 1000 ? declared : null;
    const first = known || schemaMax || PAGE_SIZE_LADDER[0];
    return [first, ...PAGE_SIZE_LADDER.filter((n) => n < first)];
  }

  function buildPlan(parsedRows, input, { includeGoods, pageSize }) {
    const active = parsedRows.filter((r) => r.terms.length);
    const allScope = active.filter((r) => r.scope === 'all');
    const relatedScope = active.filter((r) => r.scope === 'related');
    const classes = [...new Set([...input.mainClasses, ...input.relatedClasses])].filter(Boolean).sort((a, b) => a - b);
    const base = { page_size: pageSize, include_goods_services: includeGoods ? true : undefined };
    const mk = (id, label, rows, extra = {}) => {
      const merged = buildMergedQuery(rows);
      return { id, label, codes: rows.map((r) => r.code), query: merged.query, sent: merged.sent, original: merged.original, args: { query: merged.query, ...base, ...extra } };
    };
    const plan = {};
    if (active.length) plan.U = mk('U', 'Một câu gộp, mọi nhóm (lọc nhóm trên máy)', active);
    if (allScope.length) plan.A = mk('A', 'Lệnh "45 nhóm", không lọc nhóm', allScope);
    if (relatedScope.length && classes.length) {
      plan.B = mk('B', `Lệnh nhóm liên quan, lọc nhóm ${classes.map(pad2).join(', ')} ở server`, relatedScope, {
        nice_class: classes.map(pad2).join(', '),
        include_related_classes: false,
      });
    }
    return plan;
  }

  function pageParamName() {
    const props = session.tools.get('search_trademarks')?.inputSchema?.properties || {};
    return ['page', 'page_number', 'page_index'].find((k) => k in props) || null;
  }

  /** Gọi search_trademarks; nếu server từ chối page_size thì thử mức nhỏ hơn (lỗi tham số không bị trừ lượt). */
  async function searchWithPageSize(args, { refresh }) {
    let last;
    for (const size of pageSizeCandidates()) {
      const r = await paidCall('search_trademarks', { ...args, page_size: size }, { refresh });
      if (r.ok) {
        if (!r.fromCache && store.settings().pageSize !== size) store.saveSettings({ pageSize: size });
        return { ...r, pageSize: size };
      }
      last = r;
      if (!(r.toolError && /page[_ ]?size|so ket qua|kich thuoc trang/i.test(stripDiacritics(r.error || '')))) break;
    }
    return last;
  }

  // ----- /api/clearance/words: tách nhãn thành từng từ và gợi ý thành phần chính (không gọi server) -----
  function wordsOf(body) {
    return { status: 200, body: { ok: true, ...analyzeMark(str(body.mark, 200)) } };
  }

  // ----- /api/clearance/commands -----
  function commands(body) {
    const mark = str(body.mark, 200);
    if (!mark) return { status: 400, body: { ok: false, error: 'Nhập nhãn hiệu trước khi sinh bảng lệnh.' } };
    const mainClasses = parseClasses(str(body.mainClass, 120));
    // Thành phần chính của nhãn nhiều từ: người dùng chọn ở bước 1; không gửi thì dùng gợi ý mặc định.
    const main =
      body.main && typeof body.main === 'object' && Array.isArray(body.main.words)
        ? { words: body.main.words.slice(0, 20).map((w) => str(w, 60)), mode: body.main.mode === 'separate' ? 'separate' : 'together' }
        : undefined;
    const fromEnv = Number.parseInt(process.env.VNT_MAX_TERMS || '', 10);
    const table = generateCommandTable({
      mark,
      readings: listOf(body.readings),
      meanings: listOf(body.meanings),
      main,
      maxTerms: fromEnv > 0 ? fromEnv : DEFAULT_MAX_TERMS,
    });
    return {
      status: 200,
      body: { ok: true, rows: table.rows, notes: table.notes, main: table.main, relatedClasses: relatedFor(mainClasses) },
    };
  }

  // ----- /api/clearance/preview: không gọi server, chỉ cho biết sẽ gửi gì và tốn mấy lượt -----
  function preview(body) {
    const input = readInput(body);
    const parsedRows = readRows(body);
    const pageSize = pageSizeCandidates()[0];
    const plan = buildPlan(parsedRows, input, { includeGoods: body.includeGoods !== false, pageSize });
    const steps = Object.values(plan).map((s) => ({
      id: s.id,
      label: s.label,
      codes: s.codes,
      query: s.query,
      length: s.query.length,
      sent: s.sent,
      original: s.original,
      niceClass: s.args.nice_class || '',
      cached: !!store.getCached('search_trademarks', cleanArgs(s.args)),
    }));
    return {
      status: 200,
      body: {
        ok: true,
        steps,
        pageSize,
        pageSizeKnown: !!(store.settings().pageSize || Number.parseInt(process.env.VNT_PAGE_SIZE || '', 10) > 0),
        warnings: parsedRows.flatMap((r) => r.warnings),
        usage: store.usage(),
      },
    };
  }

  // ----- /api/clearance/run -----
  /** onProgress(bước, dữ liệu): 'connect' | 'search' {id, label} | 'filter'. */
  async function run(body, onProgress = () => {}) {
    const input = readInput(body);
    if (!input.mark) return { status: 400, body: { ok: false, error: 'Nhập nhãn hiệu.' } };
    if (!input.mainClasses.length) return { status: 400, body: { ok: false, error: 'Nhập nhóm chính (1 đến 45; nhiều nhóm thì cách nhau bằng dấu phẩy).' } };
    const parsedRows = readRows(body);
    if (!parsedRows.some((r) => r.terms.length)) return { status: 400, body: { ok: false, error: 'Bảng lệnh đang trống.' } };

    const wantedSteps = (Array.isArray(body.steps) ? body.steps : ['U']).map((s) => str(s, 2)).filter((s) => ['U', 'A', 'B'].includes(s));
    const bPages = Math.min(10, Math.max(1, Number.parseInt(body.bPages, 10) || 1));
    const refresh = !!body.refresh;
    const includeGoods = body.includeGoods !== false;

    // nhớ nhóm liên quan cho lần sau
    const savedRelated = store.settings().related || {};
    const relatedKey = input.mainClasses.join(',');
    if (JSON.stringify(savedRelated[relatedKey] || null) !== JSON.stringify(input.relatedClasses)) {
      store.saveSettings({ related: { ...savedRelated, [relatedKey]: input.relatedClasses } });
    }

    // Cần schema của tool để biết mức page_size và tham số trang. Mất mạng vẫn chạy tiếp được nếu kết quả đã có trong cache.
    onProgress('connect');
    await session.ensure().catch(() => {});

    const ctx = { parsedRows, mainClasses: input.mainClasses, relatedClasses: input.relatedClasses, searchDate: input.searchDate };
    const allScopeCodes = new Set(parsedRows.filter((r) => r.scope === 'all').map((r) => r.code));
    const calls = [];
    const lists = [];
    let failure = null;

    for (const id of wantedSteps) {
      const plan = buildPlan(parsedRows, input, { includeGoods, pageSize: pageSizeCandidates()[0] });
      const step = plan[id];
      if (!step) continue;
      const pages = id === 'B' ? bPages : 1;
      for (let page = 1; page <= pages; page++) {
        const args = { ...step.args };
        if (page > 1) {
          const pageParam = pageParamName();
          if (!pageParam) break;
          args[pageParam] = page;
        }
        onProgress('search', { id, label: step.label, page });
        let r;
        try {
          r = await searchWithPageSize(args, { refresh });
        } catch (err) {
          failure = { error: err.message || String(err), missingKey: !!err.missingKey, authFailed: !!err.authFailed };
          break;
        }
        if (!r.ok) {
          failure = { error: r.error, toolError: !!r.toolError, quotaBlocked: !!r.quotaBlocked, step: id };
          break;
        }
        const parsed = parseResult({ text: r.text, structured: r.structured });
        const cands = parsed.rows.map((row) => ({ ...normalizeCandidate(row), sources: [id] }));
        lists.push(cands);
        // Trang xếp theo độ liên quan và lệnh "45 nhóm" có trọng số cao nhất, nên các nhãn khớp nhóm lệnh đó phải
        // nằm liền nhau ở đầu trang. Chỉ khi thấy đúng như vậy (và sau chúng còn nhãn khác) mới coi là đã lấy đủ.
        const hasAll = cands.map((c) => assess(c, ctx).codes.some((code) => allScopeCodes.has(code)));
        const firstOther = hasAll.indexOf(false);
        const allScopeAtTop = firstOther !== -1 && !hasAll.slice(firstOther).includes(true);
        calls.push({
          id,
          page,
          label: step.label,
          query: step.query,
          niceClass: step.args.nice_class || '',
          pageSize: r.pageSize,
          total: parsed.total,
          fetched: cands.length,
          format: parsed.format,
          fromCache: !!r.fromCache,
          savedAt: r.savedAt || null,
          ms: r.ms,
          allScopeComplete: parsed.total === null || parsed.total <= cands.length || allScopeAtTop,
          raw: r.text,
        });
        if (parsed.total !== null && page * (r.pageSize || cands.length || 1) >= parsed.total) break;
        if (!cands.length) break;
      }
      if (failure) break;
    }

    onProgress('filter');
    const merged = mergeCandidates(lists).map((c, i) => {
      const a = assess(c, ctx);
      return { id: c.appNo || `row-${i}`, ...c, ...a };
    });
    const candidates = sortCandidates(merged);

    // Còn thiếu gì? Chỉ xét lượt mới nhất của từng loại.
    const lastOf = (id) => [...calls].reverse().find((c) => c.id === id);
    const u = lastOf('U');
    const b = lastOf('B');
    const fetchedB = calls.filter((c) => c.id === 'B').reduce((n, c) => n + c.fetched, 0);
    const overflow = {
      uRemaining: u && u.total !== null ? Math.max(0, u.total - u.fetched) : 0,
      uAllScopeComplete: u ? u.allScopeComplete : true,
      bRemaining: b && b.total !== null ? Math.max(0, b.total - fetchedB) : 0,
      bPagesFetched: calls.filter((c) => c.id === 'B').length,
      canPage: !!pageParamName(),
    };

    // Số kết quả theo từng dòng lệnh và từng nhóm. "Đủ" = phần đó đã lấy hết từ server, không chỉ trang đầu.
    const done = (c) => !!c && c.total !== null && c.fetched >= c.total;
    const a = lastOf('A');
    const uDone = done(u);
    const exact = {
      all: uDone || done(a) || (!!u && u.total !== null && u.allScopeComplete),
      related: uDone || (!!b && b.total !== null && fetchedB >= b.total),
    };
    const breakdown = buildBreakdown({ rows: parsedRows, mainClasses: input.mainClasses, relatedClasses: input.relatedClasses, candidates, exact });

    return {
      status: 200,
      body: {
        ok: !failure || calls.length > 0,
        failure,
        error: failure && !calls.length ? failure.error : undefined,
        missingKey: failure?.missingKey,
        authFailed: failure?.authFailed,
        input,
        calls,
        candidates,
        counts: {
          fetched: merged.length,
          inScope: merged.filter((c) => c.inScope).length,
          outOfScope: merged.filter((c) => !c.inScope).length,
        },
        overflow,
        breakdown,
        warnings: parsedRows.flatMap((r) => r.warnings),
        usage: store.usage(),
      },
    };
  }

  // ----- xuất file -----
  function selections(body) {
    const list = Array.isArray(body.citations) ? body.citations : [];
    return list
      .filter((c) => c && typeof c === 'object')
      .slice(0, 200)
      .map((c) => ({ name: str(c.name, 300), number: str(c.number, 60), classes: str(c.classes, 200), grade: str(c.grade, 2).toUpperCase(), note: str(c.note, 300) }));
  }

  async function reportDocx(body) {
    const input = readInput(body);
    const buffer = await buildReportDocx({
      ...input,
      image: decodeImage(body.image),
      distinctiveness: str(body.distinctiveness, 300),
      conclusionPercent: str(body.conclusionPercent, 6),
      citations: selections(body),
    });
    return { filename: `bao-cao-tra-cuu_${slugify(input.mark)}_${input.searchDate}.docx`, buffer };
  }

  /** Kết quả theo dòng lệnh và nhóm do trang gửi lại (lấy từ lượt chạy gần nhất), kèm các đối chứng đang chọn. */
  function readResults(body, input) {
    const r = body.results && typeof body.results === 'object' ? body.results : null;
    if (!r || !Array.isArray(r.breakdown) || !r.breakdown.length) return null;
    const scope = new Set([...input.mainClasses, ...input.relatedClasses]);
    const cited = new Map();
    (Array.isArray(r.cited) ? r.cited : []).slice(0, 200).forEach((c, i) => {
      if (!c || typeof c !== 'object') return;
      const classes = parseClasses(Array.isArray(c.classes) ? c.classes.join(',') : str(c.classes, 300));
      const shown = classes.filter((x) => scope.has(x));
      cited.set(str(c.id, 80), { no: i + 1, name: str(c.name, 200), number: str(c.number, 60), classes: (shown.length ? shown : classes).map(pad2).join(', ') });
    });
    const byCode = new Map();
    for (const row of r.breakdown.slice(0, 20)) {
      if (!row || typeof row !== 'object' || !Array.isArray(row.groups)) continue;
      byCode.set(str(row.code, 4), row.groups.slice(0, 60).map((g) => {
        const ids = (Array.isArray(g.ids) ? g.ids : []).slice(0, 5000).map((id) => str(id, 80));
        return {
          label: str(g.label, 200),
          count: Math.max(0, Number.parseInt(g.count, 10) || 0),
          exact: !!g.exact,
          cited: ids.filter((id) => cited.has(id)).map((id) => cited.get(id)),
        };
      }));
    }
    const num = (v) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : null);
    return { byCode, fetched: num(r.fetched), total: num(r.total), searchDate: input.searchDate };
  }

  async function commandsDocx(body) {
    const input = readInput(body);
    const rows = (Array.isArray(body.rows) ? body.rows : []).slice(0, 20).map((r) => ({
      code: str(r.code, 4),
      type: str(r.type, 120) || CODE_DEFS.find((d) => d.code === r.code)?.type || '',
      terms: str(r.terms, 6000),
      scope: r.scope === 'all' ? 'all' : 'related',
    }));
    // Có kết quả tra cứu thì thêm hai cột "Số kết quả" và "Đối chứng" theo từng nhóm.
    const results = readResults(body, input);
    const buffer = await buildCommandsDocx({ ...input, image: decodeImage(body.image), rows, results });
    return { filename: `bang-lenh-tra-cuu${results ? '-kem-ket-qua' : ''}_${slugify(input.mark)}.docx`, buffer };
  }

  function dataXlsx(body) {
    const input = readInput(body);
    const cands = (Array.isArray(body.candidates) ? body.candidates : []).filter((c) => c && typeof c === 'object').slice(0, 5000);
    const isUrl = (v) => /^https?:\/\/\S+$/.test(String(v || ''));
    const link = (v) => (isUrl(v) ? { text: String(v), link: String(v) } : str(v, 2000));
    const sheets = [
      {
        name: 'Dữ liệu',
        headers: ['STT', 'Ký hiệu', 'Đối chứng', 'Nhãn', 'Số đơn', 'Số bằng', 'Nhóm', 'Trạng thái', 'Ngày nộp', 'Ngày hết hạn', 'Chủ đơn', 'Đánh giá', 'Ghi chú', 'Trong phạm vi nhóm', 'Sản phẩm/dịch vụ', 'Mẫu nhãn', 'Link'],
        widths: [6, 14, 10, 30, 16, 16, 16, 18, 12, 13, 36, 9, 28, 12, 60, 16, 16],
        rows: cands.map((c, i) => [
          i + 1,
          Array.isArray(c.codes) ? c.codes.join(', ') : '',
          c.selected ? 'x' : '',
          str(c.name, 500),
          str(c.appNo, 40),
          str(c.regNo, 40),
          str(c.classesText, 200),
          str(c.status, 100),
          str(c.filing, 12),
          str(c.expiry, 12),
          str(c.owner, 500),
          str(c.grade, 2),
          str(c.note, 300),
          c.inScope ? 'Có' : 'Không',
          str(c.goods, 30000),
          link(c.logo),
          link(c.link),
        ]),
      },
      {
        name: 'Bảng lệnh',
        headers: ['Ký hiệu', 'Loại lệnh tra cứu', 'Câu lệnh', 'Phạm vi nhóm'],
        widths: [9, 30, 80, 30],
        autoFilter: false,
        rows: (Array.isArray(body.rows) ? body.rows : []).slice(0, 20).map((r) => [
          str(r.code, 4),
          str(r.type, 120),
          str(r.terms, 6000),
          r.scope === 'all' ? '45 nhóm' : `${input.mainClasses.map(pad2).join(', ')}${input.relatedClasses.length ? `. Mở rộng: ${input.relatedClasses.map(pad2).join(', ')}` : ''}`,
        ]),
      },
      {
        name: 'Thông tin tra cứu',
        headers: ['Mục', 'Giá trị'],
        widths: [30, 90],
        autoFilter: false,
        rows: [
          ['Nhãn hiệu', input.mark],
          ['Nhóm chính', input.mainClasses.map(pad2).join(', ')],
          ['Nhóm liên quan', input.relatedClasses.map(pad2).join(', ')],
          ['Sản phẩm/dịch vụ', input.goods],
          ['Chủ đơn', input.applicant],
          ['Ngày tra cứu', input.searchDate],
          ['Nguồn dữ liệu', 'VietnamTrademark.net qua MCP'],
          ...(Array.isArray(body.calls) ? body.calls : []).slice(0, 20).flatMap((c, i) => [
            [`Lượt ${i + 1}`, `${str(c.label, 200)}${c.fromCache ? ' (lấy từ cache, không trừ lượt)' : ''}`],
            [`Lượt ${i + 1}: câu truy vấn`, str(c.query, 30000)],
            [`Lượt ${i + 1}: tổng theo server / đã lấy`, `${c.total ?? 'không rõ'} / ${c.fetched ?? ''}`],
          ]),
        ],
      },
    ];
    const raw = (Array.isArray(body.calls) ? body.calls : []).map((c, i) => `===== Lượt ${i + 1}: ${str(c.label, 200)} =====\n${typeof c.raw === 'string' ? c.raw : ''}`).join('\n\n');
    if (raw.trim()) sheets.push({ name: 'Kết quả gốc', rows: raw.split(/\r?\n/).map((line) => [line]), widths: [80], freezeHeader: false, autoFilter: false });
    return { filename: `du-lieu-tra-cuu_${slugify(input.mark)}_${input.searchDate}.xlsx`, buffer: buildXlsx(sheets) };
  }

  return { words: wordsOf, commands, preview, run, reportDocx, commandsDocx, dataXlsx, relatedFor, grades: GRADES };
}

/** Bỏ tham số rỗng để khóa cache ổn định. */
export function cleanArgs(args) {
  return Object.fromEntries(Object.entries(args).filter(([, v]) => v !== undefined && v !== null && v !== ''));
}
