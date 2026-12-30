// Tạo môi trường Python cho phần so sánh và file .env nếu chưa có.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const dir = path.join(root, 'python');
const venv = path.join(dir, '.venv');
const bin = path.join(venv, process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
const run = (cmd, args) => spawnSync(cmd, args, { stdio: 'inherit' }).status === 0;

if (!fs.existsSync(bin)) {
  // onnxruntime (OCR) chưa chắc có cho bản Python mới nhất: README của doccompare đã thử 3.12 và 3.13.
  const python = ['python3.12', 'python3.13'].find((p) => spawnSync(p, ['--version']).status === 0);
  if (!python) {
    console.error('Cần Python 3.12 hoặc 3.13. Trên macOS: brew install python@3.12');
    process.exit(1);
  }
  if (!run(python, ['-m', 'venv', venv])) process.exit(1);
}
if (!run(bin, ['-m', 'pip', 'install', '-q', '--disable-pip-version-check', '-r', path.join(dir, 'requirements.txt')])) process.exit(1);
if (!fs.existsSync(path.join(root, '.env'))) fs.copyFileSync(path.join(root, '.env.example'), path.join(root, '.env'));
console.log('Đã sẵn sàng. Điền VNT_API_KEY vào .env, rồi chạy: npm run build && npm start');
