// So sánh tài liệu: giữ file tải lên, gọi tiến trình Python, ghi tiến độ và kết quả vào lịch sử.
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';

const EXTENSIONS = new Set(['.pdf', '.docx', '.png', '.jpg', '.jpeg', '.tif', '.tiff', '.bmp', '.webp']);
const PAGES = /^\d+(-\d+)?(,\d+(-\d+)?)*$/;
const ID = /^[0-9a-f-]{36}$/;
const DAY = 24 * 3600 * 1000;

export class UserError extends Error {
  status = 400;
}

export function createCompare({ root, dataDir, runs }) {
  const uploads = path.join(dataDir, 'uploads');
  const images = path.join(dataDir, 'pages');
  fs.mkdirSync(uploads, { recursive: true });
  fs.mkdirSync(images, { recursive: true });

  const venv = path.join(root, 'python', '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
  const python = process.env.PYTHON || (fs.existsSync(venv) ? venv : 'python3');
  const worker = path.join(root, 'python', 'compare_worker.py');

  /** Chạy worker; gọi onLine cho từng dòng JSON. Trả về promise xong khi tiến trình thoát, kèm tiến trình để dừng. */
  function runWorker(args, onLine) {
    const child = spawn(python, [worker, ...args], { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, PYTHONUTF8: '1' } });
    let stderr = '';
    child.stderr.on('data', (d) => { stderr = (stderr + d).slice(-4000); });
    const lines = readline.createInterface({ input: child.stdout });
    lines.on('line', (line) => {
      let message;
      try { message = JSON.parse(line); } catch { return; }       // thư viện OCR có thể in dòng lạ ra stdout
      onLine(message);
    });
    const linesDone = new Promise((resolve) => lines.once('close', resolve));
    const done = new Promise((resolve) => {
      child.once('error', () => resolve({ code: -1, stderr: `Không chạy được Python (${python}). Chạy “npm run setup” rồi thử lại.` }));
      child.once('close', async (code) => { await linesDone; resolve({ code, stderr }); });
    });
    return { child, done };
  }

  // ----- file tải lên: nằm chờ tới khi so sánh, xoá ngay sau đó -----
  const uploadDir = (id) => path.join(uploads, id);
  const dropUpload = (id) => ID.test(id) && fs.rmSync(uploadDir(id), { recursive: true, force: true });

  function readUpload(id) {
    if (!ID.test(id || '')) throw new UserError('Cần chọn đủ hai file.');
    try {
      return JSON.parse(fs.readFileSync(path.join(uploadDir(id), 'meta.json'), 'utf8'));
    } catch {
      throw new UserError('File đã chọn không còn trên máy chủ. Hãy chọn lại file.');
    }
  }

  async function addFile(file) {
    const name = path.basename(file.name || 'file').slice(0, 200);
    const ext = path.extname(name).toLowerCase();
    if (ext === '.doc') throw new UserError('File .doc đời cũ chưa hỗ trợ. Hãy lưu lại thành .docx hoặc PDF.');
    if (!EXTENSIONS.has(ext)) throw new UserError('Chỉ nhận PDF, Word (.docx) hoặc ảnh. Hãy chọn file khác.');
    const id = randomUUID();
    fs.mkdirSync(uploadDir(id));
    const target = path.join(uploadDir(id), `file${ext}`);
    fs.writeFileSync(target, Buffer.from(await file.arrayBuffer()));
    let info = null;
    let error = null;
    const { code, stderr } = await runWorker(['inspect', target], (m) => {
      if (m.type === 'info') info = m;
      if (m.type === 'error') error = m.message;
    }).done;
    if (!info) {
      dropUpload(id);
      throw new UserError(error || (code === -1 ? stderr : 'Không đọc được file này. Hãy chọn file khác.'));
    }
    const meta = { id, name, ext, size: file.size, pages: info.pages, scanPages: info.scan_pages };
    fs.writeFileSync(path.join(uploadDir(id), 'meta.json'), JSON.stringify(meta));
    return meta;
  }

  // ----- hàng đợi: mỗi lúc một lần so sánh, vì OCR dùng gần 1 GB bộ nhớ -----
  const queue = [];
  const active = new Map();                                      // id lần chạy -> tiến trình
  let busy = false;

  async function next() {
    if (busy) return;
    const job = queue.shift();
    if (!job) return;
    busy = true;
    try {
      await execute(job);
    } catch (err) {
      console.error(err);
      if (runs.status(job.id) === 'running') runs.finish(job.id, 'error', { error: 'Lỗi khi lưu kết quả so sánh.' });
    } finally {
      active.delete(job.id);
      dropUpload(job.a.id);
      dropUpload(job.b.id);
      busy = false;
      next();
    }
  }

  async function execute({ id, a, b, pages1, pages2 }) {
    const steps = {};
    let result = null;
    let error = null;
    runs.update(id, { status: 'running', progress: steps });
    const file = (meta) => path.join(uploadDir(meta.id), `file${meta.ext}`);
    const { child, done } = runWorker(
      ['compare', file(a), file(b), path.join(images, id), '--pages-1', pages1, '--pages-2', pages2],
      (m) => {
        if (m.type === 'progress') {
          const { type, step, ...rest } = m;
          steps[step] = rest;
          if (runs.status(id) === 'running') runs.update(id, { progress: steps });
        } else if (m.type === 'result') result = m.data;
        else if (m.type === 'error') error = m.message;
      },
    );
    active.set(id, child);
    const { code, stderr } = await done;
    if (runs.status(id) !== 'running') {                         // đã huỷ hoặc xoá trong lúc chạy
      fs.rmSync(path.join(images, id), { recursive: true, force: true });
      return;
    }
    if (result) return runs.finish(id, 'done', { result, summary: result.summary });
    if (stderr) console.error(stderr);
    runs.finish(id, 'error', { error: error || (code === -1 ? stderr : 'Tiến trình so sánh dừng đột ngột. Máy có thể thiếu bộ nhớ.') });
  }

  function start({ file1, file2, pages1 = '', pages2 = '' }) {
    const a = readUpload(file1);
    const b = readUpload(file2);
    const clean = [pages1, pages2].map((p) => String(p).replace(/\s+/g, ''));
    for (const p of clean) if (p && !PAGES.test(p)) throw new UserError(`Khoảng trang không hợp lệ: ${p}. Viết dạng 1-4 hoặc 1,3,5.`);
    const light = ({ id: _id, ext: _ext, ...meta }) => meta;
    const id = runs.create('compare', `${a.name} ↔ ${b.name}`, { file1: light(a), file2: light(b), pages1: clean[0], pages2: clean[1] });
    queue.push({ id, a, b, pages1: clean[0], pages2: clean[1] });
    next();
    return id;
  }

  function stop(id) {
    const i = queue.findIndex((j) => j.id === id);
    if (i >= 0) {
      const [job] = queue.splice(i, 1);
      dropUpload(job.a.id);
      dropUpload(job.b.id);
    }
    active.get(id)?.kill();
  }

  /** Dọn file đã chọn nhưng không so sánh. */
  function sweep() {
    for (const name of fs.readdirSync(uploads)) {
      const waiting = queue.some((j) => j.a.id === name || j.b.id === name);
      const full = path.join(uploads, name);
      if (!waiting && ID.test(name) && Date.now() - fs.statSync(full).mtimeMs > DAY) fs.rmSync(full, { recursive: true, force: true });
    }
  }
  sweep();
  setInterval(sweep, DAY / 4).unref();

  return {
    addFile,
    dropUpload,
    start,
    stop,
    removeImages: (id) => ID.test(id) && fs.rmSync(path.join(images, id), { recursive: true, force: true }),
    imagePath: (id, name) => (ID.test(id) && /^[ab]-\d+\.jpg$/.test(name) ? path.join(images, id, name) : null),
    shutdown: () => active.forEach((child) => child.kill()),
  };
}
