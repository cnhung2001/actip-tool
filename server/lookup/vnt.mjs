// Kết nối và gọi VietnamTrademark MCP. Dùng chung cho server.mjs và cli-test.mjs.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

export const DEFAULT_MCP_URL = 'https://mcp.vietnamtrademark.net/mcp';

/**
 * Nạp file .env nếu có (Node >= 20.12): ưu tiên thư mục `dir` (cạnh mã nguồn), sau đó thư mục đang chạy.
 * Biến môi trường đã đặt sẵn được giữ nguyên.
 */
export function loadEnv(dir) {
  const candidates = [dir ? `${dir.replace(/[\\/]+$/, '')}/.env` : null, '.env'].filter(Boolean);
  for (const file of candidates) {
    try {
      process.loadEnvFile?.(file);
      return;
    } catch {
      /* không có file này: thử tiếp */
    }
  }
}

export function getConfig() {
  return {
    url: process.env.VNT_MCP_URL || DEFAULT_MCP_URL,
    apiKey: (process.env.VNT_API_KEY || '').trim(),
    // Tùy chọn: ép kiểu header, ví dụ VNT_AUTH_HEADER="X-API-Key: {key}"
    authHeaderTemplate: (process.env.VNT_AUTH_HEADER || '').trim(),
  };
}

export function describeError(err) {
  const code = err?.code !== undefined ? ` [${err.code}]` : '';
  const cause = err?.cause?.code || err?.cause?.message;
  return `${err?.name || 'Error'}${code}: ${err?.message || err}${cause ? ` (nguyên nhân: ${cause})` : ''}`;
}

export const isAuthError = (err) => err?.code === 401 || err?.code === 403 || err?.name === 'UnauthorizedError';

function authSchemes(cfg) {
  if (cfg.authHeaderTemplate) {
    const idx = cfg.authHeaderTemplate.indexOf(':');
    if (idx < 1) throw new Error('VNT_AUTH_HEADER phải có dạng "Tên-Header: giá trị chứa {key}".');
    const name = cfg.authHeaderTemplate.slice(0, idx).trim();
    const valueTpl = cfg.authHeaderTemplate.slice(idx + 1).trim() || '{key}';
    return [{ label: `${name}: ${valueTpl}`, headers: { [name]: valueTpl.replaceAll('{key}', cfg.apiKey) } }];
  }
  return [
    { label: 'Authorization: Bearer {key}', headers: { Authorization: `Bearer ${cfg.apiKey}` } },
    { label: 'X-API-Key: {key}', headers: { 'X-API-Key': cfg.apiKey } },
  ];
}

/**
 * Bắt tay với MCP server. Thử lần lượt các kiểu header; chỉ chuyển kiểu khi server trả 401/403.
 * Trả về { client, scheme }. Lỗi ném ra có .authFailed để phân biệt lỗi key với lỗi mạng.
 */
export async function connect(cfg, clientName = 'vnt-mcp-ui') {
  if (!cfg.apiKey) {
    const err = new Error(
      'Chưa có API key. Mở file .env cạnh package.json, điền VNT_API_KEY=<key của bạn>, lưu lại rồi thử lại.',
    );
    err.missingKey = true;
    throw err;
  }
  const failures = [];
  for (const scheme of authSchemes(cfg)) {
    const client = new Client({ name: clientName, version: '0.1.0' });
    const transport = new StreamableHTTPClientTransport(new URL(cfg.url), {
      requestInit: { headers: scheme.headers },
    });
    try {
      await client.connect(transport);
      return { client, scheme: scheme.label };
    } catch (err) {
      failures.push({ scheme: scheme.label, err });
      await client.close().catch(() => {});
      if (!isAuthError(err)) break; // lỗi mạng/giao thức: đổi header không giúp gì
    }
  }
  const authFailed = failures.every((f) => isAuthError(f.err));
  const lines = failures.map((f) => `- ${f.scheme} → ${describeError(f.err)}`).join('\n');
  const err = new Error(
    `Không kết nối được tới ${cfg.url}\n${lines}\n` +
      (authFailed
        ? 'Server từ chối key. Kiểm tra: (1) key còn hiệu lực và gói API đang hoạt động; ' +
          '(2) trang "Cài đặt MCP" hướng dẫn gửi key bằng header nào, rồi đặt VNT_AUTH_HEADER="Tên-Header: {key}" trong .env.'
        : 'Đây không phải lỗi xác thực: kiểm tra mạng/proxy và VNT_MCP_URL.'),
  );
  err.authFailed = authFailed;
  throw err;
}

/** Bỏ dấu tiếng Việt + chữ thường: chỉ mục của VNTM khớp cả bản có dấu khi gõ không dấu. */
export function stripDiacritics(s) {
  return String(s)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase();
}

