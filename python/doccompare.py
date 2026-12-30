#!/usr/bin/env python3
"""doccompare - kiểm tra các mục của file gốc có khớp với nội dung file đối chiếu không.

Cách dùng:
    python doccompare.py FILE_GOC FILE_DOI_CHIEU [--only "Name,Full Address"] [--out report]
    python web.py                      # giao diện chọn file trên trình duyệt

FILE có thể là PDF, DOCX hoặc ảnh; thêm ":1-4" sau tên file để chỉ lấy một số trang.
Trang PDF có sẵn text được đọc thẳng (pdfplumber); trang scan và ảnh đi qua OCR (RapidOCR).

Cách kiểm tra: với mỗi mục của file gốc (file 1), tìm giá trị đó trong toàn bộ nội dung file đối chiếu
(file 2) rồi xếp vào một trong các mức: khớp / khớp nhưng khác hình thức / khớp nhưng khác thứ tự /
cần xem lại / lệch / không thấy. Công cụ không hiểu nghĩa của từng mục, nó chỉ đối chiếu chữ.
Báo cáo HTML vẽ vị trí từng mục lên ảnh các trang của file gốc.
"""
from __future__ import annotations

import argparse
import html
import json
import re
import sys
import unicodedata
from collections import Counter
from dataclasses import asdict, dataclass, field
from datetime import date, datetime
from difflib import SequenceMatcher
from pathlib import Path

IMAGE_EXT = {".png", ".jpg", ".jpeg", ".tif", ".tiff", ".bmp", ".webp"}
SHORT_VALUE = 8        # giá trị ngắn hơn mức này (tính theo chữ/số) được so theo từng từ
BOILERPLATE_LEN = 200  # ô một cột dài hơn mức này là văn bản mẫu của form, bỏ qua
OCR_DPI = 300
DISPLAY_DPI = 170      # độ phân giải ảnh trang nhúng vào báo cáo

STATUS = {
    "exact": "Khớp",
    "format": "Khớp, khác hình thức",
    "reordered": "Khớp, khác thứ tự",
    "review": "Cần xem lại",
    "mismatch": "Lệch",
    "not_found": "Không thấy trong file đối chiếu",
    "empty": "Bỏ trống ở file gốc",
}


# ---------------------------------------------------------------- 1. Đọc file

@dataclass
class Page:
    number: int
    text: str
    source: str                      # "text" | "ocr" | "empty"
    tables: list = field(default_factory=list)
    boxes: dict = field(default_factory=dict)   # (bảng, hàng, cột) -> khung (x0, y0, x1, y1), tính theo tỉ lệ 0..1 của trang
    lines: list = field(default_factory=list)   # [(dòng chữ, khung)] theo thứ tự đọc
    classes: list = field(default_factory=list) # các số nhóm nằm ở cột riêng của bảng danh mục
    image: bytes = b""                          # ảnh JPEG của trang, để vẽ vị trí các mục trong báo cáo


class InputError(Exception):
    """Lỗi đầu vào: không thấy file, định dạng chưa hỗ trợ, thiếu phần OCR."""


def fail(message: str):
    raise InputError(message)


def union(boxes):
    """Khung bao quanh nhiều khung (bỏ qua None)."""
    boxes = [b for b in boxes if b]
    if not boxes:
        return None
    return (min(b[0] for b in boxes), min(b[1] for b in boxes), max(b[2] for b in boxes), max(b[3] for b in boxes))


def page_jpeg(img, max_width: int = 1500) -> bytes:
    """Ảnh trang thu nhỏ dạng JPEG để nhúng vào báo cáo."""
    import io
    img = img.convert("RGB")
    if img.width > max_width:
        img = img.resize((max_width, round(img.height * max_width / img.width)))
    buf = io.BytesIO()
    img.save(buf, "JPEG", quality=72)
    return buf.getvalue()


def nfc(s: str) -> str:
    return unicodedata.normalize("NFC", s or "")


def clean_text(s: str) -> str:
    """Chuẩn Unicode và bỏ mã (cid:n) do font PDF không ánh xạ được ký tự."""
    return re.sub(r"\(cid:\d+\)", "", nfc(s))


def clean_cell(s) -> str:
    return re.sub(r"\s+", " ", clean_text(s or "")).strip()


_ocr_engine = None


def settle_colons(text: str, readings: list[str]) -> str:
    """Chọn ':' hay ';' ở từng chỗ có ':' theo đa số các lần đọc. Chỉ tính lần đọc giống hệt ở mọi chữ còn lại."""
    def plain(s):
        return re.sub(r"\s", "", s).replace(":", ";")

    marks = [re.findall(r"[;:]", t) for t in [text, *readings] if plain(t) == plain(text)]
    votes = iter([max(":;", key=column.count) for column in zip(*marks)])
    return re.sub(r"[;:]", lambda m: next(votes) if m.group() == ":" else (next(votes), ";")[1], text)


def read_both_ways(engine):
    """Sửa hai lỗi hay gặp của RapidOCR: lật nhầm dòng chữ, và đọc ';' thành ':'.

    Dòng nào bộ đoán hướng cho là lộn ngược thì đọc cả hai chiều rồi giữ chiều có điểm cao hơn.

    Bộ đoán hướng của RapidOCR hay nhầm với dòng chữ dài; dòng bị lật nhầm đọc ra chữ vô nghĩa, điểm thấp và bị bỏ mất.
    Dòng có ':' được chừa thêm lề rồi đọc lại ở vài kích thước, vì ảnh dòng cắt quá sát làm mất đuôi của ';'.
    """
    import cv2

    classify, recognize = engine.text_cls, engine.text_rec
    flipped: dict[int, object] = {}                 # thứ tự dòng -> ảnh dòng khi chưa lật

    def with_margin(crop, scale):
        crop = cv2.resize(crop, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA if scale < 1 else cv2.INTER_CUBIC)
        return cv2.copyMakeBorder(crop, 4, 4, 4, 4, cv2.BORDER_REPLICATE)

    def text_cls(crops):
        out, labels, elapsed = classify(crops)
        flipped.clear()
        flipped.update({i: crops[i] for i, (label, _) in enumerate(labels) if "180" in label})
        return out, labels, elapsed

    def text_rec(crops, *args):
        crops = list(crops)
        result, elapsed = recognize(crops, *args)
        if flipped:
            again, more = recognize(list(flipped.values()), *args)
            for i, other in zip(flipped, again):
                if float(other[1]) > float(result[i][1]):
                    result[i] = other
                    crops[i] = flipped[i]
            elapsed += more
            flipped.clear()
        doubtful = [i for i, line in enumerate(result) if ":" in line[0] and (";" in line[0] or len(line[0]) >= 40)]
        if doubtful:
            scales = (0.85, 1.2, 1.5)
            again, more = recognize([with_margin(crops[i], k) for i in doubtful for k in scales], *args)
            for n, i in enumerate(doubtful):
                readings = [line[0] for line in again[n * len(scales):(n + 1) * len(scales)]]
                result[i] = (settle_colons(result[i][0], readings), *result[i][1:])
            elapsed += more
        return result, elapsed

    engine.text_cls, engine.text_rec = text_cls, text_rec
    return engine


def ocr_image(img):
    """OCR một ảnh PIL.

    Trả về (text theo thứ tự đọc, các bảng nhãn | giá trị nếu trang có bố cục đó, khung của từng ô bảng, [(dòng, khung)],
    các số nhóm nằm ở cột riêng).
    Mọi khung tính theo tỉ lệ 0..1 của ảnh.
    """
    global _ocr_engine
    if _ocr_engine is None:
        try:
            from rapidocr_onnxruntime import RapidOCR
        except ImportError:
            fail("Gặp trang scan nhưng chưa cài được phần OCR (rapidocr-onnxruntime, cần Python 3.12 hoặc 3.13). "
                 "Cài lại theo README, hoặc chạy với --no-ocr để bỏ qua trang scan.")
        _ocr_engine = read_both_ways(RapidOCR())
    import numpy as np

    arr = np.array(img.convert("RGB"))[:, :, ::-1]  # RapidOCR nhận ảnh BGR
    result, _ = _ocr_engine(arr)
    items = []
    for box, text, _conf in result or []:
        xs, ys = [p[0] for p in box], [p[1] for p in box]
        items.append((min(xs), min(ys), max(xs), max(ys), text))

    w, h = float(img.width), float(img.height)

    def norm(b):
        return (b[0] / w, b[1] / h, b[2] / w, b[3] / h) if b else None

    groups = layout_rows(items, w)
    lines, parts, classes, tables, boxes = [], [], [], [], {}
    for rows in groups:
        blocks, numbers, rest = class_blocks(rows)
        classes += [number for number, _ in numbers]
        for block in blocks:
            block_lines = [(" ".join(it[4] for it in row), norm(union(row))) for row in block]
            lines += block_lines
            parts.append("\n".join(t for t, _ in block_lines))
        pairs = key_value_rows(rest, w)
        if pairs:
            ti = len(tables)
            tables.append([[label, value] for label, value, _, _ in pairs])
            for ri, (_, _, label_box, value_box) in enumerate(pairs):
                boxes[(ti, ri, 0)] = norm(label_box)
                if value_box:
                    boxes[(ti, ri, 1)] = norm(value_box)
        if numbers:                                       # mỗi nhóm thành một mục 'Class 9 | danh mục'
            ti = len(tables)
            tables.append([[f"Class {number}", " ".join(it[4] for row in body for it in row)] for number, body in numbers])
            boxes.update({(ti, ri, 1): norm(union(it for row in body for it in row)) for ri, (_, body) in enumerate(numbers)})
    return "\n\n".join(parts), tables, boxes, lines, classes


