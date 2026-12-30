// MCP giả chạy cục bộ để thử giao diện mà không tốn lượt.
// MỌI BẢN GHI Ở ĐÂY ĐỀU LÀ DỮ LIỆU BỊA (tên, số đơn, chủ đơn), không phải nhãn hiệu thật.
//
//   MOCK_AUTH=bearer|xapikey   MOCK_KEY=test-key   PORT=8787
//   MOCK_FORMAT=blocks|lines|table|structured|json|prose   (dạng văn bản trả về)
//   MOCK_MAX_PAGE=50           (page_size lớn hơn mức này bị từ chối như lỗi tham số)
//   MOCK_NOISE=70              (số nhãn nhiễu khớp lệnh quét rộng ở nhóm không liên quan)
import http from 'node:http';
import { z } from 'zod';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { normalizeTerm, termMatches, nameTokens } from '../server/lookup/commands.mjs';

const MODE = process.env.MOCK_AUTH || 'bearer';
const KEY = process.env.MOCK_KEY || 'test-key';
const PORT = Number(process.env.PORT || 8787);
const FORMAT = process.env.MOCK_FORMAT || 'blocks';
const MAX_PAGE = Number(process.env.MOCK_MAX_PAGE || 50);
const NOISE = Number(process.env.MOCK_NOISE || 70);

// ---------- dữ liệu bịa ----------
const GOODS = {
  1: 'hóa chất dùng trong công nghiệp', 3: 'mỹ phẩm; nước hoa; son môi', 5: 'dược phẩm; thực phẩm chức năng', 9: 'phần mềm máy tính',
  10: 'thiết bị y tế', 12: 'xe máy; phụ tùng xe', 21: 'dụng cụ trang điểm; bàn chải', 25: 'quần áo; giày dép', 30: 'cà phê; bánh kẹo',
  35: 'mua bán mỹ phẩm; quảng cáo', 40: 'gia công mỹ phẩm', 42: 'thiết kế phần mềm', 44: 'dịch vụ thẩm mỹ viện',
};
const seed = [
  // tên, nhóm, trạng thái, ngày nộp, ngày hết hạn
  ['WITHAT DEMO', [3], 'Cấp bằng', '2020-03-01', '2030-03-01'],
  ['Withât Beauty GIẢ', [3, 44], 'Đang giải quyết', '2026-05-20', ''],
  ['WITH HAT GIẢ', [25], 'Cấp bằng', '2019-06-10', '2029-06-10'],
  ['WITHTHAT TEST', [9], 'Đang giải quyết', '2026-02-11', ''],
  ['HATWITH GIẢ', [30], 'Cấp bằng', '2021-01-15', '2031-01-15'],
  ['VITHAX', [3, 5, 10, 35], 'Hết hiệu lực', '2010-01-05', '2020-01-05'],
  ['VITHA GIẢ', [3], 'Hết hiệu lực', '2015-08-01', '2025-08-01'],
  ['WITATEXA', [5], 'Cấp bằng', '2018-04-04', '2028-04-04'],
  ['WITHUSA GIẢ', [5], 'Cấp bằng', '2017-09-09', '2027-09-09'],
  ['WITHME GIẢ', [3], 'Cấp bằng', '2022-12-12', '2032-12-12'],
  ['WHITEHAT GIẢ', [42], 'Cấp bằng', '2021-07-07', '2031-07-07'],
  ['WITHOT GIẢ', [21], 'Từ chối', '2024-03-03', ''],
  ['VITHAT PHARMA GIẢ', [5, 35], 'Cấp bằng', '2020-10-10', '2030-10-10'],
  ['WEETHAT GIẢ', [1], 'Đang giải quyết', '2026-08-08', ''],
  ['SWITHAT GIẢ', [40], 'Cấp bằng', '2019-11-11', '2029-11-11'],
  ['KITHAT GIẢ', [12], 'Cấp bằng', '2020-02-02', '2030-02-02'],
  ['WITHAL GIẢ', [3], 'Hết hiệu lực', '2012-05-05', '2022-05-05'],
  ['HỦ TIẾU VÍ DỤ', [43], 'Cấp bằng', '2021-03-07', '2031-03-07'],
  ['MẪU THỬ HU', [9], 'Hết hiệu lực', '2011-01-27', '2021-01-27'],
  // nhãn nhiều từ (bịa) để thử bảng lệnh theo thành phần chính, ví dụ tra "Lam Khê Coffee"
  ['LAM KHÊ GIẢ', [30], 'Cấp bằng', '2021-04-04', '2031-04-04'],
  ['LAMKHE GIẢ', [43], 'Đang giải quyết', '2026-03-03', ''],
  ['KHÊ LAM GIẢ', [30], 'Cấp bằng', '2019-09-09', '2029-09-09'],
  ['LAM KHUÊ GIẢ', [30], 'Cấp bằng', '2020-06-06', '2030-06-06'],
  ['LÂM KHÊ TEA GIẢ', [30, 32], 'Đang giải quyết', '2026-07-07', ''],
  ['LAM THỦY KHÊ GIẢ', [32], 'Cấp bằng', '2018-02-02', '2028-02-02'],
  ['LAMKHEX GIẢ', [30], 'Hết hiệu lực', '2013-05-05', '2023-05-05'],
  ['LAM KHÊ COFFEE GIẢ', [12], 'Cấp bằng', '2022-08-08', '2032-08-08'],
  ['KHE SANH COFFEE GIẢ', [30], 'Cấp bằng', '2021-11-11', '2031-11-11'],
  ['COFFEE HOUSE GIẢ', [43], 'Cấp bằng', '2020-12-12', '2030-12-12'],
  ['LAN KHE GIẢ', [35], 'Cấp bằng', '2022-02-02', '2032-02-02'],
];
// nhãn nhiễu: khớp lệnh quét rộng (*ihat*, ?w???at*) nhưng phần lớn nằm ở nhóm không liên quan
const noiseClasses = [12, 25, 5, 9, 30, 25, 5, 5, 12, 25];
for (let i = 1; i <= NOISE; i++) {
  seed.push([i % 2 ? `MIHATO${i} GIẢ` : `SWEETAT${i} GIẢ`, [noiseClasses[i % noiseClasses.length]], i % 3 ? 'Cấp bằng' : 'Đang giải quyết', '2022-01-01', i % 3 ? '2032-01-01' : '']);
}
const DATA = seed.map(([name, classes, status, filed, expiry], i) => {
  const n = String(i + 1).padStart(5, '0');
  return {
    name,
    app: `4-2099-${n}`,
    reg: status === 'Cấp bằng' || status === 'Hết hiệu lực' ? `4-0${String(999000 + i + 1)}-000` : '',
    owner: `Chủ đơn giả số ${i + 1} (dữ liệu giả)`,
    classes,
    status,
    filed,
    expiry,
    goods: classes.map((c) => `Nhóm ${String(c).padStart(2, '0')}: ${GOODS[c] || 'hàng hóa khác'} (dữ liệu giả)`).join('; '),
    logo: `https://example.com/logo/4-2099-${n}.png`,
    link: `https://example.com/ho-so/4-2099-${n}`,
    tokens: nameTokens(name),
  };
});

