// Chạy máy chủ thật với máy tra cứu giả: không gọi ra ngoài, không tiêu lượt tra cứu.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';

const ROOT = path.resolve(import.meta.dirname, '..');
const PORT = 3391;
const MOCK = 8791;
const BASE = `http://127.0.0.1:${PORT}`;
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'actip-test-'));
const children = [];

const call = async (method, url, body, headers = {}) => {
  const res = await fetch(`${BASE}/api${url}`, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
};
const wait = async (check, ms = 60_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 200))) {
    const value = await check().catch(() => null);
    if (value) return value;
  }
  throw new Error('Chờ quá lâu');
};
const finished = (id) => wait(async () => {
  const { body } = await call('GET', `/runs/${id}`);
  return ['done', 'error', 'stopped'].includes(body.status) && body;
});

before(async () => {
  const start = (file, env) => children.push(spawn(process.execPath, [path.join(ROOT, file)], { cwd: ROOT, stdio: 'ignore', env: { ...process.env, ...env } }));
  start('dev/mock-lookup.mjs', { PORT: String(MOCK), MOCK_PORT: String(MOCK) });
  start('server/index.mjs', { PORT: String(PORT), DATA_DIR: data, VNT_API_KEY: 'test-key', FEEDBACK: 'on', VNT_MCP_URL: `http://127.0.0.1:${MOCK}/mcp`, VNT_DAILY_LIMIT: '2', VNT_MONTHLY_LIMIT: '100', ALLOWED_HOSTS: '' });
  start('server/index.mjs', { PORT: String(PORT + 1), DATA_DIR: path.join(data, 'off'), VNT_API_KEY: 'test-key', FEEDBACK: 'off' });
  await wait(async () => (await call('GET', '/status')).status === 200);
});
after(() => {
  children.forEach((c) => c.kill());
  fs.rmSync(data, { recursive: true, force: true });
});

const input = { mark: 'LAM KHÊ', mainClass: '30, 35', relatedClasses: '29', goods: 'Trà; cà phê', applicant: '', searchDate: '' };
const rowsFor = async (mark) => (await call('POST', '/lookup/commands', { mark, mainClass: '30, 35' })).body.rows.filter((r) => r.terms);

test('chặn trang web khác gọi vào API', async () => {
  assert.equal((await call('GET', '/status', undefined, { Origin: 'https://example.com' })).status, 403);
});

test('dữ liệu gửi lên không phải JSON thì báo lỗi 400', async () => {
  const res = await fetch(`${BASE}/api/lookup/words`, { method: 'POST', body: '{hỏng' });
  assert.equal(res.status, 400);
});

test('tra cứu: một lần chạy trừ một lượt, chạy lại lấy từ bộ nhớ đệm, xuất đủ ba file', async () => {
  const rows = await rowsFor(input.mark);
  assert.ok(rows.length >= 5);
  const { body: { id } } = await call('POST', '/lookup', { input, rows, form: { mark: input.mark } });
  const run = await finished(id);
  assert.equal(run.status, 'done', run.error);
  assert.ok(run.result.candidates.length > 0);
  assert.equal((await call('GET', '/status')).body.usage.today, 1);

  const again = await finished((await call('POST', '/lookup', { input, rows })).body.id);
  assert.equal(again.summary.paid, 0);
  assert.equal((await call('GET', '/status')).body.usage.today, 1);

  const pick = run.result.candidates.find((x) => x.inScope);
  await call('PUT', `/runs/${id}/state`, { marks: { [pick.id]: { selected: true, grade: 'C', note: 'thử' } }, percent: 60 });
  await call('POST', '/feedback', { tool: 'lookup', kind: 'wrong', message: 'Không liên quan', runId: id, items: [pick.id, 'khong-co'] });
  const [note] = (await call('GET', '/feedback')).body;
  assert.deepEqual(note.context.items.map((x) => x.title), [pick.name]);
  await call('DELETE', `/feedback/${note.id}`);
  for (const kind of ['data.xlsx', 'report.docx', 'commands.docx']) {
    const res = await fetch(`${BASE}/api/runs/${id}/export/${kind}`, { method: 'POST' });
    assert.equal(res.status, 200, kind);
    assert.equal(Buffer.from(await res.arrayBuffer()).subarray(0, 2).toString(), 'PK', kind);
  }
});

test('hết hạn mức thì chặn lượt gọi mới và ghi lỗi vào lịch sử', async () => {
  for (const [mark, expected] of [['WITHAT', 'done'], ['MOCHA SUN', 'error']]) {
    const run = await finished((await call('POST', '/lookup', { input: { ...input, mark }, rows: await rowsFor(mark) })).body.id);
    assert.equal(run.status, expected, `${mark}: ${run.error}`);
    if (expected === 'error') assert.equal(run.summary.quota, true);
  }
  const { body } = await call('GET', '/runs?tool=lookup&outcome=error');
  assert.equal(body.total, 1);
});

