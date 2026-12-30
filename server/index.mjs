#!/usr/bin/env node
// Máy chủ của Công cụ SHTT: phục vụ giao diện, giữ lịch sử, gọi phần so sánh (Python) và phần tra cứu.
import fs from 'node:fs';
import path from 'node:path';
import { parseEnv } from 'node:util';
import { fileURLToPath } from 'node:url';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { loadEnv } from './lookup/vnt.mjs';
import { createLookup } from './lookup/service.mjs';
import { Runs } from './runs.mjs';
import { createCompare, UserError } from './compare.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const feedbackSet = process.env.FEEDBACK;                       // đặt sẵn ngoài .env (Docker, dòng lệnh) thì dùng giá trị đó
loadEnv(ROOT);
const HOST = process.env.HOST || '127.0.0.1';
const PORT = Number(process.env.PORT || 3300);
const DATA = path.resolve(ROOT, process.env.DATA_DIR || 'data');
fs.mkdirSync(DATA, { recursive: true });

const runs = new Runs(path.join(DATA, 'actip.db'));
const compare = createCompare({ root: ROOT, dataDir: DATA, runs });
const lookup = createLookup({ root: ROOT, dataDir: path.join(DATA, 'lookup') });

// Trang web khác mở trong trình duyệt không được gọi vào đây (đọc tài liệu, tiêu lượt tra cứu).
const allowedHosts = new Set([
  ...[PORT, 5173].flatMap((p) => [`localhost:${p}`, `127.0.0.1:${p}`]),
  ...(process.env.ALLOWED_HOSTS || '').split(',').map((s) => s.trim()).filter(Boolean),
]);