// ---------- đánh giá câu truy vấn kiểu Lucene (đủ cho các câu ứng dụng sinh ra) ----------
function splitTopLevelOr(q) {
  const parts = [];
  let depth = 0;
  let inQuote = false;
  let cur = '';
  const toks = q.split(/(\s+)/);
  for (const t of toks) {
    if (/^\s+$/.test(t)) { cur += t; continue; }
    if (t === 'OR' && depth === 0 && !inQuote) { parts.push(cur.trim()); cur = ''; continue; }
    for (const ch of t) {
      if (ch === '"') inQuote = !inQuote;
      else if (!inQuote && ch === '(') depth++;
      else if (!inQuote && ch === ')') depth--;
    }
    cur += t;
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts;
}

function compile(q) {
  if (/[\/:]/.test(q)) throw new Error('Tham số query sai cú pháp: ký tự / hoặc : phải đặt trong ngoặc kép.');
  const clauses = [];
  for (const part of splitTopLevelOr(q)) {
    // nhóm (+a +b): một điều kiện, mọi vế phải cùng có mặt
    const whole = normalizeTerm(part);
    if (whole.kind === 'all') { clauses.push({ term: whole, boost: Number(part.match(/\^([\d.]+)$/)?.[1] || 1) }); continue; }
    const group = part.match(/^\((.*)\)(?:\^([\d.]+))?$/s);
    if (group) {
      for (const inner of splitTopLevelOr(group[1])) clauses.push({ term: normalizeTerm(inner), boost: Number(group[2] || 1) });
    } else {
      const boost = part.match(/\^([\d.]+)$/);
      // câu không có OR tường minh: các từ cách nhau bằng khoảng trắng cũng là OR
      const pieces = part.match(/"[^"]*"(?:~\d*)?(?:\^[\d.]+)?|\S+/g) || [];
      for (const piece of pieces) clauses.push({ term: normalizeTerm(piece), boost: Number(piece.match(/\^([\d.]+)$/)?.[1] || (pieces.length === 1 && boost ? boost[1] : 1)) });
    }
  }
  return clauses.filter((c) => c.term.kind !== 'skip' && c.term.kind !== 'raw');
}

function search(a) {
  const clauses = compile(a.query);
  const classFilter = a.nice_class ? [...String(a.nice_class).matchAll(/\d{1,2}/g)].map((m) => Number(m[0])) : null;
  const hits = [];
  for (const rec of DATA) {
    if (classFilter && !rec.classes.some((c) => classFilter.includes(c))) continue;
    if (a.status && !String(a.status).split(',').map((s) => s.trim()).includes(rec.status)) continue;
    let score = 0;
    for (const c of clauses) if (termMatches(c.term, rec.tokens) || (c.term.kind === 'phrase' && c.term.words.join('-') === rec.app)) score += c.boost;
    if (score > 0) hits.push({ rec, score });
  }
  hits.sort((x, y) => y.score - x.score || x.rec.name.localeCompare(y.rec.name));
  const size = a.page_size ?? 10;
  const page = a.page ?? 1;
  return { total: hits.length, page, rows: hits.slice((page - 1) * size, page * size).map((h) => h.rec) };
}

function render({ total, page, rows }, a) {
  const cls = (r) => r.classes.map((c) => String(c).padStart(2, '0')).join(', ');
  if (FORMAT === 'structured') {
    return {
      content: [{ type: 'text', text: `Tìm thấy ${total} nhãn.` }],
      structuredContent: { total, page, items: rows.map((r) => ({ ten_nhan: r.name, so_don: r.app, so_bang: r.reg, chu_don: r.owner, nhom: r.classes, trang_thai: r.status, ngay_nop: r.filed, ngay_het_han: r.expiry, san_pham_dich_vu: a.include_goods_services ? r.goods : undefined, mau_nhan: r.logo, link: r.link })) },
    };
  }
  let text;
  if (FORMAT === 'json') {
    text = JSON.stringify({ total, page, results: rows.map((r) => ({ 'Nhãn hiệu': r.name, 'Số đơn': r.app, 'Số bằng': r.reg, 'Chủ đơn': r.owner, 'Nhóm': cls(r), 'Trạng thái': r.status, 'Ngày nộp': r.filed, 'Ngày hết hạn': r.expiry, 'Mẫu nhãn': r.logo })) });
  } else if (FORMAT === 'table') {
    text = [`Tìm thấy **${total}** nhãn (trang ${page}).`, '', '| Nhãn hiệu | Số đơn | Số bằng | Chủ đơn | Nhóm | Trạng thái | Ngày hết hạn | Mẫu nhãn |', '|---|---|---|---|---|---|---|---|', ...rows.map((r) => `| ${r.name} | ${r.app} | ${r.reg} | ${r.owner} | ${cls(r)} | ${r.status} | ${r.expiry} | [xem](${r.logo}) |`)].join('\n');
  } else if (FORMAT === 'prose') {
    text = `Có ${total} nhãn khớp. Nhãn gần nhất là ${rows[0]?.name || '(không có)'} (dữ liệu giả), số đơn ${rows[0]?.app || ''}.`;
  } else if (FORMAT === 'lines') {
    text = [`total=${total} page=${page}`, ...rows.map((r, i) => `${i + 1}. ${r.name} | Số đơn: ${r.app} | Số bằng: ${r.reg} | Chủ đơn: ${r.owner} | Nhóm: ${cls(r)} | Trạng thái: ${r.status} | Ngày hết hạn: ${r.expiry} | Mẫu nhãn: ${r.logo}`)].join('\n');
  } else {
    const t = ['Kết quả tra cứu (dữ liệu giả)', `total: ${total}`, `trang: ${page}`, ''];
    rows.forEach((r, i) => {
      t.push(`${(page - 1) * (a.page_size ?? 10) + i + 1}. ${r.name}`, `- Số đơn: ${r.app}`);
      if (r.reg) t.push(`- Số bằng: ${r.reg}`);
      t.push(`- Chủ đơn: ${r.owner}`, `- Nhóm: ${cls(r)}`, `- Trạng thái: ${r.status}`, `- Ngày nộp: ${r.filed}`);
      if (r.expiry) t.push(`- Ngày hết hạn: ${r.expiry}`);
      if (a.include_goods_services) t.push(`- Sản phẩm/dịch vụ: ${r.goods}`);
      t.push(`- Mẫu nhãn: ${r.logo}`, `- Link: ${r.link}`, '');
    });
    text = t.join('\n');
  }
  return { content: [{ type: 'text', text }] };
}

const paramError = (message) => ({ isError: true, content: [{ type: 'text', text: `code=INVALID_PARAMS message=${message}` }] });

function buildServer() {
  const server = new McpServer({ name: 'vietnamtrademark-mock', version: '0.0.2' });
  server.registerTool(
    'get_reference_categories',
    { description: 'Danh mục tham chiếu (giả)', inputSchema: { category_type: z.string(), class_number: z.string().optional() } },
    async ({ category_type }) => ({ content: [{ type: 'text', text: `Danh mục ${category_type}: Cấp bằng; Đang giải quyết; Từ chối; Hết hiệu lực` }] }),
  );
  server.registerTool('get_search_guide', { description: 'Hướng dẫn tra cứu (giả)', inputSchema: { topic: z.string().optional() } }, async () => ({ content: [{ type: 'text', text: 'Hướng dẫn…' }] }));
  server.registerTool(
    'search_trademarks',
    {
      description: 'Tìm nhãn hiệu (giả)',
      inputSchema: {
        query: z.string(),
        owner: z.string().optional(),
        nice_class: z.string().optional(),
        include_related_classes: z.boolean().optional(),
        status: z.string().optional(),
        goods_services: z.string().optional(),
        include_goods_services: z.boolean().optional(),
        page_size: z.number().int().optional(),
        page: z.number().int().optional(),
      },
    },
    async (a) => {
      if ((a.page_size ?? 10) > MAX_PAGE) return paramError(`Tham số page_size không hợp lệ: tối đa ${MAX_PAGE}.`);
      try {
        return render(search(a), a);
      } catch (err) {
        return paramError(err.message);
      }
    },
  );
  server.registerTool('get_trademark_detail', { description: 'Chi tiết nhãn hiệu (giả)', inputSchema: { id: z.string() } }, async ({ id }) => {
    const r = DATA.find((x) => x.app === id || x.reg === id);
    if (!r) return { content: [{ type: 'text', text: 'found=false' }] };
    return {
      content: [{ type: 'text', text: [`Nhãn hiệu: ${r.name}`, `Số đơn: ${r.app}`, `Chủ đơn: ${r.owner}`, `Nhóm: ${r.classes.join(', ')}`, `Sản phẩm/dịch vụ: ${r.goods}`, `Trạng thái: ${r.status}`, `Ngày nộp: ${r.filed}`, `Ngày hết hạn: ${r.expiry}`, `Mẫu nhãn: ${r.logo}`].join('\n') }],
    };
  });
  return server;
}

function authorized(req) {
  if (MODE === 'bearer') return req.headers.authorization === `Bearer ${KEY}`;
  if (MODE === 'xapikey') return req.headers['x-api-key'] === KEY;
  return false;
}

let served = 0;
http
  .createServer(async (req, res) => {
    if (req.url === '/stats') return res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ toolCalls: served }));
    if (!req.url.startsWith('/mcp')) return res.writeHead(404).end();
    if (!authorized(req)) {
      res.writeHead(401, { 'WWW-Authenticate': 'Bearer', 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'unauthorized' }));
    }
    if (req.method !== 'POST') return res.writeHead(405).end();
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || 'null');
    if (body?.method === 'tools/call') {
      served += 1;
      if (process.env.MOCK_LOG) console.error(`tools/call #${served}: ${body.params?.name} ${JSON.stringify({ ...body.params?.arguments, query: undefined })}`);
    }
    const server = buildServer();
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on('close', () => {
      transport.close();
      server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, body);
  })
  .listen(PORT, '127.0.0.1', () => console.error(`MCP giả đang chạy ở cổng ${PORT}, xác thực kiểu ${MODE}, ${DATA.length} nhãn bịa, page_size tối đa ${MAX_PAGE}`));