test('so sánh: từ chối file lạ và khoảng trang sai', async () => {
  const form = new FormData();
  form.set('file', new File(['x'], 'ghi-chu.txt'));
  const res = await fetch(`${BASE}/api/files`, { method: 'POST', body: form });
  assert.equal(res.status, 400);
  assert.equal((await call('POST', '/compare', { file1: 'x', file2: 'y' })).status, 400);
});

/** PDF một trang có sẵn chữ, đủ để thử mà không cần thư viện tạo PDF. */
function pdf(lines) {
  const text = lines.map((t, i) => `BT /F1 13 Tf 60 ${740 - i * 40} Td (${t}) Tj ET`).join('\n');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${text.length} >>\nstream\n${text}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let out = '%PDF-1.4\n';
  const offsets = objects.map((body, i) => { const at = out.length; out += `${i + 1} 0 obj\n${body}\nendobj\n`; return at; });
  const xref = out.length;
  out += `xref\n0 6\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  return `${out}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
}

test('so sánh hai file: phát hiện số bị lệch, có vị trí và ảnh trang', async () => {
  fs.writeFileSync(path.join(data, 'a.pdf'), pdf(['Applicant: ACME TRADING CO., LTD.', 'Application Number: 90311478', 'Filing Date: 05 March 2026']));
  fs.writeFileSync(path.join(data, 'b.pdf'), pdf(['Applicant: ACME TRADING CO., LTD.', 'Application Number: 90311473', 'Filing Date: 05 March 2026']));
  const upload = async (name) => {
    const form = new FormData();
    form.set('file', new File([fs.readFileSync(path.join(data, name))], name));
    return (await (await fetch(`${BASE}/api/files`, { method: 'POST', body: form })).json());
  };
  const [a, b] = [await upload('a.pdf'), await upload('b.pdf')];
  assert.equal(a.pages, 1);
  const { body: { id } } = await call('POST', '/compare', { file1: a.id, file2: b.id, pages1: '', pages2: '' });
  const run = await finished(id);
  assert.equal(run.status, 'done', run.error);
  const number = run.result.items.find((x) => x.value_1.includes('90311478'));
  assert.ok(['mismatch', 'review', 'not_found'].includes(number?.status), JSON.stringify(run.result.items));
  assert.ok(number.bbox_1);
  const applicant = run.result.items.find((x) => x.value_1.includes('ACME'));
  assert.equal(applicant.status, 'exact');
  assert.ok(applicant.places_2[0].bbox);
  assert.equal((await fetch(`${BASE}/api/runs/${id}/pages/a-1.jpg`)).headers.get('content-type'), 'image/jpeg');
  assert.equal(fs.readdirSync(path.join(data, 'uploads')).length, 0, 'file gốc phải bị xoá sau khi so');
  const itemIndex = run.result.items.indexOf(number);
  assert.equal((await call('POST', '/feedback', { tool: 'compare', kind: 'wrong', message: '  ', runId: id })).status, 400);
  assert.equal((await call('POST', '/feedback', { tool: 'compare', kind: 'wrong', message: 'Số này sai', runId: id, items: [itemIndex, 0] })).status, 200);
  let [note] = (await call('GET', '/feedback')).body;
  assert.equal(note.context.items.length, 2);
  assert.equal(note.context.items[itemIndex].lines[0][1], number.value_1);
  await call('PUT', `/feedback/${note.id}`, { done: true });

  await call('DELETE', `/runs/${id}`);
  [note] = (await call('GET', '/feedback')).body;
  assert.deepEqual([note.message, note.done, note.run_title, note.context], ['Số này sai', true, null, null], 'xoá lần chạy thì phản hồi không còn nội dung tài liệu');
  await call('DELETE', `/feedback/${note.id}`);
  assert.equal((await call('GET', '/feedback')).body.length, 0);
  assert.equal((await call('GET', `/runs/${id}`)).status, 404);
  assert.equal((await fetch(`${BASE}/api/runs/${id}/pages/a-1.jpg`)).status, 404);
});

test('FEEDBACK=off thì tắt hẳn phần phản hồi', async () => {
  const off = `http://127.0.0.1:${PORT + 1}/api`;
  const status = await wait(async () => (await fetch(`${off}/status`)).json());
  assert.equal(status.feedback, false);
  assert.equal((await fetch(`${off}/feedback`)).status, 403);
  assert.equal((await fetch(`${off}/feedback`, { method: 'POST', body: '{}' })).status, 403);
});