const app = new Hono();
app.use('/api/*', async (c, next) => {
  if (!allowedHosts.has(c.req.header('host') || '')) return c.json({ error: 'Địa chỉ này chưa được phép. Thêm vào ALLOWED_HOSTS trong .env.' }, 403);
  const origin = c.req.header('origin');
  if (origin && !allowedHosts.has(origin.replace(/^https?:\/\//, ''))) return c.json({ error: 'Nguồn gọi không được phép.' }, 403);
  c.header('Cache-Control', 'no-store');
  await next();
});
app.use('/api/files', bodyLimit({ maxSize: 200 * 1024 * 1024, onError: (c) => c.json({ error: 'File lớn hơn 200 MB.' }, 413) }));
app.onError((err, c) => {
  if (err instanceof SyntaxError) return c.json({ error: 'Dữ liệu gửi lên không đọc được.' }, 400);
  if (!err.status) console.error(err);
  return c.json({ error: err.status ? err.message : 'Máy chủ gặp lỗi. Xem chi tiết trong cửa sổ đang chạy ứng dụng.' }, err.status || 500);
});

/** Bật tắt phần phản hồi. Đọc lại .env mỗi lần hỏi, nên sửa xong chỉ cần tải lại trang. */
function feedbackOn() {
  let value = feedbackSet;
  if (value === undefined) {
    try { value = parseEnv(fs.readFileSync(path.join(ROOT, '.env'), 'utf8')).FEEDBACK; } catch { /* chưa có .env */ }
  }
  return !['off', '0', 'false', 'no'].includes((value ?? 'on').trim().toLowerCase());
}

const runOr404 = (id) => {
  const run = runs.get(id);
  if (!run) throw Object.assign(new Error('Không có lần chạy này. Có thể nó đã bị xoá.'), { status: 404 });
  return run;
};
/** Kết quả {status, body} của phần tra cứu -> phản hồi HTTP. */
const relay = (c, { status, body }) => c.json(body, status);

app.get('/api/status', (c) => c.json({ usage: lookup.usage(), hasKey: lookup.hasKey(), userName: process.env.APP_USER_NAME || null, feedback: feedbackOn() }));

// ---------- lịch sử ----------
app.get('/api/runs', (c) => {
  const q = c.req.query();
  const int = (v, d) => (Number.parseInt(v, 10) > 0 ? Number.parseInt(v, 10) : d);
  return c.json(runs.list({ tool: q.tool, from: q.from, to: q.to, outcome: q.outcome, page: int(q.page, 1), size: Math.min(100, int(q.size, 10)) }));
});
app.get('/api/runs/:id', (c) => c.json(runOr404(c.req.param('id'))));
app.put('/api/runs/:id/state', async (c) => {
  const run = runOr404(c.req.param('id'));
  runs.update(run.id, { state: await c.req.json() });
  return c.json({ ok: true });
});
app.post('/api/runs/:id/stop', (c) => {
  const run = runOr404(c.req.param('id'));
  if (run.status === 'queued' || run.status === 'running') {
    runs.finish(run.id, 'stopped');
    if (run.tool === 'compare') compare.stop(run.id);
  }
  return c.json({ ok: true });
});
app.delete('/api/runs/:id', (c) => {
  const run = runOr404(c.req.param('id'));
  runs.remove(run.id);
  if (run.tool === 'compare') {
    compare.stop(run.id);
    compare.removeImages(run.id);
  }
  return c.json({ ok: true });
});

// ---------- phản hồi: chỉ lưu trên máy này ----------
app.use('/api/feedback/*', async (c, next) => (feedbackOn() ? next() : c.json({ error: 'Phần phản hồi đang tắt. Đặt FEEDBACK=on trong .env để bật.' }, 403)));
app.get('/api/feedback', (c) => c.json(runs.listFeedback()));
/** Chép lại nội dung các mục được báo, lấy từ kết quả đã lưu. So sánh gửi số thứ tự mục, tra cứu gửi mã nhãn. */
function reportedItems(run, ids) {
  if (run.tool === 'compare') {
    return (run.result?.items ?? []).flatMap((x, i) => (ids.includes(i) ? [{
      title: `Mục ${i + 1}: ${x.key}`, level: x.status, lines: [['Kiểm tra', x.value_1 || '(trống)'], ['Đối chiếu', x.value_2 || '(không thấy)']],
    }] : []));
  }
  return (run.result?.candidates ?? []).filter((x) => ids.includes(x.id)).map((x) => ({
    title: x.name, lines: [['Số đơn', x.appNo || x.number], ['Chủ đơn', x.owner], ['Nhóm', x.classesText], ['Trạng thái', x.status], ['Tìm bởi lệnh', x.codes.join(', ')]].filter(([, v]) => v),
  }));
}
app.post('/api/feedback', async (c) => {
  const { tool, kind, message, runId, items } = await c.req.json();
  const text = String(message || '').trim().slice(0, 5000);
  if (!['compare', 'lookup'].includes(tool) || !['wrong', 'crash', 'other'].includes(kind)) throw new UserError('Phản hồi thiếu thông tin.');
  if (!text) throw new UserError('Viết vài chữ mô tả lỗi trước khi gửi.');
  const run = runId ? runs.get(runId) : null;
  const context = run && { status: run.status, error: run.error, items: reportedItems(run, Array.isArray(items) ? items : []) };
  runs.addFeedback({ tool, kind, message: text, run, context });
  return c.json({ ok: true });
});
app.put('/api/feedback/:id', async (c) => {
  runs.setFeedbackDone(c.req.param('id'), !!(await c.req.json()).done);
  return c.json({ ok: true });
});
app.delete('/api/feedback/:id', (c) => {
  runs.removeFeedback(c.req.param('id'));
  return c.json({ ok: true });
});

// ---------- so sánh tài liệu ----------
app.post('/api/files', async (c) => {
  const { file } = await c.req.parseBody();
  if (!file || typeof file === 'string') throw new UserError('Chưa có file nào được gửi lên.');
  return c.json(await compare.addFile(file));
});
app.delete('/api/files/:id', (c) => {
  compare.dropUpload(c.req.param('id'));
  return c.json({ ok: true });
});
app.post('/api/compare', async (c) => c.json({ id: compare.start(await c.req.json()) }));
app.get('/api/runs/:id/pages/:name', (c) => {
  const file = compare.imagePath(c.req.param('id'), c.req.param('name'));
  if (!file || !fs.existsSync(file)) return c.json({ error: 'Không có ảnh trang này.' }, 404);
  return c.body(fs.readFileSync(file), 200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=86400' });
});

// ---------- tra cứu nhãn hiệu ----------
app.post('/api/lookup/words', async (c) => relay(c, lookup.api.words(await c.req.json())));
app.post('/api/lookup/commands', async (c) => relay(c, lookup.api.commands(await c.req.json())));
app.post('/api/lookup/preview', async (c) => relay(c, lookup.api.preview(await c.req.json())));

const lookupSummary = (body, rows) => ({
  inScope: body.counts.inScope,
  outOfScope: body.counts.outOfScope,
  commands: rows.length,
  paid: body.calls.filter((x) => !x.fromCache).length,
});

app.post('/api/lookup', async (c) => {
  const body = await c.req.json();
  const mark = String(body.input?.mark || '').trim().slice(0, 200);
  const classes = String(body.input?.mainClass || '').trim();
  const rows = Array.isArray(body.rows) ? body.rows : [];
  if (!mark) throw new UserError('Nhập nhãn hiệu.');
  if (!classes) throw new UserError('Nhập ít nhất một nhóm Nice.');
  if (!rows.length) throw new UserError('Chọn ít nhất một dòng lệnh.');
  const request = { input: body.input, rows, steps: ['U'], bPages: 1, includeGoods: true, refresh: !!body.refresh };
  const id = runs.create('lookup', `${mark} · nhóm ${classes}`, { ...request, refresh: false, form: body.form ?? null });
  runs.update(id, { status: 'running', progress: { step: 'connect' } });
  lookup.api.run(request, (step) => runs.status(id) === 'running' && runs.update(id, { progress: { step } }))
    .then(({ body: out }) => {
      if (runs.status(id) !== 'running') return;
      if (!out.ok) return runs.finish(id, 'error', { error: out.error || 'Tra cứu không thành công.', summary: { quota: !!out.failure?.quotaBlocked } });
      runs.finish(id, 'done', { result: out, summary: lookupSummary(out, rows) });
    })
    .catch((err) => {
      console.error(err);
      if (runs.status(id) === 'running') runs.finish(id, 'error', { error: 'Lỗi khi xử lý kết quả tra cứu.' });
    });
  return c.json({ id });
});

/** Lấy thêm phần server còn giữ lại, hoặc gọi lại bỏ qua cache. Các câu đã chạy lấy từ cache nên không trừ lượt lần nữa. */
app.post('/api/runs/:id/more', async (c) => {
  const run = runOr404(c.req.param('id'));
  if (run.tool !== 'lookup' || run.status !== 'done') throw new UserError('Lần chạy này chưa xong.');
  const { step, nextPage, refresh } = await c.req.json();
  const request = {
    ...run.input,
    steps: ['A', 'B'].includes(step) ? [...new Set([...run.input.steps, step])] : run.input.steps,
    bPages: nextPage ? run.result.overflow.bPagesFetched + 1 : run.input.bPages,
  };
  const { body: out } = await lookup.api.run({ ...request, refresh: !!refresh });
  if (!out.ok || out.failure) throw new UserError(out.error || out.failure.error);
  const summary = lookupSummary(out, request.rows);
  summary.paid += run.summary.paid;
  runs.update(run.id, { input: request, result: out, summary });
  return c.json(runs.get(run.id));
});

app.post('/api/lookup/commands.docx', async (c) => sendFile(c, await lookup.api.commandsDocx(await c.req.json())));

const TYPES = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};
function sendFile(c, { filename, buffer }) {
  return c.body(buffer, 200, {
    'Content-Type': TYPES[filename.split('.').pop()],
    'Content-Disposition': `attachment; filename="${filename}"`,
  });
}

app.post('/api/runs/:id/export/:kind', async (c) => {
  const run = runOr404(c.req.param('id'));
  if (run.tool !== 'lookup' || run.status !== 'done') throw new UserError('Lần chạy này chưa có kết quả để xuất.');
  const { input, rows } = run.input;
  const { candidates, calls, breakdown, counts } = run.result;
  const { marks = {}, distinctiveness = 'A: Inherently distinctive', percent = 80, image = null } = run.state || {};
  const picked = candidates.filter((x) => marks[x.id]?.selected);
  const kind = c.req.param('kind');
  if (kind === 'data.xlsx') {
    const list = candidates.map((x) => ({ ...x, selected: !!marks[x.id]?.selected, grade: marks[x.id]?.grade, note: marks[x.id]?.note ?? x.suggestedNote }));
    return sendFile(c, await lookup.api.dataXlsx({ input, rows, calls, candidates: list }));
  }
  if (kind === 'report.docx') {
    const citations = picked.map((x) => ({ name: x.name, number: x.number, classes: x.classesText, grade: marks[x.id].grade, note: marks[x.id].note ?? x.suggestedNote }));
    return sendFile(c, await lookup.api.reportDocx({ input, image, distinctiveness, conclusionPercent: percent, citations }));
  }
  if (kind === 'commands.docx') {
    const results = { breakdown, cited: picked, fetched: counts.fetched, total: calls.find((x) => x.id === 'U')?.total ?? null };
    return sendFile(c, await lookup.api.commandsDocx({ input, rows, image, results }));
  }
  return c.json({ error: 'Không có loại file này.' }, 404);
});

app.all('/api/*', (c) => c.json({ error: 'Không có đường dẫn này.' }, 404));

// ---------- giao diện đã build ----------
const DIST = path.join(ROOT, 'web', 'dist');
app.use('*', serveStatic({ root: path.relative(process.cwd(), DIST) || '.' }));
app.get('*', (c) => {
  const index = path.join(DIST, 'index.html');
  return fs.existsSync(index) ? c.html(fs.readFileSync(index, 'utf8')) : c.text('Chưa build giao diện. Chạy: npm run build', 503);
});

const server = serve({ fetch: app.fetch, hostname: HOST, port: PORT }, () => {
  console.log(`Công cụ SHTT: http://localhost:${PORT}`);
  if (!lookup.hasKey()) console.log('Chưa có VNT_API_KEY trong .env: phần tra cứu chưa gọi được, phần so sánh vẫn dùng được.');
});
server.on('error', (err) => {
  console.error(err.code === 'EADDRINUSE' ? `Cổng ${PORT} đang được dùng. Đặt PORT khác trong .env.` : err);
  process.exit(1);
});
for (const sig of ['SIGINT', 'SIGTERM']) process.once(sig, () => { compare.shutdown(); process.exit(0); });
