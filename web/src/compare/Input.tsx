import { useMutation } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { post, send } from '../api';
import type { FileMeta } from '../types';
import { Button, Icon, Notice, PageBody, Steps } from '../ui';
import { ToolHeader } from '../ToolHeader';

const ACCEPT = '.pdf,.docx,.png,.jpg,.jpeg,.tif,.tiff,.bmp,.webp';
const PAGES = /^\s*\d+(\s*-\s*\d+)?(\s*,\s*\d+(\s*-\s*\d+)?)*\s*$/;
interface Slot { file: FileMeta | null; busy: string | null; error: string; pages: string }
const EMPTY: Slot = { file: null, busy: null, error: '', pages: '' };
const SIDES = [
  { name: 'File cần kiểm tra', hint: 'Tài liệu cần soát, ví dụ giấy chứng nhận đăng ký nhãn hiệu.', example: 'Để trống để so mọi trang.' },
  { name: 'File đối chiếu', hint: 'Nguồn đúng để so, ví dụ đơn đã nộp.', example: 'Ví dụ: 2-4 nếu chỉ cần so vài trang của đơn.' },
];
const size = (n: number) => (n > 1_000_000 ? `${(n / 1_048_576).toFixed(1).replace('.', ',')} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const about = (f: FileMeta) => [f.pages ? `${f.pages} trang` : 'File Word', size(f.size)].join(' · ');
export const scanNote = (f: Pick<FileMeta, 'pages' | 'scanPages'>) => (!f.scanPages.length ? (f.pages ? 'Có sẵn chữ, đọc ngay' : '')
  : f.scanPages.length === f.pages ? 'Bản scan, sẽ đọc chữ bằng máy' : `Trang ${f.scanPages.join(', ')} là bản scan, sẽ đọc chữ bằng máy`);

export default function CompareInput() {
  const navigate = useNavigate();
  const [slots, setSlots] = useState<[Slot, Slot]>([EMPTY, EMPTY]);
  const [over, setOver] = useState<number | null>(null);
  const turn = useRef([0, 0]);
  const inputs = [useRef<HTMLInputElement>(null), useRef<HTMLInputElement>(null)];
  const patch = (i: number, p: Partial<Slot>) => setSlots((s) => s.map((x, k) => (k === i ? { ...x, ...p } : x)) as [Slot, Slot]);
  const drop = (f: FileMeta | null) => { if (f) send('DELETE', `/files/${f.id}`).catch(() => {}); };

  const pick = async (i: number, file?: File) => {
    if (!file) return;
    const mine = ++turn.current[i];
    drop(slots[i].file);
    patch(i, { file: null, busy: file.name, error: '' });
    const body = new FormData();
    body.set('file', file);
    try {
      const meta = await send<FileMeta>('POST', '/files', body);
      if (turn.current[i] === mine) patch(i, { file: meta, busy: null }); else drop(meta);
    } catch (e) {
      if (turn.current[i] === mine) patch(i, { busy: null, error: (e as Error).message });
    }
  };
  const clear = (i: number) => { turn.current[i]++; drop(slots[i].file); patch(i, EMPTY); };

  const start = useMutation({
    mutationFn: () => post<{ id: string }>('/compare', { file1: slots[0].file!.id, file2: slots[1].file!.id, pages1: slots[0].pages, pages2: slots[1].pages }),
    onSuccess: ({ id }) => navigate(`/so-sanh/${id}`),
  });

  const badPages = slots.map((s) => !!s.pages.trim() && !PAGES.test(s.pages));
  const missing = !slots[0].file && !slots[1].file ? 'Chọn hai file để bắt đầu' : !slots[0].file ? 'Chọn file cần kiểm tra để bắt đầu' : !slots[1].file ? 'Chọn file đối chiếu để bắt đầu' : badPages.some(Boolean) ? 'Sửa khoảng trang trước khi so sánh' : '';
  const loading = slots.some((s) => s.busy);

  return (
    <PageBody>
      <ToolHeader tool="compare" />
      <div className="flex"><Steps at={1} /></div>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(320px,100%),1fr))] gap-4">
        {slots.map((s, i) => (
          <section key={i} aria-labelledby={`side-${i}`} className="card flex flex-col gap-4 p-5">
            <div className="flex gap-3">
              <span aria-hidden="true" className="flex size-7 flex-none items-center justify-center rounded-lg bg-sky-100 text-sm font-bold text-accent-dark">{i + 1}</span>
              <div><h2 id={`side-${i}`} className="text-base font-semibold">{SIDES[i].name}</h2><p className="text-[13px] text-ink-500">{SIDES[i].hint}</p></div>
            </div>
            <input ref={inputs[i]} type="file" accept={ACCEPT} hidden aria-label={`Chọn ${SIDES[i].name.toLowerCase()}`} onChange={(e) => { pick(i, e.target.files?.[0]); e.target.value = ''; }} />
            <div onDragOver={(e) => { e.preventDefault(); setOver(i); }} onDragLeave={() => setOver(null)} onDrop={(e) => { e.preventDefault(); setOver(null); pick(i, e.dataTransfer.files[0]); }}
              className={`flex min-h-44 flex-col items-center justify-center gap-2.5 rounded-lg border-[1.5px] p-4 text-center ${over === i ? 'border-accent bg-sky-50' : s.file || s.busy ? 'border-line-strong bg-panel' : 'border-dashed border-line-strong bg-panel'}`}>
              {s.busy ? (
                <><Icon name="spinner" size={24} className="animate-spin text-accent" /><span role="status" className="text-[13px] wrap-anywhere text-ink-700">Đang mở {s.busy}…</span></>
              ) : s.file ? (
                <>
                  <span className="flex size-11 items-center justify-center rounded-[10px] bg-sky-100 text-accent-dark"><Icon name="file" size={24} /></span>
                  <div><div className="font-semibold wrap-anywhere">{s.file.name}</div><div className="hint">{about(s.file)}</div></div>
                  {scanNote(s.file) && <span className="inline-flex items-center gap-1.5 text-xs font-medium text-accent-dark"><Icon name={s.file.scanPages.length ? 'scan' : 'check'} size={14} />{scanNote(s.file)}</span>}
                  <div className="flex gap-2"><Button small onClick={() => inputs[i].current?.click()}>Đổi file</Button><Button small variant="text" onClick={() => clear(i)}>Bỏ</Button></div>
                </>
              ) : (
                <>
                  <Icon name="upload" size={24} className="text-accent-dark" />
                  <div className="font-semibold">Kéo file vào đây</div>
                  <Button small onClick={() => inputs[i].current?.click()}>Chọn file</Button>
                  <span className="hint">PDF, Word (.docx) hoặc ảnh</span>
                </>
              )}
            </div>
            {s.error && <Notice kind="error">{s.error}</Notice>}
            <label className="flex flex-col gap-1.5">
              <span className="label">Khoảng trang (không bắt buộc)</span>
              <input className="field" value={s.pages} disabled={!!s.file && !s.file.pages} onChange={(e) => patch(i, { pages: e.target.value })} aria-invalid={badPages[i]} aria-describedby={`pages-${i}`} />
              <span id={`pages-${i}`} className={badPages[i] ? 'text-xs font-medium text-bad' : 'hint'}>{badPages[i] ? 'Viết dạng 1-4 hoặc 1,3,5.' : s.file && !s.file.pages ? 'File Word không chia trang nên luôn so toàn bộ.' : SIDES[i].example}</span>
            </label>
          </section>
        ))}
      </div>
      {start.error && <Notice kind="error" title="Chưa bắt đầu được.">{start.error.message}</Notice>}
      <div className="card flex flex-wrap items-center gap-x-4 gap-y-3 px-5 py-3.5">
        <Button icon="swap" variant="text" disabled={loading || (!slots[0].file && !slots[1].file)} onClick={() => setSlots(([a, b]) => [b, a])}>Đổi vai hai file</Button>
        <span className="flex-[1_1_240px] text-[13px] text-ink-500">Trang scan cần đọc chữ, mỗi trang mất vài giây tới vài chục giây tuỳ máy.</span>
        {missing && <span id="why" className="text-[13px] text-ink-700">{missing}</span>}
        <Button variant="primary" icon="compare" disabled={!!missing || loading || start.isPending} aria-describedby={missing ? 'why' : undefined} onClick={() => start.mutate()}>So sánh</Button>
      </div>
    </PageBody>
  );
}
