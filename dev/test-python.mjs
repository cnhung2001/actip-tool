// Chạy kiểm tra phần so sánh bằng đúng môi trường Python của ứng dụng.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const dir = path.resolve(import.meta.dirname, '..', 'python');
const venv = path.join(dir, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
const python = process.env.PYTHON || (fs.existsSync(venv) ? venv : 'python3');
process.exit(spawnSync(python, [path.join(dir, 'test_doccompare.py')], { stdio: 'inherit' }).status ?? 1);
