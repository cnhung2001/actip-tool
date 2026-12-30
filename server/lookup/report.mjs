// Xuất Word theo hai mẫu của người dùng: "Báo cáo tra cứu" và "Bảng lệnh tra cứu".
import {
  AlignmentType,
  Document,
  ImageRun,
  Packer,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  VerticalAlign,
  WidthType,
} from 'docx';
import { GRADES } from './clearance.mjs';

const FONT = 'Calibri';
const LETTER = { size: { width: 12240, height: 15840 }, margin: { top: 1440, right: 1440, bottom: 1440, left: 1440 } };

/** Kích thước điểm ảnh của PNG/JPEG, đọc từ phần đầu tệp. */
export function imageInfo(buf) {
  if (buf.length > 24 && buf.readUInt32BE(0) === 0x89504e47) {
    return { type: 'png', width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  }
  if (buf.length > 4 && buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2;
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) { i++; continue; }
      const marker = buf[i + 1];
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return { type: 'jpg', width: buf.readUInt16BE(i + 7), height: buf.readUInt16BE(i + 5) };
      }
      if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) { i += 2; continue; }
      i += 2 + buf.readUInt16BE(i + 2);
    }
  }
  return null;
}

/** data:image/png;base64,… → Buffer (chỉ nhận PNG/JPEG, tối đa 4 MB) */
export function decodeImage(dataUrl) {
  const m = /^data:image\/(png|jpe?g);base64,([A-Za-z0-9+/=\s]+)$/.exec(String(dataUrl || ''));
  if (!m) return null;
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length > 4 * 1024 * 1024) return null;
  const info = imageInfo(buf);
  return info && info.width > 0 && info.height > 0 ? { buf, ...info } : null;
}

function markRuns(mark, image, { height, bigText }) {
  if (image) {
    const scale = Math.min(height / image.height, 260 / image.width);
    return [
      new ImageRun({
        type: image.type,
        data: image.buf,
        transformation: { width: Math.max(1, Math.round(image.width * scale)), height: Math.max(1, Math.round(image.height * scale)) },
      }),
    ];
  }
  return [new TextRun({ text: mark, bold: true, size: bigText ? 40 : 22 })];
}

const para = (text, opts = {}) =>
  new Paragraph({
    alignment: opts.align,
    spacing: opts.spacing,
    children: [new TextRun({ text: String(text ?? ''), bold: opts.bold, color: opts.color, size: opts.size })],
  });

function cell(text, width, opts = {}) {
  const lines = String(text ?? '').split('\n');
  return new TableCell({
    width: { size: width, type: WidthType.DXA },
    columnSpan: opts.span,
    rowSpan: opts.rowSpan,
    verticalAlign: opts.vAlign,
    shading: opts.fill ? { type: ShadingType.CLEAR, fill: opts.fill, color: 'auto' } : undefined,
    children: lines.map(
      (line) =>
        new Paragraph({
          alignment: opts.align,
          spacing: opts.spacing,
          children: [new TextRun({ text: line, bold: opts.bold })],
        }),
    ),
  });
}

function formatDate(isoDay) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(isoDay || ''));
  return m ? `${m[3]}/${m[2]}/${m[1]}` : String(isoDay || '');
}

const classLabel = (n) => String(n).padStart(2, '0');
/** Các nhóm chính của lần tra cứu (một hoặc nhiều nhóm). */
const mainsOf = (data) => (Array.isArray(data.mainClasses) && data.mainClasses.length ? data.mainClasses : [data.mainClass]).filter(Boolean);

/**
 * Báo cáo tra cứu.
 * @param {{mark:string, mainClass:number, applicant:string, searchDate:string, image?:object,
 *          distinctiveness:string, conclusionPercent:number|string,
 *          citations:{name:string, number:string, classes:string, grade:string, note:string}[]}} data
 */
