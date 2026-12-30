// Nối các phần tra cứu: đọc key, đếm lượt, cache và API lập lệnh / chạy / xuất file.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parseEnv } from 'node:util';
import { getConfig, VntSession } from './vnt.mjs';
import { Store } from './store.mjs';
import { createClearanceApi, cleanArgs } from './api-clearance.mjs';

const positiveInt = (v, fallback) => (Number.parseInt(v, 10) > 0 ? Number.parseInt(v, 10) : fallback);

export function createLookup({ root, dataDir }) {
  const cfg = getConfig();
  const session = new VntSession(cfg, 'actip-tool');
  const store = new Store(dataDir, {
    dailyLimit: positiveInt(process.env.VNT_DAILY_LIMIT, 20),
    monthlyLimit: positiveInt(process.env.VNT_MONTHLY_LIMIT, 100),
  });

  /** Chưa có key lúc khởi động: đọc lại .env, để điền key xong không cần chạy lại server. */
  function refreshKey() {
    if (cfg.apiKey) return;
    try {
      const vars = parseEnv(readFileSync(path.join(root, '.env'), 'utf8'));
      for (const k of ['VNT_API_KEY', 'VNT_AUTH_HEADER', 'VNT_MCP_URL']) if (vars[k]) process.env[k] = vars[k];
      Object.assign(cfg, getConfig());
    } catch {
      /* chưa có file .env */
    }
  }

  /** Mọi lượt gọi có tính phí đi qua đây: có trong cache thì 0 lượt, chạm hạn mức thì chặn, thành công thì đếm và lưu cache. */
  async function paidCall(name, wanted, { refresh = false } = {}) {
    const args = cleanArgs(wanted);
    if (!refresh) {
      const hit = store.getCached(name, args);
      if (hit) return { ok: true, text: hit.text, structured: hit.structured, args, dropped: [], ms: 0, fromCache: true, savedAt: hit.savedAt };
    }
    const blocked = store.blockReason(1);
    if (blocked) return { ok: false, error: blocked, quotaBlocked: true, args, dropped: [], ms: 0 };
    refreshKey();
    const r = await session.call(name, args, { paid: true });
    if (r.ok) {
      store.record(1);
      store.putCached(name, args, { text: r.text, structured: r.structured });
    }
    return { ...r, fromCache: false };
  }

  const api = createClearanceApi({ store, session, paidCall });
  return {
    api,
    usage: () => store.usage(),
    hasKey: () => {
      refreshKey();
      return !!cfg.apiKey;
    },
  };
}