def layout_rows(items: list, width: float) -> list:
    """Gom các ô chữ OCR thành dòng theo thứ tự đọc.

    Trả về danh sách nhóm; mỗi nhóm là các dòng, mỗi dòng là các ô từ trái sang phải.
    Trang có khe dọc ở giữa được tách thành nhóm cột trái và nhóm cột phải.
    """
    if not items:
        return []
    groups = [items]
    best = None
    for pct in range(38, 63, 2):
        x = width * pct / 100
        cross = [it for it in items if it[0] < x - 8 and it[2] > x + 8]
        left = [it for it in items if it[2] <= x + 8]
        right = [it for it in items if it[0] >= x - 8]
        if len(left) >= 5 and len(right) >= 5 and len(cross) <= max(2, len(items) // 20):
            if best is None or len(cross) < len(best[0]):
                best = (cross, left, right)
    if best:
        groups = [g for g in best if g]

    out = []
    for group in groups:
        heights = sorted(it[3] - it[1] for it in group)
        tol = 0.6 * heights[len(heights) // 2]
        rows: list[list] = []
        for it in sorted(group, key=lambda it: (it[1] + it[3]) / 2):
            yc = (it[1] + it[3]) / 2
            if rows and abs(yc - rows[-1][0]) < tol:
                rows[-1][1].append(it)
            else:
                rows.append([yc, [it]])
        out.append([sorted(row, key=lambda it: it[0]) for _, row in rows])
    return out


CLASS_NUMBER = re.compile(r"0?[1-9]|[1-3]\d|4[0-5]")            # nhóm Nice: 1 đến 45
CLASS_HEADER = re.compile(r"\bclass\b|\bnhóm\b", re.I)


def class_blocks(rows: list) -> tuple[list, list, list]:
    """Bảng 'số nhóm | danh mục' trên trang scan: đưa mỗi số lên trước danh mục của nó.

    Số nhóm thường căn giữa ô nên nếu đọc theo dòng, nó rơi vào giữa danh mục.
    Trả về (các khối dòng, [(số nhóm, các dòng danh mục)], các dòng ngoài bảng). Trang không có bảng đó thì chỉ có một khối.
    """
    whole = ([rows] if rows else [], [], rows)
    items = [it for row in rows for it in row]

    def mid_x(it):
        return (it[0] + it[2]) / 2

    def mid_y(it):
        return (it[1] + it[3]) / 2

    for head in items:
        if not CLASS_HEADER.search(head[4]) or len(head[4]) > 30:
            continue
        column = [it for it in items if it[1] > head[1] and head[0] <= mid_x(it) <= head[2] and it is not head]
        numbers = sorted((it for it in column if CLASS_NUMBER.fullmatch(it[4].strip())), key=mid_y)
        if not numbers:
            continue
        right = max(it[2] for it in numbers)
        # Tiêu đề cột có thể gồm nhiều dòng, ví dụ '(Class' rồi 'Number)'
        top = max([head[3]] + [it[3] for it in column if it not in numbers and it[3] <= numbers[0][1] and it[0] < right])
        # Bảng kết thúc ở dòng đầu tiên lấn sang cột số mà không phải là số nhóm
        bottom = min([it[1] for it in items if it[1] > numbers[0][1] and it[0] < right and it not in numbers], default=float("inf"))
        numbers = [it for it in numbers if it[1] < bottom]

        before, body, after = [], [], []
        for row in rows:
            y = sum(map(mid_y, row)) / len(row)
            if y <= top:
                before.append(row)
            elif y >= bottom:
                after.append(row)
            else:
                rest = [it for it in row if it not in numbers]
                if rest:
                    body.append(rest)
        n, k = len(body), len(numbers)
        if n < k:
            continue
        ys = [sum(map(mid_y, row)) / len(row) for row in body]
        targets = [mid_y(it) for it in numbers]

        def split(place):
            """Chia các dòng thành k đoạn liên tiếp sao cho vị trí place(đoạn) sát với các số nhất: (độ lệch, các mốc)."""
            best = {0: (0.0, [0])}
            for target in targets:
                step = {}
                for start, (cost, cuts) in best.items():
                    for end in range(start + 1, n + 1):
                        c = cost + abs(place(start, end) - target)
                        if end not in step or c < step[end][0]:
                            step[end] = (c, cuts + [end])
                best = step
            return best[n]

        cuts = min(split(lambda a, b: (ys[a] + ys[b - 1]) / 2),       # số căn giữa ô
                   split(lambda a, b: ys[a]))[1]                       # số căn trên
        found = [(int(num[4]), body[a:b]) for num, a, b in zip(numbers, cuts, cuts[1:])]
        blocks = [[[num]] + goods for num, (_, goods) in zip(numbers, found)]
        return [b for b in [before, *blocks, after] if b], found, before + after
    return whole


def key_value_rows(rows: list, width: float) -> list:
    """Nhận ra bố cục hai cột 'Nhãn : giá trị' trên trang scan (ví dụ giấy chứng nhận) từ vị trí các ô chữ.

    Trả về [[nhãn, giá trị, khung nhãn, khung giá trị], ...] (khung tính bằng điểm ảnh), hoặc [] nếu trang không có bố cục đó.
    """
    tol = max(12.0, width * 0.012)
    pairs = [r for r in rows if len(r) >= 2]
    if len(pairs) < 3:
        return []
    seconds = [r[1][0] for r in pairs]
    value_x = max(seconds, key=lambda x: sum(1 for y in seconds if abs(y - x) <= tol))
    aligned = [r for r in pairs if abs(r[1][0] - value_x) <= tol]
    if len(aligned) < 3:
        return []
    firsts = sorted(r[0][0] for r in aligned)
    label_x = firsts[len(firsts) // 2]
    heights = sorted(it[3] - it[1] for r in rows for it in r)
    line_gap = 2.5 * heights[len(heights) // 2]

    out, last_y = [], None
    for r in rows:
        first, y = r[0], r[0][1]
        at_label = abs(first[0] - label_x) <= 2 * tol
        if len(r) >= 2 and at_label and abs(r[1][0] - value_x) <= 2 * tol:
            out.append([first[4].rstrip(" :"), " ".join(it[4] for it in r[1:]).lstrip(": "), first[:4], union(r[1:])])
        elif len(r) == 1 and at_label and first[2] > value_x and ":" in first[4]:
            label, value = first[4].split(":", 1)          # nhãn và giá trị bị OCR gộp thành một ô
            out.append([label.strip(), value.strip(),
                        (first[0], first[1], value_x - tol, first[3]), (value_x, first[1], first[2], first[3])])
        elif len(r) == 1 and at_label and first[2] < value_x and out:
            out.append([first[4].rstrip(" :"), "", first[:4], None])        # nhãn chưa có giá trị
        elif at_label is False and abs(first[0] - value_x) <= 2 * tol and out and y - last_y <= line_gap:
            out[-1][1] = (out[-1][1] + " " + " ".join(it[4] for it in r)).strip()   # dòng nối tiếp của giá trị
            out[-1][3] = union([out[-1][3]] + list(r))
        else:
            continue
        last_y = y
    return out if len(out) >= 3 else []


def is_scan(page) -> bool:
    """Trang PDF là bản scan nếu có một ảnh phủ gần hết trang, kể cả khi kèm lớp chữ do máy scan tự nhận dạng."""
    area = float(page.width * page.height)
    for im in page.images:
        w = min(im["x1"], page.width) - max(im["x0"], 0)
        h = min(im["bottom"], page.height) - max(im["top"], 0)
        if w > 0 and h > 0 and w * h >= 0.85 * area:
            return True
    return False


def parse_spec(spec: str):
    """'file.pdf:1-4,6' -> (Path, {1,2,3,4,6}); không có phần trang -> (Path, None)."""
    m = re.match(r"^(.*?):(\d[\d,\-\s]*)$", spec)
    if not m or Path(spec).exists():
        return Path(spec), None
    pages = set()
    for part in m.group(2).split(","):
        part = part.strip()
        if "-" in part:
            a, b = part.split("-", 1)
            pages.update(range(int(a), int(b) + 1))
        elif part:
            pages.add(int(part))
    return Path(m.group(1)), pages


def read_document(spec: str, use_ocr: bool = True, keep_images: bool = False, on_page=None) -> tuple[Path, list[Page]]:
    """Đọc một file thành danh sách trang. keep_images=True giữ thêm ảnh từng trang để vẽ lên báo cáo.

    on_page(thứ tự, tổng số trang sẽ đọc, có phải OCR không) được gọi trước khi đọc mỗi trang.
    """
    on_page = on_page or (lambda index, total, ocr: None)
    path, wanted = parse_spec(spec)
    if not path.exists():
        fail(f"Không tìm thấy file: {path}")
    ext = path.suffix.lower()
    pages: list[Page] = []

    def ocr_page(number: int, img) -> Page:
        text, tables, boxes, lines, classes = ocr_image(img)
        tables = [[[clean_cell(c) for c in row] for row in t] for t in tables]
        page = Page(number, nfc(text), "ocr", tables, boxes, [(nfc(t), b) for t, b in lines], classes)
        if keep_images:
            page.image = page_jpeg(img)
        return page

    if ext == ".pdf":
        import pdfplumber
        with pdfplumber.open(path) as pdf:
            numbers = [i for i in range(1, len(pdf.pages) + 1) if not wanted or i in wanted]
            if not numbers:
                fail(f"Khoảng trang không có trong file: file này có {len(pdf.pages)} trang.")
            for index, i in enumerate(numbers, 1):
                p = pdf.pages[i - 1]
                pw, ph = float(p.width), float(p.height)

                def norm(b, pw=pw, ph=ph):
                    return (b[0] / pw, b[1] / ph, b[2] / pw, b[3] / ph)

                text = clean_text(p.extract_text() or "")
                has_text, scanned = len(text.strip()) >= 20, is_scan(p)
                needs_ocr = use_ocr and (scanned or not has_text)
                on_page(index, len(numbers), needs_ocr)
                if needs_ocr:
                    # Lớp chữ có sẵn trong bản scan thường nhiều lỗi, nên tự OCR lại thay vì dùng nó
                    pages.append(ocr_page(i, p.to_image(resolution=OCR_DPI).original))
                    continue
                if has_text:
                    lines = [(clean_text(ln["text"]), norm((ln["x0"], ln["top"], ln["x1"], ln["bottom"])))
                             for ln in p.extract_text_lines() if ln["text"].strip()]
                if has_text and scanned:
                    # --no-ocr: dùng tạm lớp chữ có sẵn của bản scan
                    page = Page(i, "\n".join(t for t, _ in lines) or text, "ocr", lines=lines)
                elif has_text:
                    tables, boxes = [], {}
                    for ti, t in enumerate(p.find_tables()):
                        tables.append([[clean_cell(c) for c in row] for row in t.extract()])
                        for ri, row in enumerate(t.rows):
                            for ci, cell in enumerate(row.cells):
                                if cell:
                                    boxes[(ti, ri, ci)] = norm(cell)
                    if tables:
                        # Text thô của trang có thể chen chữ của ô bên cạnh vào giữa một ô (ví dụ số nhóm nằm giữa
                        # danh mục hàng hoá), nên đặt nội dung từng ô lên trước để mỗi ô luôn liền mạch khi dò tìm.
                        cells = "\n".join(c for t in tables for row in t for c in row if c)
                        page_text = cells + "\n\n" + text
                    else:
                        page_text = "\n".join(t for t, _ in lines) or text
                    page = Page(i, page_text, "text", tables, boxes, lines)
                else:
                    page = Page(i, "", "empty")
                if keep_images:
                    page.image = page_jpeg(p.to_image(resolution=DISPLAY_DPI).original)
                pages.append(page)

    elif ext == ".docx":
        on_page(1, 1, False)
        from docx import Document
        from docx.table import Table
        doc = Document(str(path))
        parts, tables = [], []
        for block in doc.iter_inner_content():
            if isinstance(block, Table):
                rows = []
                for row in block.rows:
                    cells, seen = [], set()
                    for c in row.cells:          # ô gộp bị lặp lại, chỉ lấy một lần
                        if id(c._tc) in seen:
                            continue
                        seen.add(id(c._tc))
                        cells.append(clean_cell(c.text))
                    rows.append(cells)
                    parts.extend(c for c in cells if c)
                tables.append(rows)
            elif block.text.strip():
                parts.append(clean_text(block.text))
        pages.append(Page(1, "\n".join(parts), "text", tables))

    elif ext in IMAGE_EXT:
        from PIL import Image
        on_page(1, 1, use_ocr)
        pages.append(ocr_page(1, Image.open(path)) if use_ocr else Page(1, "", "empty"))

    elif ext == ".doc":
        fail("File .doc đời cũ chưa hỗ trợ; hãy lưu lại thành .docx hoặc PDF.")
    else:
        fail(f"Định dạng chưa hỗ trợ: {ext}")
    return path, pages


# ------------------------------------------------- 2. Tách các mục từ file 1

@dataclass
class Field:
    key: str
    value: str
    page: int
    source: str = "text"      # "ocr" nếu mục này được đọc từ trang scan
    bbox: tuple | None = None # vị trí giá trị trên trang (x0, y0, x1, y1 theo tỉ lệ 0..1), nếu biết


def trailing_paren(s: str):
    """Nội dung của cặp ngoặc đơn cuối chuỗi, ví dụ 'ຊື່ (Name)' -> 'Name'. Hiểu được ngoặc lồng nhau."""
    s = s.rstrip()
    if not s.endswith(")"):
        return None
    depth = 0
    for i in range(len(s) - 1, -1, -1):
        if s[i] == ")":
            depth += 1
        elif s[i] == "(":
            depth -= 1
            if depth == 0:
                return s[i + 1:-1].strip() or None
    return None


def bilingual_label(cell: str):
    """Ô là nhãn song ngữ nếu kết thúc bằng '(English)' và phần đứng trước không có chữ Latin."""
    p = trailing_paren(cell)
    if p is None:
        return None
    prefix = cell.rstrip()[: -(len(p) + 2)]
    return None if re.search(r"[A-Za-z0-9]", prefix) else p


def label_of(cell: str) -> str:
    return trailing_paren(cell) or cell.rstrip(" :")


LABEL_LINE = re.compile(r"^\s*([^\W\d_][^:\n]{1,48}?)\s*:\s*(\S.*)$")


def fields_from_lines(lines: list) -> list:
    """Các bộ (nhãn, giá trị, khung) từ những dòng dạng 'Nhãn: giá trị'.

    lines là [(dòng chữ, khung hoặc None)]. Danh sách hoặc đoạn dài được nối qua các dòng kế tiếp.
    """
    out, open_value = [], False
    for line, box in lines:
        line = line.strip()
        m = LABEL_LINE.match(line)
        if m and not (m.group(1)[-1].isdigit() and m.group(2)[0].isdigit()):     # bỏ qua giờ phút như 06:59
            out.append([m.group(1).strip(" ."), m.group(2).strip(), [box]])
            open_value = (";" in m.group(2) or len(line) >= 70) and not line.endswith(".")
        elif line and open_value:
            out[-1][1] += " " + line
            out[-1][2].append(box)
            open_value = not line.endswith(".")
        else:
            open_value = False
    return [(label, value.strip(" .") if ";" not in value else value.strip(), union(boxes)) for label, value, boxes in out]


def extract_fields(pages: list[Page]) -> list[Field]:
    fields: list[Field] = []
    section, columns = "", None

    def push(key: str, value: str, page: Page, bbox=None):
        n = sum(1 for f in fields if f.key == key or f.key.startswith(key + " #"))
        fields.append(Field(f"{key} #{n + 1}" if n else key, value, page.number, page.source, bbox))

    def add(label: str, value: str, page: Page, bbox=None):
        push(f"{section} / {label}" if section and label and label != section else (label or section), value, page, bbox)

    # Form song ngữ: nhãn có dạng "... (English)". Xét trên cả tài liệu vì bảng có thể kéo sang trang sau.
    is_bilingual = any(r and r[0] and trailing_paren(r[0]) for p in pages for t in p.tables for r in t)

    for page in pages:
        if not page.tables:      # trang không có bảng: lấy các dòng dạng "Nhãn: giá trị"
            for label, value, bbox in fields_from_lines(page.lines or [(ln, None) for ln in page.text.splitlines()]):
                push(label, value, page, bbox)
        for ti, table in enumerate(page.tables):
            for ri, row in enumerate(table):
                cells = list(row)
                filled = [ci for ci, c in enumerate(cells) if c]
                if not filled:
                    continue
                first = cells[0]

                def box(ci, ti=ti, ri=ri):
                    return page.boxes.get((ti, ri, ci))

                # Hàng tiêu đề mục: "2. ... (APPLICANT)"
                if len(filled) == 1 and first and re.match(r"^\d+\.\s*\S", first) and len(first) < 150:
                    section = trailing_paren(first) or re.sub(r"^\d+\.\s*", "", first)
                    columns = None
                    continue

                # Hàng tiêu đề cột: mọi ô đều là nhãn -> các hàng sau là bản ghi
                if len(filled) >= 2 and all(bilingual_label(cells[ci]) for ci in filled):
                    columns = [bilingual_label(cells[ci]) for ci in filled]
                    continue
                if columns and first and not bilingual_label(first) and len(filled) >= 2:
                    for name, ci in zip(columns, filled):
                        add(name, cells[ci], page, box(ci))
                    continue
                columns = None

                if len(filled) == 1 and first:
                    if len(first) > BOILERPLATE_LEN:
                        continue                                       # văn bản mẫu của form
                    if bilingual_label(first) or not is_bilingual:
                        add(label_of(first), "", page, box(1) or box(0))   # nhãn chưa điền
                    else:
                        add("", first, page, box(0))                       # giá trị nằm riêng dưới tiêu đề mục
                    continue
                if not first:
                    continue

                # Hàng nhãn | giá trị, có thể có hai cặp trên một hàng
                if len(cells) >= 4 and cells[2] and bilingual_label(cells[2]):
                    add(label_of(first), cells[1], page, box(1))
                    add(label_of(cells[2]), cells[3], page, box(3))
                else:
                    ci = next((ci for ci in filled if ci >= 1), None)
                    add(label_of(first), cells[ci] if ci else "", page, box(ci or 1) or box(0))

    return fields


# ------------------------------------------------------ 3. Chuẩn hoá và so khớp

def collapse(s: str) -> str:
    return re.sub(r"\s+", " ", s).strip()


def strip_marks(s: str) -> str:
    s = "".join(c for c in unicodedata.normalize("NFD", s) if unicodedata.category(c) != "Mn")
    return s.replace("đ", "d").replace("Đ", "D")


def squash(text: str, keep_marks: bool = True):
    """Chỉ giữ chữ và số, viết thường. Trả về (chuỗi, vị trí gốc của từng ký tự)."""
    out, idx = [], []
    for i, ch in enumerate(text):
        norm = unicodedata.normalize("NFKC", ch).casefold()
        if not keep_marks:
            norm = strip_marks(norm)
        for c in norm:
            if c.isalnum():
                out.append(c)
                idx.append(i)
    return "".join(out), idx


TOKEN = re.compile(r"[^\W\d_]+|\d+")   # cụm chữ hoặc cụm số, nên 'CHINA322000' tách thành hai từ


def tokens(s: str) -> list[str]:
    return [t.casefold() for t in TOKEN.findall(s)]


MONTHS = {m: i for i, names in enumerate(
    ["jan january", "feb february", "mar march", "apr april", "may", "jun june", "jul july",
     "aug august", "sep sept september", "oct october", "nov november", "dec december"], 1)
    for m in names.split()}
_MON = "|".join(sorted(MONTHS, key=len, reverse=True))
DATE_PATTERNS = [
    (re.compile(r"(?<!\d)(\d{1,2})\s*[/.\-]\s*(\d{1,2})\s*[/.\-]\s*(\d{4})(?!\d)"), "dmy"),
    (re.compile(r"(?<!\d)(\d{4})-(\d{1,2})-(\d{1,2})(?!\d)"), "ymd"),
    (re.compile(rf"(?<![a-z])({_MON})\.?\s*(\d{{1,2}})(?:st|nd|rd|th)?\s*,?\s*(\d{{4}})(?!\d)"), "Mdy"),
    (re.compile(rf"(?<!\d)(\d{{1,2}})(?:st|nd|rd|th)?\s*({_MON})\.?\s*,?\s*(\d{{4}})(?!\d)"), "dMy"),
    (re.compile(r"ngay\s*(\d{1,2})\s*thang\s*(\d{1,2})\s*nam\s*(\d{4})"), "dmy"),
]


def find_dates(text: str) -> list[tuple[date, int, int]]:
    """Mọi ngày tháng nhận ra được trong text: [(ngày, vị trí đầu, vị trí cuối)]."""
    low = strip_marks(text).lower()
    if len(low) != len(text):
        low = text.lower()
    found = []
    for pattern, order in DATE_PATTERNS:
        for m in pattern.finditer(low):
            g = m.groups()
            try:
                if order == "dmy":
                    d = date(int(g[2]), int(g[1]), int(g[0]))
                elif order == "ymd":
                    d = date(int(g[0]), int(g[1]), int(g[2]))
                elif order == "Mdy":
                    d = date(int(g[2]), MONTHS[g[0]], int(g[1]))
                else:
                    d = date(int(g[2]), MONTHS[g[1]], int(g[0]))
            except ValueError:
                continue
            found.append((d, m.start(), m.end()))
    return found


@dataclass
class Hit:
    status: str
    start: int = -1
    end: int = -1
    note: str = ""
    ratio: float = 0.0


def describe_diff(a: str, b: str) -> str:
    """Nói ngắn gọn hai chuỗi 'cùng nội dung' khác nhau ở đâu."""
    a, b = collapse(a), collapse(b)
    diffs = []
    if squash(a)[0] == squash(b)[0] and "".join(c for c in a if c.isalnum()) != "".join(c for c in b if c.isalnum()):
        diffs.append("hoa/thường")
    if re.sub(r"[\w\s]", "", a) != re.sub(r"[\w\s]", "", b):
        diffs.append("dấu câu hoặc ngoặc")
    if re.sub(r"[^\w\s]", "", a).split() != re.sub(r"[^\w\s]", "", b).split() and \
            [t.casefold() for t in re.sub(r"[^\w\s]", " ", a).split()] != [t.casefold() for t in re.sub(r"[^\w\s]", " ", b).split()]:
        diffs.append("khoảng trắng")
    return "Khác " + ", ".join(diffs) if diffs else "Khác cách viết"


def is_permutation(toks: list[str], window: str) -> bool:
    """window có phải đúng các từ trong toks ghép lại theo một thứ tự khác không."""
    if sum(map(len, toks)) != len(window) or Counter("".join(toks)) != Counter(window):
        return False
    left = Counter(toks)

    def walk(pos: int) -> bool:
        if pos == len(window):
            return True
        for t in sorted((t for t, n in left.items() if n > 0), key=len, reverse=True):
            if window.startswith(t, pos):
                left[t] -= 1
                if walk(pos + len(t)):
                    return True
                left[t] += 1
        return False

    return walk(0)


def span_score(want: list[str], have: list[str]) -> float:
    """Điểm tương ứng giữa hai dãy từ, không xét thứ tự: từ trùng được cộng, từ gần giống cộng một phần, từ thừa bị trừ."""
    left_w, left_h = Counter(want), Counter(have)
    common = left_w & left_h
    score = float(sum(len(t) * n for t, n in common.items()))
    rest_w = list((left_w - common).elements())
    rest_h = list((left_h - common).elements())
    for w in rest_w:
        best_r, best_h = 0.0, None
        for h in rest_h:
            r = SequenceMatcher(None, w, h, autojunk=False).ratio()
            if r > best_r:
                best_r, best_h = r, h
        if best_h is not None and best_r >= 0.6:
            rest_h.remove(best_h)
            score += best_r * len(w)
        else:
            score -= 0.5 * len(w)
    return score - 0.5 * sum(map(len, rest_h))


def text_segments(page: Page) -> list[tuple[int, int, tuple]]:
    """[(đầu, cuối, khung)] của từng ô bảng và từng dòng, theo vị trí ký tự trong page.text."""
    out, pos = [], 0
    if page.source == "text":              # text của trang có bảng bắt đầu bằng nội dung từng ô (xem read_document)
        for ti, table in enumerate(page.tables):
            for ri, row in enumerate(table):
                for ci, cell in enumerate(row):
                    if cell:
                        box = page.boxes.get((ti, ri, ci))
                        if box:
                            out.append((pos, pos + len(cell), box))
                        pos += len(cell) + 1
    for line, box in page.lines:
        i = page.text.find(line, pos)
        if i >= 0:
            if box:
                out.append((i, i + len(line), box))
            pos = i + len(line)
    return out


def span_box(page: Page, start: int, end: int):
    """Khung bao quanh đoạn [start, end) của page.text. Đoạn chỉ chiếm một phần dòng thì khung được cắt theo tỉ lệ ký tự."""
    boxes = []
    for s, e, (x0, y0, x1, y1) in text_segments(page):
        a, b = max(s, start), min(e, end)
        if a >= b:
            continue
        one_line = (y1 - y0) < 0.03
        if one_line and (b - a) < (e - s):
            width = (x1 - x0) / (e - s)
            x0, x1 = max(x0, x0 + (a - s - 1) * width), min(x1, x0 + (b - s + 1) * width)
        boxes.append((x0, y0, x1, y1))
    return union(boxes)


CLASS_LINE = re.compile(r"(?mi)^\s*(?:class|nhóm)\s*(\d{1,2})\s*:")          # 'Class 09: ...' ở đầu dòng
CLASS_KEY = re.compile(r"^(?:(?:international|nice|int\W*l)\s+)?(?:class(?:es)?|nhóm)(?:\s*\(.*\))?$", re.I)
CLASS_LIST = re.compile(r"\d{1,2}(?:(?:\s*[,;&]\s*|\s*,?\s*(?:and|và)\s+)\d{1,2})*")


class Haystack:
    """Toàn bộ nội dung file 2 cùng các chỉ mục để dò tìm."""

    def __init__(self, pages: list[Page]):
        self.pages = pages
        parts, self.spans, pos = [], [], 0
        for p in pages:
            parts.append(p.text)
            self.spans.append((pos, pos + len(p.text), p.number, p.source))
            pos += len(p.text) + 1
        self.text = "\n".join(parts)
        self.sq, self.sq_map = squash(self.text)
        self.sq2, self.sq2_map = squash(self.text, keep_marks=False)
        self.toks = [(m.group().casefold(), m.start(), m.end()) for m in TOKEN.finditer(self.text)]
        self.matcher = SequenceMatcher(None, "", self.sq, autojunk=False)
        self.dates = find_dates(self.text)
        self.segments = {squash(seg)[0] for p in pages
                         for seg in re.split(r"[;:\n]" if p.source == "ocr" else r"[;\n]", p.text)} - {""}
        self.classes = {n for p in pages for n in p.classes} | {int(n) for n in CLASS_LINE.findall(self.text)}

    def page_of(self, pos: int):
        for start, end, number, source in self.spans:
            if start <= pos <= end:
                return number, source
        return (self.spans[-1][2], self.spans[-1][3]) if self.spans else (0, "")

    def places(self, start: int, end: int) -> list[dict]:
        """Vị trí của đoạn [start, end) trên từng trang mà nó đi qua. bbox là None khi trang không có toạ độ (file Word)."""
        out = []
        for page, (p0, p1, number, _) in zip(self.pages, self.spans):
            a, b = max(start, p0), min(end, p1)
            if a < b:
                out.append({"page": number, "bbox": span_box(page, a - p0, b - p0), "start": a - p0, "end": b - p0})
        return out

    def snippet(self, start: int, end: int) -> str:
        return collapse(self.text[start:end])

    def _span(self, index_map: list[int], i: int, n: int):
        return index_map[i], index_map[i + n - 1] + 1

    def _find_tokens(self, want: list[str], strip: bool):
        have = [strip_marks(t) if strip else t for t, _, _ in self.toks]
        want = [strip_marks(t) if strip else t for t in want]
        for i in range(len(have) - len(want) + 1):
            if have[i:i + len(want)] == want:
                return self.toks[i][1], self.toks[i + len(want) - 1][2]
        return None

    def refine_span(self, value: str, start: int, end: int, by_chars: bool = False):
        """Từ vùng gần đúng [start, end), chọn dãy từ liên tiếp trong file 2 tương ứng nhất với giá trị.

        by_chars=True khi giá trị đọc bằng OCR: chữ OCR hay dính liền nên chấm điểm theo ký tự thay vì theo từ.
        """
        want = tokens(value)
        idx = [i for i, (_, a, b) in enumerate(self.toks) if b > start and a < end]
        if not idx or not want:
            return start, end
        a_sq = squash(value)[0]
        best = (float("-inf"), idx[0], idx[-1])
        for i in range(max(0, idx[0] - 3), min(len(self.toks), idx[0] + 4)):
            for j in range(max(i, idx[-1] - 3), min(len(self.toks), idx[-1] + 7)):
                have = [t for t, _, _ in self.toks[i:j + 1]]
                if by_chars:
                    b_sq = "".join(have)
                    same = sum(m.size for m in SequenceMatcher(None, a_sq, b_sq, autojunk=False).get_matching_blocks())
                    score = same - 0.5 * (len(a_sq) - same) - 0.5 * (len(b_sq) - same)
                else:
                    score = span_score(want, have)
                if score > best[0]:
                    best = (score, i, j)
        return self.toks[best[1]][1], self.toks[best[2]][2]

    def find(self, value: str, value_is_ocr: bool = False) -> Hit:
        value = collapse(nfc(value))
        a, _ = squash(value)
        short = len(a) <= SHORT_VALUE

        # 1) Nguyên văn (chỉ bỏ qua khác biệt xuống dòng)
        pattern = r"\s+".join(re.escape(w) for w in value.split())
        if short:
            pattern = r"(?<!\w)" + pattern + r"(?!\w)"
        m = re.search(pattern, self.text)
        if m:
            return Hit("exact", m.start(), m.end(), ratio=1.0)
        if not a:
            return Hit("not_found")

        # 2) Giá trị ngắn: so theo từng từ để '16' không khớp nhầm vào '2016'
        if short:
            want = tokens(value)
            span = self._find_tokens(want, strip=False)
            if span:
                return Hit("format", *span, note=describe_diff(value, self.text[span[0]:span[1]]), ratio=1.0)
            span = self._find_tokens(want, strip=True)
            if span:
                return Hit("review", *span, note="Chỉ khớp khi bỏ dấu", ratio=1.0)
            return Hit("not_found")

        # 3) Cùng chữ và số, khác hoa/thường, dấu câu hoặc khoảng trắng
        i = self.sq.find(a)
        if i >= 0:
            s, e = self._span(self.sq_map, i, len(a))
            return Hit("format", s, e, note=describe_diff(value, self.text[s:e]), ratio=1.0)

        # 4) Cùng các từ nhưng khác thứ tự; đồng thời tìm đoạn giống nhất
        self.matcher.set_seq1(a)
        blocks = sorted((b for b in self.matcher.get_matching_blocks() if b.size), key=lambda b: -b.size)[:6]
        starts = {min(max(0, b.b - b.a), max(0, len(self.sq) - len(a))) for b in blocks}
        toks = tokens(value)
        best = (0.0, 0, 0)
        for s in starts:
            window = self.sq[s:s + len(a)]
            if is_permutation(toks, window):
                s0, e0 = self._span(self.sq_map, s, len(window))
                return Hit("reordered", s0, e0, note="Cùng các từ, khác thứ tự", ratio=1.0)
            r = SequenceMatcher(None, a, window, autojunk=False).ratio()
            if r > best[0]:
                best = (r, s, s + len(window))

        # 5) Chỉ khớp khi bỏ dấu tiếng Việt
        a2, _ = squash(value, keep_marks=False)
        j = self.sq2.find(a2)
        if j >= 0:
            s, e = self._span(self.sq2_map, j, len(a2))
            return Hit("review", s, e, note="Chỉ khớp khi bỏ dấu", ratio=1.0)

        # 6) Gần giống: nhiều khả năng là lỗi gõ (hoặc lỗi OCR nếu trang đó là bản scan)
        ratio, s, e = best
        if ratio >= (0.6 if len(a) >= 16 else 0.75) and e > s:      # chuỗi ngắn dễ giống nhau ngẫu nhiên
            inner = [b for b in SequenceMatcher(None, a, self.sq[s:e], autojunk=False).get_matching_blocks() if b.size]
            s0 = self.sq_map[s + inner[0].b]
            e0 = self.sq_map[s + inner[-1].b + inner[-1].size - 1] + 1
            while s0 > 0 and self.text[s0 - 1].isalnum():
                s0 -= 1
            while e0 < len(self.text) and self.text[e0].isalnum():
                e0 += 1
            found_in_ocr = self.page_of(s0)[1] == "ocr"
            if not found_in_ocr:                  # chữ OCR hay dính liền nên không tách theo từ được
                s0, e0 = self.refine_span(value, s0, e0, by_chars=value_is_ocr)
            if (found_in_ocr or value_is_ocr) and ratio >= 0.85:
                return Hit("review", s0, e0, note="Gần khớp; có phần đọc bằng OCR nên chỗ khác nhau có thể là lỗi nhận dạng", ratio=ratio)
            return Hit("mismatch", s0, e0, note="Đoạn giống nhất trong file đối chiếu", ratio=ratio)
        return Hit("not_found", ratio=ratio)


def extra_elements(hay: Haystack, start: int, end: int, known: set, fuzzy: bool = False) -> list[str]:
    """Các phần tử danh sách ở file 2 (trong và sát vùng đã khớp) mà file 1 không có.

    fuzzy=True khi file 1 đọc bằng OCR: phần tử gần giống một phần tử của file 1 không bị coi là thừa.
    """
    text = hay.text
    left = text[max(0, start - 300):start]
    cut = max(left.rfind(":"), left.rfind("\n\n"))
    left = left[cut + 1:] if cut >= 0 else left
    right = text[end:end + 300]
    stop = re.search(r"\.(\s|$)|\n\s*\n", right)
    right = right[:stop.start()] if stop else right
    # OCR hay đọc ';' thành ':', nên trên bản scan coi hai dấu này như nhau
    sep = r"[;:]" if hay.page_of(start)[1] == "ocr" else ";"
    parts = re.split(sep, text[start:end])
    if left.rstrip().endswith(";"):
        parts = re.split(sep, left) + parts
    if re.match(sep, right.lstrip()):
        parts += re.split(sep, right)[1:]
    extra = []
    for part in parts:
        part = collapse(part).strip(" .")
        key = squash(part)[0]
        if fuzzy and any(SequenceMatcher(None, key, k, autojunk=False).ratio() >= 0.85 for k in known):
            continue
        if key and key not in known and part not in extra:
            extra.append(part if len(part) <= 80 else part[:79] + "…")
    return extra[:10]


@dataclass
class Result:
    key: str
    value_1: str
    status: str
    status_text: str
    value_2: str = ""
    note: str = ""
    page_1: int = 0
    page_2: int = 0
    source_2: str = ""
    source_1: str = "text"
    bbox_1: tuple | None = None   # vị trí của mục trên trang file 1
    similarity: float = 0.0
    places_2: list = field(default_factory=list)   # vị trí ở file 2: [{page, bbox, start, end}], start/end tính trong text của trang
    missing: list = field(default_factory=list)    # danh sách: phần tử file 2 không có
    extra: list = field(default_factory=list)      # danh sách: phần tử file 2 có thêm
    unsure: list = field(default_factory=list)     # danh sách: phần tử cần xem lại
    count_1: int = 0                               # danh sách: số phần tử ở file 1


def compare_field(f: Field, hay: Haystack) -> Result:
    res = Result(f.key, f.value, "empty", STATUS["empty"], page_1=f.page, source_1=f.source, bbox_1=f.bbox)
    from_ocr = f.source == "ocr"
    if not f.value.strip():
        return res

    def fill(hit: Hit) -> Result:
        res.status, res.status_text, res.note, res.similarity = hit.status, STATUS[hit.status], hit.note, round(hit.ratio, 3)
        if hit.start >= 0:
            res.value_2 = hay.snippet(hit.start, hit.end)
            res.page_2, res.source_2 = hay.page_of(hit.start)
            res.places_2 = hay.places(hit.start, hit.end)
            if hit.status in ("mismatch", "review") and not is_list:
                where = describe_parts(res.value_1, res.value_2, by_chars="ocr" in (res.source_1, res.source_2))
                if where:
                    ocr_hint = "ocr" in (res.source_1, res.source_2) and hit.status == "review"
                    res.note = where + (". Có phần đọc bằng OCR nên có thể chỉ là lỗi nhận dạng" if ocr_hint else "")
        return res

    whole = hay.find(f.value, from_ocr)
    matched = whole.status in ("exact", "format", "reordered")
    items = [x.strip().rstrip(".").strip() for x in f.value.split(";")]
    items = [x for x in items if x]
    is_list = len(items) >= 3          # danh sách ngăn bằng dấu chấm phẩy
    if matched and not is_list:
        return fill(whole)

    # Mục liệt kê số nhóm ('09, 12, 35 and 37'): so với các số nhóm của bảng danh mục
    if not matched and hay.classes and CLASS_KEY.match(f.key) and CLASS_LIST.fullmatch(f.value.strip(" .")):
        want = {int(n) for n in re.findall(r"\d+", f.value)}
        found = ", ".join(map(str, sorted(hay.classes)))
        if want == hay.classes:
            res = fill(Hit("format", note="Cùng các nhóm, khác cách viết", ratio=1.0))
        else:
            res = fill(Hit("review", note=f"Số nhóm đọc được trong file đối chiếu: {found}"))
        res.value_2 = found
        return res

    # Mục ngày tháng: so theo ngày, không so theo cách viết
    dates = find_dates(f.value)
    if dates and len(squash(f.value)[0]) <= 24:
        for d, s, e in hay.dates:
            if d == dates[0][0]:
                return fill(Hit("format", s, e, note="Cùng ngày, khác cách viết", ratio=1.0))
        others = sorted({d for d, _, _ in hay.dates})[:4]
        hit = Hit("not_found")
        if others:
            hit.note = "Ngày có trong file đối chiếu: " + ", ".join(d.strftime("%d/%m/%Y") for d in others)
        return fill(hit)

    # Mục dạng danh sách: kiểm tra từng phần tử theo cả hai chiều, kể cả khi cả chuỗi đã khớp,
    # vì file 2 có thể có thêm phần tử mà file 1 thiếu
    if is_list:
        hits = []
        for x in items:
            h = hay.find(x, from_ocr)
            key = squash(x)[0]
            if h.status in ("exact", "format", "reordered") and len(key) <= SHORT_VALUE and key not in hay.segments:
                h = Hit("review", h.start, h.end)      # chỉ xuất hiện bên trong một cụm khác, ví dụ 'paper' trong 'carbon paper'
            hits.append((x, h))
        ok = [x for x, h in hits if h.status in ("exact", "format", "reordered")]
        unsure = [x for x, h in hits if h.status == "review"]
        missing = [x for x, h in hits if h.status in ("mismatch", "not_found")]
        located = [h for _, h in hits if h.start >= 0 and h.status in ("exact", "format", "reordered")]
        if (len(ok) + len(unsure)) * 3 <= len(items) or not located:   # gần như không có phần tử nào: coi như không có danh sách này
            if whole.status == "mismatch":
                return fill(whole)
            return fill(Hit("not_found", note=f"Chỉ {len(ok) + len(unsure)}/{len(items)} phần tử xuất hiện trong file đối chiếu"))
        start, end = min(h.start for h in located), max(h.end for h in located)
        extra = extra_elements(hay, start, end, {squash(part)[0] for x in items for part in [x, *x.split(":")]},
                               fuzzy=from_ocr or hay.page_of(start)[1] == "ocr")
        order = [h.start for _, h in hits if h.start >= 0]
        status = "mismatch" if missing or extra else "review" if unsure else \
            whole.status if matched else "reordered" if order != sorted(order) else "format"
        note = f"{len(ok)}/{len(items)} phần tử có trong file đối chiếu"
        if status == "reordered":
            note += "; khác thứ tự"
        if missing:
            note += "; file đối chiếu không có: " + "; ".join(missing)
        if extra:
            note += "; file đối chiếu có thêm: " + "; ".join(extra)
        if unsure:
            note += "; cần xem lại: " + "; ".join(unsure)
        res = fill(Hit(status, start, end, note=note, ratio=len(ok) / len(items)))
        res.missing, res.extra, res.unsure, res.count_1 = missing, extra, unsure, len(items)
        return res

    return fill(whole)


# ---------------------------------------------------------------- 4. Báo cáo

PROBLEM = ("mismatch", "review")     # các mức cần người xem: được làm nổi bật trong báo cáo

CSS = """
*{box-sizing:border-box}
html,body{height:100%}
body{margin:0;font:14px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#1f2328;background:#eef0f3}
.exact{--c:#188038;--f:rgba(24,128,56,.13);--bg:#e3f4e8}
.format,.reordered{--c:#1a5fc4;--f:rgba(26,95,196,.12);--bg:#e2edfc}
.review{--c:#c56a00;--f:rgba(227,116,0,.22);--bg:#fff0d6}
.mismatch{--c:#d0271d;--f:rgba(217,48,37,.22);--bg:#fde4e2}
.not_found,.empty{--c:#737a84;--f:rgba(115,122,132,.10);--bg:#eceef1}
header{position:sticky;top:0;z-index:20;background:#fff;border-bottom:1px solid #d3d9e0;padding:10px 20px;display:flex;flex-wrap:wrap;gap:8px 22px;align-items:center}
h1{font-size:18px;margin:0}
.files{font-size:13px;line-height:1.6;min-width:0}
.files b{overflow-wrap:anywhere}
.tag{display:inline-block;font-size:10.5px;font-weight:700;letter-spacing:.05em;text-transform:uppercase;padding:1px 6px;border-radius:4px;margin-right:6px;background:#1f2328;color:#fff;vertical-align:1px}
.tag.t2{background:#6e7781}
.chips{display:flex;flex-wrap:wrap;gap:6px;margin-left:auto}
.chip{display:inline-flex;align-items:center;padding:2px 10px;border-radius:999px;font-size:12.5px;font-weight:650;white-space:nowrap;color:var(--c);background:var(--bg)}
.filters{display:flex;border:1px solid #c9d0d8;border-radius:8px;overflow:hidden}
.filters button{font:inherit;font-size:13px;font-weight:600;padding:5px 12px;border:0;background:#fff;color:#424a53;cursor:pointer}
.filters button+button{border-left:1px solid #c9d0d8}
.filters button.sel{background:#1f2328;color:#fff}
.back{font-size:13px;font-weight:600;color:#1a5fc4;text-decoration:none}
main{display:grid;grid-template-columns:minmax(0,1.08fr) minmax(0,1fr);height:calc(100vh - var(--head,58px))}
main.single{grid-template-columns:minmax(0,860px);justify-content:center}
.doc,.list{overflow:auto;padding:14px 20px 70px}
.doc{background:#dde1e6;border-right:1px solid #cbd2d9;padding-left:34px}
.legend{display:flex;flex-wrap:wrap;gap:4px 14px;font-size:12px;color:#424a53;margin:0 0 10px}
.legend i{display:inline-block;width:12px;height:12px;border:2px solid var(--c);background:var(--f);border-radius:3px;margin-right:5px;vertical-align:-2px}
.pagelabel{font-size:11.5px;font-weight:700;color:#57606a;margin:2px 0 6px;text-transform:uppercase;letter-spacing:.05em}
.sheet{position:relative;background:#fff;box-shadow:0 1px 5px rgba(0,0,0,.28);margin-bottom:24px}
.sheet img{display:block;width:100%;height:auto}
.box{position:absolute;border:2px solid var(--c);background:var(--f);border-radius:3px;cursor:pointer}
.box.empty{border-style:dashed}
.box.mismatch,.box.review{border-width:3px;box-shadow:0 0 0 4px var(--f);z-index:2}
.num{position:absolute;right:100%;top:50%;transform:translateY(-50%);margin-right:3px;min-width:20px;height:20px;padding:0 5px;border-radius:10px;background:var(--c);color:#fff;font-size:11.5px;font-weight:700;display:flex;align-items:center;justify-content:center;box-shadow:0 0 0 2px #fff}
.box.mismatch .num,.box.review .num{min-width:24px;height:24px;border-radius:12px;font-size:13px}
.pin{position:absolute;left:-26px;width:0;height:0;margin-top:-9px;border:9px solid transparent;border-left:13px solid var(--c)}
.box.on,.box.hv{outline:3px solid #1f2328;outline-offset:2px;z-index:5}
.attention{background:#fff;border:1px solid #d3d9e0;border-radius:10px;padding:12px 12px 8px;margin-bottom:14px}
.attention h2{font-size:14px;margin:0 0 6px}
.jump{display:flex;gap:9px;align-items:flex-start;padding:7px 8px;border-radius:7px;text-decoration:none;color:inherit;border-left:4px solid var(--c);background:var(--bg);margin-bottom:6px}
.jump:hover{filter:brightness(.97)}
.jump small{display:block;color:#57606a;font-size:12.5px}
.where{margin-left:auto;font-size:12px;font-weight:650;color:var(--c);white-space:nowrap;padding-top:1px}
.allok{background:#e3f4e8;color:#135c2c;border:1px solid #b7dfc3;border-radius:10px;padding:10px 12px;font-weight:600;margin-bottom:14px}
.warn{font-size:12.5px;color:#6b4e00;background:#fff7e0;border:1px solid #f0dca0;border-radius:8px;padding:6px 10px;margin-bottom:8px}
.card{background:#fff;border:1px solid #d3d9e0;border-left:6px solid var(--c);border-radius:9px;padding:10px 12px;margin:0 0 10px;cursor:pointer;scroll-margin:12px}
.card.mismatch{background:#fff6f5;border-color:#f1b9b4;border-left-color:var(--c)}
.card.review{background:#fffaf0;border-color:#f0d49a;border-left-color:var(--c)}
.card.on,.card.hv{box-shadow:0 0 0 3px #1f2328}
.top{display:flex;gap:8px;align-items:center}
.n{flex:none;min-width:22px;height:22px;padding:0 6px;border-radius:11px;background:var(--c);color:#fff;font-size:12px;font-weight:700;display:inline-flex;align-items:center;justify-content:center}
.key{font-weight:650;flex:1;min-width:0;overflow-wrap:anywhere}
.cols{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-top:8px}
.col{min-width:0}
.lab{font-size:10.5px;font-weight:700;letter-spacing:.05em;text-transform:uppercase;color:#6e7781;margin-bottom:2px}
.val{overflow-wrap:anywhere}
.none{color:#9aa2ab}
.src{color:#7b848f;font-size:12px;margin-top:3px}
.note{margin-top:8px;font-size:13px;color:#424a53}
mark{background:#ffe08a;color:inherit;border-radius:3px;padding:0 2px}
.card.mismatch mark{background:#ffcbc6;box-shadow:inset 0 -2px #d0271d;font-weight:650}
.card.review mark{background:#ffdf9e;box-shadow:inset 0 -2px #c56a00;font-weight:650}
.foot{color:#6e7781;font-size:12.5px;margin-top:14px}
body.only-problems .card:not(.mismatch):not(.review){display:none}
body.only-problems .box:not(.mismatch):not(.review){opacity:.18}
@keyframes flash{0%,55%{box-shadow:0 0 0 12px var(--f)}100%{box-shadow:0 0 0 0 transparent}}
.flash{animation:flash 1.1s ease-out}
@media (prefers-reduced-motion:reduce){.flash{animation:none}}
@media (max-width:900px){main{display:block;height:auto}.doc,.list{overflow:visible}.doc{border-right:0}}
@media print{header{position:static}main{display:block;height:auto}.doc,.list{overflow:visible}.filters,.back{display:none}}
"""

JS = """
const all = (s) => [...document.querySelectorAll(s)];
const setHead = () => document.documentElement.style.setProperty('--head', document.querySelector('header').offsetHeight + 'px');
setHead(); addEventListener('resize', setHead);
function pick(i, from) {
  all('.on').forEach(e => e.classList.remove('on', 'flash'));
  all('.box[data-i="' + i + '"], .card[data-i="' + i + '"]').forEach(e => {
    e.classList.add('on'); void e.offsetWidth; e.classList.add('flash');
    if (e !== from) e.scrollIntoView({behavior: 'smooth', block: 'center'});
  });
}
all('[data-i]').forEach(e => {
  e.addEventListener('click', ev => { ev.preventDefault(); pick(e.dataset.i, e.classList.contains('jump') ? null : e); });
  const hover = on => all('.box[data-i="' + e.dataset.i + '"], .card[data-i="' + e.dataset.i + '"]').forEach(x => x.classList.toggle('hv', on));
  e.addEventListener('mouseenter', () => hover(true)); e.addEventListener('mouseleave', () => hover(false));
});
all('[data-filter]').forEach(b => b.addEventListener('click', () => {
  document.body.classList.toggle('only-problems', b.dataset.filter === 'problems');
  all('[data-filter]').forEach(x => x.classList.toggle('sel', x === b));
}));
"""


def diff_spans(a: str, b: str, by_chars: bool = False):
    """Các đoạn khác nhau giữa hai chuỗi, bỏ qua khác biệt hoa/thường, dấu câu và khoảng trắng.

    Trả về (đoạn của a, đoạn của b), mỗi đoạn là (đầu, cuối) trong chuỗi gốc.
    by_chars=True so theo ký tự (dùng khi có bên đọc bằng OCR, chữ có thể dính liền); mặc định so theo từ.
    """
    if by_chars:
        (ka, pa), (kb, pb) = squash(a), squash(b)
        ua = [(i, i + 1) for i in pa]
        ub = [(i, i + 1) for i in pb]
    else:
        split = re.compile(r"[^\W\d_]+|\d+")
        ta, tb = list(split.finditer(a)), list(split.finditer(b))
        ka, kb = [squash(m.group())[0] for m in ta], [squash(m.group())[0] for m in tb]
        ua, ub = [m.span() for m in ta], [m.span() for m in tb]

    def merge(units, text):
        spans = []
        for start, end in sorted(units):
            if spans and not any(c.isalnum() for c in text[spans[-1][1]:start]):
                spans[-1] = (spans[-1][0], end)       # nối các đơn vị liền nhau, chỉ cách bởi dấu câu/khoảng trắng
            else:
                spans.append((start, end))
        return spans

    da, db = [], []
    for tag, i1, i2, j1, j2 in SequenceMatcher(None, ka, kb, autojunk=False).get_opcodes():
        if tag != "equal":
            da.extend(ua[i1:i2])
            db.extend(ub[j1:j2])
    return merge(da, a), merge(db, b)


def mark_diff(a: str, b: str, by_chars: bool = False) -> tuple[str, str]:
    """Hai chuỗi dạng HTML, các đoạn khác nhau được bọc trong <mark>."""
    def render(text, spans):
        out, pos = [], 0
        for start, end in spans:
            out.append(html.escape(text[pos:start]) + "<mark>" + html.escape(text[start:end]) + "</mark>")
            pos = end
        return "".join(out) + html.escape(text[pos:])

    spans_a, spans_b = diff_spans(a, b, by_chars)
    return render(a, spans_a), render(b, spans_b)


def describe_parts(a: str, b: str, by_chars: bool = False) -> str:
    """Nói bằng chữ hai giá trị khác nhau ở đâu, ví dụ: file đối chiếu có thêm "322000"."""
    spans_a, spans_b = diff_spans(a, b, by_chars)

    def quote(text, spans):
        parts = [collapse(text[s0:e0]) for s0, e0 in spans[:3]]
        return ", ".join(f"\u201c{x if len(x) <= 40 else x[:39] + '…'}\u201d" for x in parts) + (" …" if len(spans) > 3 else "")

    if spans_a and spans_b:
        return f"File cần kiểm tra ghi {quote(a, spans_a)}, file đối chiếu ghi {quote(b, spans_b)}"
    if spans_b:
        return f"File đối chiếu có thêm {quote(b, spans_b)}"
    if spans_a:
        return f"File cần kiểm tra có thêm {quote(a, spans_a)}"
    return ""


def render_html(file_1: str, file_2: str, results: list[Result], warnings: list[str], pages_1=(), back_link: str = "") -> str:
    """Báo cáo HTML tự chứa: bên trái là ảnh các trang file gốc có đánh dấu vị trí từng mục, bên phải là kết quả."""
    import base64
    esc = html.escape
    counts = Counter(r.status for r in results)
    problems = [(i, r) for i, r in enumerate(results, 1) if r.status in PROBLEM]

    # Ảnh từng trang file gốc, mỗi mục một khung đánh số; mục có vấn đề có thêm mũi tên ở lề trái
    sheets = []
    for page in pages_1:
        if not page.image:
            continue
        marks = []
        for i, r in enumerate(results, 1):
            if r.page_1 != page.number or not r.bbox_1:
                continue
            x0, y0, x1, y1 = r.bbox_1
            x0, y0, x1, y1 = max(0, x0 - .004), max(0, y0 - .003), min(1, x1 + .004), min(1, y1 + .003)
            style = f"left:{x0 * 100:.2f}%;top:{y0 * 100:.2f}%;width:{(x1 - x0) * 100:.2f}%;height:{(y1 - y0) * 100:.2f}%"
            title = esc(f"{i}. {r.key} — {r.status_text}")
            marks.append(f'<a class="box {r.status}" data-i="{i}" href="#r{i}" style="{style}" title="{title}"><span class="num">{i}</span></a>')
            if r.status in PROBLEM:
                marks.append(f'<span class="pin {r.status}" style="top:{(y0 + y1) * 50:.2f}%"></span>')
        b64 = base64.b64encode(page.image).decode("ascii")
        sheets.append(f'<div class="pagelabel">File gốc · trang {page.number}</div>'
                      f'<div class="sheet"><img alt="Trang {page.number}" src="data:image/jpeg;base64,{b64}">{"".join(marks)}</div>')
    legend = "".join(f'<span class="{s}"><i></i>{esc(STATUS[s])}</span>' for s in ("mismatch", "review", "exact", "format", "not_found"))
    doc = f'<section class="doc"><div class="legend">{legend}</div>{"".join(sheets)}</section>' if sheets else ""

    # Danh sách "cần chú ý": chỉ các mục lệch hoặc cần xem lại, kèm trang để tìm nhanh
    if problems:
        items = []
        for i, r in problems:
            reason = collapse(r.note)
            reason = reason if len(reason) <= 120 else reason[:119] + "…"
            items.append(f'<a class="jump {r.status}" data-i="{i}" href="#r{i}"><span class="n">{i}</span>'
                         f'<span><b>{esc(r.key)}</b> — {esc(r.status_text)}<small>{esc(reason)}</small></span>'
                         f'<span class="where">Trang {r.page_1}</span></a>')
        attention = f'<div class="attention"><h2>Cần chú ý: {len(problems)} mục</h2>{"".join(items)}</div>'
    else:
        attention = '<div class="allok">Không có mục nào lệch hoặc cần xem lại.</div>'

    cards = []
    for i, r in enumerate(results, 1):
        v1 = esc(r.value_1) if r.value_1 else '<span class="none">(trống)</span>'
        v2 = esc(r.value_2) if r.value_2 else '<span class="none">—</span>'
        if r.value_2 and r.status in ("mismatch", "review", "reordered") and r.value_1.count(";") < 2:
            v1, v2 = mark_diff(r.value_1, r.value_2, by_chars="ocr" in (r.source_1, r.source_2))
        src1 = f"Trang {r.page_1}" + (" · đọc bằng OCR" if r.source_1 == "ocr" else "")
        src2 = f"Trang {r.page_2}" + (" · đọc bằng OCR" if r.source_2 == "ocr" else "") if r.page_2 else ""
        note = f'<div class="note">{esc(r.note)}</div>' if r.note else ""
        cards.append(
            f'<div class="card {r.status}" id="r{i}" data-i="{i}"><div class="top"><span class="n">{i}</span>'
            f'<span class="key">{esc(r.key)}</span><span class="chip {r.status}">{esc(r.status_text)}</span></div>'
            f'<div class="cols"><div class="col"><div class="lab">File gốc</div><div class="val">{v1}</div><div class="src">{src1}</div></div>'
            f'<div class="col"><div class="lab">File đối chiếu</div><div class="val">{v2}</div><div class="src">{src2}</div></div></div>{note}</div>')

    chips = "".join(f'<span class="chip {s}">{esc(STATUS[s])}: {counts[s]}</span>' for s in STATUS if counts[s])
    warn = "".join(f'<div class="warn">{esc(w)}</div>' for w in warnings)
    back = f'<a class="back" href="{esc(back_link)}">← So sánh cặp khác</a>' if back_link else ""
    return f"""<!DOCTYPE html>
<html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Báo cáo so sánh</title><style>{CSS}</style></head><body>
<header><h1>Báo cáo so sánh</h1>
<div class="files"><div><span class="tag">File gốc</span><b>{esc(file_1)}</b></div><div><span class="tag t2">Đối chiếu</span><b>{esc(file_2)}</b></div></div>
<div class="chips">{chips}</div>
<div class="filters"><button data-filter="all" class="sel">Tất cả ({len(results)})</button><button data-filter="problems">Chỉ mục có vấn đề ({len(problems)})</button></div>{back}
</header>
<main class="{'' if doc else 'single'}">{doc}
<section class="list">{attention}{warn}{''.join(cards)}
<div class="foot">Công cụ đối chiếu chữ, không hiểu nghĩa từng mục và không so sánh hình ảnh. Bấm vào một mục để xem vị trí của nó trên file gốc.</div>
</section></main><script>{JS}</script></body></html>"""


def display_name(spec: str) -> str:
    path, pages = parse_spec(spec)
    if not pages:
        return path.name
    return f"{path.name} (trang {spec.rsplit(':', 1)[1].strip()})"


def print_table(results: list[Result]):
    def cut(s, n):
        s = collapse(s)
        return s if len(s) <= n else s[: n - 1] + "…"

    for r in results:
        print(f"{r.status_text:<24} {cut(r.key, 44):<44} {cut(r.value_1, 40)}")
        if r.status not in ("exact", "empty") and (r.value_2 or r.note):
            extra = " | ".join(x for x in (cut(r.value_2, 70), cut(r.note, 90)) if x)
            print(f"{'':<24} -> {extra}")


def run(spec_1: str, spec_2: str, only: str = "", use_ocr: bool = True, back_link: str = "") -> dict:
    """So sánh file gốc (spec_1) với file đối chiếu (spec_2).

    Trả về {"results": [Result], "warnings": [str], "payload": dict để ghi JSON, "html": báo cáo HTML}.
    """
    _, pages_1 = read_document(spec_1, use_ocr, keep_images=True)
    _, pages_2 = read_document(spec_2, use_ocr)
    fields = extract_fields(pages_1)
    if only:
        wanted = [w.strip().casefold() for w in only.split(",") if w.strip()]
        fields = [f for f in fields if any(w in f.key.casefold() for w in wanted)]

    warnings = []
    if not fields:
        warnings.append("Không tách được mục nào từ file gốc (cần bảng nhãn | giá trị hoặc các dòng 'Nhãn: giá trị').")
    hay = Haystack(pages_2)
    if not hay.sq:
        warnings.append("File đối chiếu không có nội dung đọc được.")
    ocr_1 = [p.number for p in pages_1 if p.source == "ocr"]
    if ocr_1:
        warnings.append("File gốc có trang đọc bằng OCR: " + ", ".join(map(str, ocr_1)) + ". Chữ lấy từ các trang này có thể có lỗi nhận dạng.")
    ocr_2 = [p.number for p in pages_2 if p.source == "ocr"]
    if ocr_2:
        warnings.append("File đối chiếu có trang đọc bằng OCR: " + ", ".join(map(str, ocr_2)) + ". Kết quả ở các trang này cần người xem lại.")

    results = [compare_field(f, hay) for f in fields]
    counts = Counter(r.status for r in results)
    name_1, name_2 = display_name(spec_1), display_name(spec_2)
    payload = {
        "file_1": name_1, "file_2": name_2,
        "generated_at": datetime.now().isoformat(timespec="seconds"),
        "warnings": warnings,
        "summary": {s: counts[s] for s in STATUS},
        "results": [asdict(r) for r in results],
    }
    return {"results": results, "warnings": warnings, "payload": payload,
            "html": render_html(name_1, name_2, results, warnings, pages_1, back_link)}


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="Kiểm tra các mục của file gốc so với nội dung file đối chiếu.")
    ap.add_argument("file_1", help="file gốc: file chứa các mục cần kiểm tra (PDF/DOCX/ảnh), có thể kèm ':trang', ví dụ don.pdf:1-4")
    ap.add_argument("file_2", help="file đối chiếu (PDF/DOCX/ảnh), có thể kèm ':trang'")
    ap.add_argument("--only", default="", help="chỉ kiểm tra các mục có tên chứa một trong các cụm này, ngăn bằng dấu phẩy")
    ap.add_argument("--out", default="report", help="tên file báo cáo, không kèm đuôi (mặc định: report)")
    ap.add_argument("--no-ocr", action="store_true", help="không OCR trang scan")
    args = ap.parse_args(argv)

    try:
        done = run(args.file_1, args.file_2, args.only, not args.no_ocr)
    except InputError as e:
        print(e, file=sys.stderr)
        return 2
    results, counts = done["results"], Counter(r.status for r in done["results"])

    out = Path(args.out)
    out.with_suffix(".json").write_text(json.dumps(done["payload"], ensure_ascii=False, indent=2), encoding="utf-8")
    out.with_suffix(".html").write_text(done["html"], encoding="utf-8")

    print_table(results)
    for w in done["warnings"]:
        print("!", w)
    print("\n" + " | ".join(f"{STATUS[s]}: {counts[s]}" for s in STATUS if counts[s]))
    print(f"Báo cáo: {out.with_suffix('.html')} , {out.with_suffix('.json')}")
    return 1 if counts["mismatch"] else 0


if __name__ == "__main__":
    sys.exit(main())