export async function buildReportDocx(data) {
  const tight = { after: 0, line: 240 };
  const p = (text, opts = {}) => para(text, { ...opts, spacing: tight });
  const widths = [654, 2192, 1573, 1770, 1185, 1986]; // tỉ lệ cột theo mẫu, vừa khổ chữ 9360

  const header = new TableRow({
    tableHeader: true,
    children: ['TT', 'Nhãn', 'Số đơn/bằng', 'Nhóm', 'Đánh giá', 'Ghi chú'].map((h, i) => cell(h, widths[i], { bold: true, align: AlignmentType.CENTER, spacing: tight })),
  });
  const rows = (data.citations || []).map(
    (c, i) =>
      new TableRow({
        children: [
          cell(String(i + 1), widths[0], { align: AlignmentType.CENTER, spacing: tight }),
          cell(c.name, widths[1], { spacing: tight }),
          cell(c.number, widths[2], { spacing: tight }),
          cell(c.classes, widths[3], { spacing: tight }),
          cell(c.grade, widths[4], { spacing: tight }),
          cell(c.note, widths[5], { spacing: tight }),
        ],
      }),
  );
  if (!rows.length) {
    rows.push(new TableRow({ children: [cell('', widths[0], { spacing: tight }), cell('Không tìm thấy đối chứng', widths[1], { spacing: tight }), ...widths.slice(2).map((w) => cell('', w, { spacing: tight }))] }));
  }

  const children = [
    p(`Ngày tra cứu: ${formatDate(data.searchDate)}`),
    new Paragraph({ spacing: tight, children: [new TextRun('Nhãn tra cứu: '), ...markRuns(data.mark, data.image, { height: 26, bigText: true })] }),
    p(`Nhóm/ Sản phẩm: ${mainsOf(data).map(classLabel).join(', ')}`),
    p(`Chủ đơn: ${data.applicant || ''}`),
    p(''),
    p('Thang đánh giá khả năng đăng ký:'),
    ...GRADES.map((g) => p(`${g.grade}: ${g.label} ${g.range}`)),
    p(''),
    p('1. distinctiveness', { bold: true }),
    p(''),
    p(data.distinctiveness || ''),
    p(''),
    p('2. similarity', { bold: true }),
    p(''),
    p('Đối chứng tìm thấy (nếu có)'),
    p(''),
    new Table({ width: { size: 9360, type: WidthType.DXA }, columnWidths: widths, rows: [header, ...rows] }),
    p(''),
    p(`3. Kết luận: Nhãn hiệu có ${String(data.conclusionPercent ?? '').replace(/%$/, '')}% khả năng đăng ký`, { bold: true }),
  ];

  const doc = new Document({
    creator: 'vnt-mcp-ui',
    title: `Báo cáo tra cứu ${data.mark}`,
    styles: { default: { document: { run: { font: FONT, size: 22 } } } },
    sections: [{ properties: { page: LETTER }, children }],
  });
  return Packer.toBuffer(doc);
}

/**
 * Bảng lệnh tra cứu.
 * @param {{mark:string, mainClass:number, goods:string, image?:object, relatedClasses:number[],
 *          rows:{code:string, type:string, terms:string, scope:string}[]}} data
 */