/**
 * Keyword thường → câu truy vấn an toàn cho Lucene (toán tử mặc định của server là OR):
 *  - một từ: chữ thường không dấu
 *  - nhiều từ: đặt trong ngoặc kép để khớp đúng cụm
 * Nếu người dùng đã viết cú pháp Lucene (có toán tử) hoặc chọn raw thì gửi nguyên văn.
 */
export function buildQuery(input, { raw = false } = {}) {
  const text = String(input ?? '').trim();
  if (raw) return text;
  const looksLikeLucene = /[+\-&|!(){}[\]^"~*?:\\/]/.test(text) || /\b(AND|OR|NOT)\b/.test(text);
  if (looksLikeLucene) return text;
  const plain = stripDiacritics(text).replace(/\s+/g, ' ').trim();
  return plain.includes(' ') ? `"${plain}"` : plain;
}

export function resultText(result) {
  const parts = (result?.content || []).map((c) => (c.type === 'text' ? c.text : `[${c.type}]`));
  if (!parts.length && result?.structuredContent) parts.push(JSON.stringify(result.structuredContent, null, 2));
  return parts.join('\n').trim();
}

/** Chỉ giữ tham số mà schema của tool có khai báo, ép kiểu theo schema. */
export function fitToSchema(tool, wanted) {
  const props = tool?.inputSchema?.properties;
  const args = {};
  const dropped = [];
  for (const [k, v] of Object.entries(wanted)) {
    if (v === undefined || v === null || v === '') continue;
    if (props && Object.keys(props).length && !(k in props)) {
      dropped.push(k);
      continue;
    }
    const type = props?.[k]?.type;
    const types = Array.isArray(type) ? type : [type];
    if (typeof v === 'number' && types.includes('string') && !types.includes('number') && !types.includes('integer')) {
      args[k] = String(v);
    } else if (typeof v === 'string' && !types.includes('string') && (types.includes('number') || types.includes('integer')) && v.trim() !== '' && !Number.isNaN(Number(v))) {
      args[k] = Number(v);
    } else {
      args[k] = v;
    }
  }
  return { args, dropped };
}

/** Phiên làm việc giữ một kết nối MCP, đếm số lượt tính phí đã dùng. */
export class VntSession {
  constructor(cfg, clientName) {
    this.cfg = cfg;
    this.clientName = clientName;
    this.client = null;
    this.scheme = null;
    this.tools = new Map();
    this.paidCalls = 0;
    this._connecting = null;
  }

  async ensure() {
    if (this.client) return this;
    if (!this._connecting) {
      this._connecting = (async () => {
        const { client, scheme } = await connect(this.cfg, this.clientName);
        const { tools } = await client.listTools();
        this.client = client;
        this.scheme = scheme;
        this.tools = new Map(tools.map((t) => [t.name, t]));
      })().finally(() => {
        this._connecting = null;
      });
    }
    await this._connecting;
    return this;
  }

  async reset() {
    const c = this.client;
    this.client = null;
    this.tools = new Map();
    if (c) await c.close().catch(() => {});
  }

  info() {
    const server = this.client?.getServerVersion();
    return {
      url: this.cfg.url,
      server: server ? { name: server.name, version: server.version } : null,
      authScheme: this.scheme,
      paidCalls: this.paidCalls,
      tools: [...this.tools.values()].map((t) => ({
        name: t.name,
        params: Object.keys(t.inputSchema?.properties || {}),
        required: t.inputSchema?.required || [],
      })),
    };
  }

  /**
   * Gọi một tool. Kết quả: { ok, text, structured, args, dropped, ms, error?, toolError? }.
   * Lượt có phí (paid) không tự gọi lại khi lỗi mạng, để không bị trừ hai lần.
   */
  async call(name, wanted, { paid }) {
    await this.ensure();
    const tool = this.tools.get(name);
    if (!tool) {
      return { ok: false, error: `Server không có tool "${name}". Tool hiện có: ${[...this.tools.keys()].join(', ')}`, args: {}, dropped: [], ms: 0 };
    }
    const { args, dropped } = fitToSchema(tool, wanted);
    const started = Date.now();
    let result;
    try {
      result = await this.client.callTool({ name, arguments: args });
    } catch (err) {
      await this.reset(); // kết nối có thể đã hỏng: lần gọi sau sẽ bắt tay lại
      return { ok: false, error: `Lỗi khi gọi ${name}: ${describeError(err)}`, args, dropped, ms: Date.now() - started };
    }
    const text = resultText(result);
    const ms = Date.now() - started;
    if (result.isError) {
      return { ok: false, toolError: true, error: text || 'Tool báo lỗi không kèm thông điệp.', text, args, dropped, ms };
    }
    if (paid) this.paidCalls += 1;
    return { ok: true, text, structured: result.structuredContent, args, dropped, ms };
  }
}
