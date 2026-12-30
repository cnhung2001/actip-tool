#!/usr/bin/env python3
"""Tiến trình so sánh do server Node gọi. Mỗi dòng in ra stdout là một JSON.

    python compare_worker.py inspect FILE
    python compare_worker.py compare FILE_1 FILE_2 THU_MUC_ANH [--pages-1 1-2] [--pages-2 2-4]

inspect in {"type":"info", "pages", "scan_pages"}. compare in các dòng {"type":"progress"} rồi {"type":"result"}.
Lỗi đầu vào in {"type":"error", "message"} và thoát với mã 2.
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from dataclasses import asdict
from pathlib import Path

import doccompare as dc

# Mục là hình nhãn hiệu trên bản scan: OCR chỉ thấy phần chữ trong hình, nên phải so bằng mắt.
IMAGE_LABEL = re.compile(r"^(trade\s*-?mark|mark|logo|nhãn hiệu|mẫu nhãn(?: hiệu)?)(\s*\(.*\))?( #\d+)?$", re.I)


def emit(**data):
    print(json.dumps(data, ensure_ascii=False), flush=True)


def inspect(path: Path):
    ext = path.suffix.lower()
    if ext == ".pdf":
        import pdfplumber
        with pdfplumber.open(path) as pdf:
            scans = [i for i, p in enumerate(pdf.pages, 1) if dc.is_scan(p) or len((p.extract_text() or "").strip()) < 20]
            emit(type="info", pages=len(pdf.pages), scan_pages=scans)
    elif ext == ".docx":
        from docx import Document
        Document(str(path))
        emit(type="info", pages=None, scan_pages=[])
    elif ext in dc.IMAGE_EXT:
        from PIL import Image
        with Image.open(path) as img:
            img.verify()
        emit(type="info", pages=1, scan_pages=[1])
    elif ext == ".doc":
        dc.fail("File .doc đời cũ chưa hỗ trợ; hãy lưu lại thành .docx hoặc PDF.")
    else:
        dc.fail("Chỉ nhận PDF, Word (.docx) hoặc ảnh. Hãy chọn file khác.")


def read(path: str, pages: str, step: str):
    spec = f"{path}:{pages}" if pages else path

    def on_page(index, total, ocr):
        emit(type="progress", step=step, page=index, total=total, ocr=ocr)

    emit(type="progress", step=step)
    result = dc.read_document(spec, keep_images=True, on_page=on_page)[1]
    emit(type="progress", step=step, done=True, total=len(result), ocr_pages=sum(p.source == "ocr" for p in result))
    return result


def save_pages(pages, folder: Path, prefix: str):
    out = []
    for p in pages:
        name = None
        if p.image:
            name = f"{prefix}-{p.number}.jpg"
            (folder / name).write_bytes(p.image)
        out.append({"number": p.number, "source": p.source, "image": name, "text": None if name else p.text})
    return out


def compare(args):
    folder = Path(args.images)
    folder.mkdir(parents=True, exist_ok=True)
    pages_1 = read(args.file_1, args.pages_1, "read_1")
    pages_2 = read(args.file_2, args.pages_2, "read_2")

    emit(type="progress", step="extract")
    fields = dc.extract_fields(pages_1)
    emit(type="progress", step="extract", done=True, total=len(fields))

    warnings = []
    if not fields:
        warnings.append("Không tách được mục nào từ file cần kiểm tra. Công cụ cần bảng nhãn | giá trị hoặc các dòng “Nhãn: giá trị”.")
    hay = dc.Haystack(pages_2)
    if not hay.sq:
        warnings.append("File đối chiếu không có nội dung đọc được.")

    emit(type="progress", step="match", page=0, total=len(fields))
    items = []
    for i, f in enumerate(fields, 1):
        r = dc.compare_field(f, hay)
        item = asdict(r)
        if f.source == "ocr" and IMAGE_LABEL.match(f.key):
            item["status"] = "visual"
        by_chars = "ocr" in (r.source_1, r.source_2)
        if r.status in ("mismatch", "review") and not r.count_1:
            item["diff_1"], item["diff_2"] = dc.diff_spans(r.value_1, r.value_2, by_chars)
        else:
            item["diff_1"], item["diff_2"] = [], []
        items.append(item)
        emit(type="progress", step="match", page=i, total=len(fields))
    emit(type="progress", step="match", done=True, total=len(fields))

    summary = {}
    for item in items:
        summary[item["status"]] = summary.get(item["status"], 0) + 1
    emit(type="result", data={
        "items": items, "summary": summary, "warnings": warnings,
        "pages_1": save_pages(pages_1, folder, "a"), "pages_2": save_pages(pages_2, folder, "b"),
    })


def main() -> int:
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="command", required=True)
    a = sub.add_parser("inspect")
    a.add_argument("file")
    b = sub.add_parser("compare")
    b.add_argument("file_1")
    b.add_argument("file_2")
    b.add_argument("images")
    b.add_argument("--pages-1", default="")
    b.add_argument("--pages-2", default="")
    args = ap.parse_args()
    try:
        inspect(Path(args.file)) if args.command == "inspect" else compare(args)
        return 0
    except dc.InputError as e:
        emit(type="error", message=str(e))
        return 2
    except Exception as e:  # file hỏng hoặc có mật khẩu: báo ngắn gọn, chi tiết ra stderr
        import traceback
        traceback.print_exc()
        emit(type="error", message=f"Không đọc được file ({type(e).__name__}). File có thể bị hỏng hoặc có mật khẩu.")
        return 2


if __name__ == "__main__":
    sys.exit(main())