export async function buildCommandsDocx(data) {
  const results = data.results || null;
  const cellSpacing = { before: 60, after: 60 };
  const mains = mainsOf(data);
  const relatedOnly = (data.relatedClasses || []).filter((c) => !mains.includes(c));
  // Cột "Nhóm tra cứu" theo bảng mẫu: nhóm chính, xuống dòng, "Mở rộng: ..."
  const scopeText = `${mains.map(classLabel).join(', ')}${relatedOnly.length ? `\nMở rộng: ${relatedOnly.map(classLabel).join(', ')}` : ''}`;
  const center = { spacing: cellSpacing, vAlign: VerticalAlign.CENTER };

  // Không có kết quả: 4 cột như bảng lệnh mẫu. Có kết quả: thêm "Số kết quả" và "Đối chứng" theo từng nhóm (mẫu JADU).
  const widths = results ? [760, 1560, 3300, 1560, 1060, 2675] : [1129, 2814, 4704, 2268];
  const titles = ['Ký hiệu', 'Loại lệnh tra cứu', 'Câu lệnh', 'Nhóm tra cứu *', ...(results ? ['Số kết quả', 'Đối chứng\n[Nhãn – Số đơn/bằng – Nhóm]'] : [])];
  const header = new TableRow({ tableHeader: true, children: titles.map((h, i) => cell(h, widths[i], { bold: true, spacing: cellSpacing })) });
  const band = new TableRow({
    children: [
      cell('TRA CHỮ', widths[0] + widths[1] + widths[2], { span: 3, bold: true, fill: 'D9D9D9', spacing: cellSpacing }),
      ...widths.slice(3).map((w) => cell('', w, { fill: 'D9D9D9', spacing: cellSpacing })),
    ],
  });

  let anyPartial = false;
  const rows = (data.rows || []).flatMap((r) => {
    // Dòng trống để trống: ứng dụng không tự khẳng định "No meaning" thay người tra cứu.
    const terms = String(r.terms || '').trim();
    const scope = r.scope === 'all' ? '45 nhóm' : scopeText;
    if (!results) {
      return [new TableRow({ children: [cell(r.code, widths[0], center), cell(r.type, widths[1], center), cell(terms, widths[2], center), cell(scope, widths[3], center)] })];
    }
    const groups = results.byCode.get(r.code) || [{ label: scope, count: null, exact: true, cited: [] }];
    return groups.map((g, i) => {
      if (g.count !== null && !g.exact) anyPartial = true;
      const count = g.count === null ? '' : `${g.exact ? '' : '≥ '}${g.count}`;
      const cited = g.count === null ? '' : g.cited.length ? g.cited.map((c) => `[${c.no}] ${c.name} - cl ${c.classes} – ${c.number}`).join('\n') : 'Không đối chứng';
      const lead = i === 0
        ? [cell(r.code, widths[0], { ...center, rowSpan: groups.length }), cell(r.type, widths[1], { ...center, rowSpan: groups.length }), cell(terms, widths[2], { ...center, rowSpan: groups.length })]
        : [];
      return new TableRow({ children: [...lead, cell(g.label, widths[3], center), cell(count, widths[4], center), cell(cited, widths[5], center)] });
    });
  });

  const resultNotes = [];
  if (results) {
    const fetched = results.fetched === null ? 'các' : results.fetched;
    resultNotes.push(
      `Số kết quả đếm trên ${fetched} nhãn ứng dụng đã lấy về${results.total === null ? '' : ` (server báo ${results.total} nhãn khớp cả bảng lệnh)`}, ngày tra cứu ${formatDate(results.searchDate)}.`,
    );
    if (anyPartial) resultNotes.push('Dấu ≥: phần này chưa lấy hết từ server, con số thật có thể lớn hơn.');
  }

  const children = [
    para('Bảng lệnh tra cứu', { bold: true, size: 28, align: AlignmentType.CENTER }),
    new Paragraph({ children: [new TextRun('Nhãn hiệu: '), ...markRuns(data.mark, data.image, { height: 40, bigText: false })] }),
    para(`Nhóm: ${mains.map(classLabel).join(', ')}`),
    para(`Sp/dv: ${data.goods || ''}`, { align: AlignmentType.JUSTIFIED }),
    new Table({
      width: { size: widths.reduce((a, b) => a + b, 0), type: WidthType.DXA },
      indent: { size: -714, type: WidthType.DXA },
      columnWidths: widths,
      rows: [header, band, ...rows],
    }),
    para(''),
    para('* LƯU Ý', { bold: true, color: 'EE0000' }),
    para('L1: nhóm tra cứu + 45 nhóm'),
    para('L2~9: Nhóm tra cứu + liên quan'),
    para('Khi lưu dữ liệu theo lệnh tra cứu thì chỉ cần lưu tên ký hiệu để tiện theo dõi'),
    ...resultNotes.map((t) => para(t)),
  ];

  const doc = new Document({
    creator: 'vnt-mcp-ui',
    title: `Bảng lệnh tra cứu ${data.mark}`,
    styles: { default: { document: { run: { font: FONT, size: 22 }, paragraph: { spacing: { after: 160, line: 278 } } } } },
    sections: [{ properties: { page: LETTER }, children }],
  });
  return Packer.toBuffer(doc);
}
