import { useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { get, post, useStatus } from '../api';
import type { CommandRow, LookupForm, LookupRun } from '../types';
import { Button, Icon, Notice, PageBody, Steps, UsageMeter } from '../ui';
import { ToolHeader } from '../ToolHeader';

const DRAFT = 'lookup-draft';
const two = (n: number) => String(n).padStart(2, '0');
const today = () => { const d = new Date(); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`; };
const blank = (): LookupForm => ({ mark: '', classes: [], goods: '', related: '', readings: '', meanings: '', applicant: '', searchDate: today(), words: {}, wordMode: 'together', rows: [], notes: [], madeFrom: '' });
const readDraft = (): LookupForm => {
  try { return { ...blank(), ...JSON.parse(sessionStorage.getItem(DRAFT) || '{}') }; } catch { return blank(); }
};
interface Words { multi: boolean; words: { word: string; generic: boolean }[]; splits: string[]; main: { words: string[] } }

/** Những ô quyết định bảng lệnh. Đổi một trong số này thì bảng cũ không còn khớp. */
const basis = (f: LookupForm) => JSON.stringify([f.mark.trim(), f.classes, f.readings.trim(), f.meanings.trim(), f.words, f.wordMode]);

export default function LookupInput() {
  const [params, setParams] = useSearchParams();
  const from = params.get('tu');
  const old = useQuery({ queryKey: ['run', from], queryFn: () => get<LookupRun>(`/runs/${from}`), enabled: !!from, gcTime: 0 });
  const [version, setVersion] = useState(0);
  useEffect(() => {
    if (!old.data) return;
    if (old.data.input?.form) {
      sessionStorage.setItem(DRAFT, JSON.stringify({ ...old.data.input.form, searchDate: today() }));
      setVersion((v) => v + 1);
    }
    setParams({}, { replace: true });
  }, [old.data, setParams]);
  const reset = () => { sessionStorage.removeItem(DRAFT); setVersion((v) => v + 1); };
  return <Form key={version} onReset={reset} notice={old.error ? 'Không mở được lần chạy cũ để lấy lại đầu vào.' : ''} />;
}

function Form({ onReset, notice }: { onReset: () => void; notice: string }) {
  const navigate = useNavigate();
  const { data: status } = useStatus();
  const [form, setForm] = useState(readDraft);
  const patch = (p: Partial<LookupForm>) => setForm((f) => ({ ...f, ...p }));
  useEffect(() => sessionStorage.setItem(DRAFT, JSON.stringify(form)), [form]);

  // Tách nhãn thành từng từ (chạy trên máy, không trừ lượt).
  const mark = useDelayed(form.mark.trim(), 300);
  const words = useQuery({ queryKey: ['words', mark], queryFn: () => post<Words>('/lookup/words', { mark }), enabled: !!mark, staleTime: Infinity });
  const parts = mark === form.mark.trim() ? words.data : undefined;
  useEffect(() => {
    if (!parts) return;
    setForm((f) => {
      const names = parts.words.map((w) => w.word);
      if (names.length === Object.keys(f.words).length && names.every((w) => w in f.words)) return f;
      return { ...f, words: Object.fromEntries(names.map((w) => [w, parts.main.words.includes(w)])) };
    });
  }, [parts]);
  const picked = Object.keys(form.words).filter((w) => form.words[w]);

  const build = useMutation({
    mutationFn: () => post<{ rows: CommandRow[]; notes: string[]; relatedClasses: number[] }>('/lookup/commands', {
      mark: form.mark, mainClass: form.classes.join(', '), readings: form.readings, meanings: form.meanings,
      ...(parts?.multi && picked.length ? { main: { words: picked, mode: form.wordMode } } : {}),
    }),
    onSuccess: (d) => patch({
      rows: d.rows.map((r) => ({ code: r.code, type: r.type, terms: r.terms, scope: r.scope, on: !!r.terms })), notes: d.notes, madeFrom: basis(form),
      ...(form.related.trim() ? {} : { related: d.relatedClasses.join(', ') }),
    }),
  });

  const rows = form.rows.filter((r) => r.on && r.terms.trim()).map(({ on: _on, ...r }) => r);
  const input = { mark: form.mark.trim(), mainClass: form.classes.join(', '), relatedClasses: form.related, goods: form.goods, applicant: form.applicant, searchDate: form.searchDate };
  const probe = useDelayed(JSON.stringify({ input, rows }), 400);
  const preview = useQuery({
    queryKey: ['preview', probe], enabled: rows.length > 0,
    queryFn: () => post<{ steps: { id: string; cached: boolean }[]; warnings: string[] }>('/lookup/preview', JSON.parse(probe)),
  });
  const cached = !!preview.data?.steps.find((s) => s.id === 'U')?.cached;
  const usage = status?.usage;
  const left = usage ? Math.min(usage.leftToday, usage.leftMonth) : 1;
  const stale = form.rows.length > 0 && form.madeFrom !== basis(form);
  const why = !form.mark.trim() || !form.classes.length ? 'Nhập nhãn hiệu và nhóm Nice trước.'
    : !form.rows.length ? 'Lập bảng lệnh trước khi chạy.'
      : stale ? 'Đầu vào đã đổi. Lập lại bảng lệnh trước khi chạy.'
        : !rows.length ? 'Chọn ít nhất một dòng lệnh.'
          : cached ? '' : status && !status.hasKey ? 'Chưa có VNT_API_KEY trong file .env nên chưa chạy được.'
            : left <= 0 ? (usage!.leftToday <= 0 ? 'Đã dùng hết lượt hôm nay. Lượt được tính lại vào ngày mai.' : 'Đã dùng hết lượt tháng này. Lượt được tính lại vào đầu tháng sau.') : '';
  const start = useMutation({
    mutationFn: () => post<{ id: string }>('/lookup', { input, rows, form }),
    onSuccess: ({ id }) => navigate(`/tra-cuu/${id}`),
  });
  const splits = (parts?.splits ?? []).filter((s) => !form.readings.split(/[\n,;]+/).map((x) => x.trim().toLowerCase()).includes(s));
  const setRow = (i: number, p: Partial<LookupForm['rows'][number]>) => patch({ rows: form.rows.map((r, k) => (k === i ? { ...r, ...p } : r)) });
  const usable = form.rows.filter((r) => r.terms.trim());

  return (
    <PageBody>
      <ToolHeader tool="lookup" />
      <div className="flex flex-wrap items-center gap-4"><Steps at={1} /><UsageMeter usage={usage} /></div>
      {notice && <Notice kind="error">{notice}</Notice>}
      <div className="flex flex-wrap items-start gap-5">
        <form className="card flex min-w-0 flex-[1_1_320px] flex-col gap-4 p-5" onSubmit={(e) => { e.preventDefault(); if (form.mark.trim() && form.classes.length) build.mutate(); }}>
          <h2 className="text-base font-semibold">Thông tin tra cứu</h2>
          <Field label="Nhãn hiệu" required hint="Chỉ nhập phần chữ của nhãn hiệu.">
            <input className="field" value={form.mark} maxLength={200} onChange={(e) => patch({ mark: e.target.value })} />
          </Field>
          {parts?.multi && (
            <fieldset className="flex flex-col gap-2 rounded-lg border border-line bg-panel px-3.5 py-3">
              <legend className="label float-left mb-1 w-full">Từ chính của nhãn</legend>
              <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-[13px]">
                {Object.keys(form.words).map((w) => <label key={w} className="flex items-center gap-1.5 font-semibold uppercase"><input type="checkbox" checked={form.words[w]} onChange={(e) => patch({ words: { ...form.words, [w]: e.target.checked } })} />{w}</label>)}
              </div>
              {picked.length > 1 && (
                <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-[13px]">
                  <label className="flex items-center gap-1.5"><input type="radio" name="mode" checked={form.wordMode === 'together'} onChange={() => patch({ wordMode: 'together' })} />Phải có đủ các từ</label>
                  <label className="flex items-center gap-1.5"><input type="radio" name="mode" checked={form.wordMode === 'separate'} onChange={() => patch({ wordMode: 'separate' })} />Tìm riêng từng từ</label>
                </div>
              )}
              <span className="hint">Bỏ chọn từ mô tả chung (ví dụ “coffee”) để kết quả sát hơn.</span>
            </fieldset>
          )}
          <Classes value={form.classes} onChange={(classes) => patch({ classes })} />
          <Field label="Hàng hoá / dịch vụ" hint="Mỗi nhóm một dòng. Chỉ dùng để ghi lại và lọc khi lấy thêm kết quả.">
            <textarea className="field" rows={4} value={form.goods} onChange={(e) => patch({ goods: e.target.value })} />
          </Field>
          <details open={!!(form.related || form.readings || form.meanings || form.applicant) || undefined} className="flex flex-col">
            <summary className="link text-[13px]">Tuỳ chọn thêm</summary>
            <div className="mt-3.5 flex flex-col gap-4">
              <Field label="Nhóm liên quan" hint="Mở rộng phạm vi, ví dụ 29, 32. Ứng dụng nhớ lại cho lần sau.">
                <input className="field" inputMode="numeric" value={form.related} onChange={(e) => patch({ related: e.target.value })} />
              </Field>
              <Field label="Cách tách hoặc cách đọc khác" hint="Cách nhau bằng dấu phẩy, ví dụ “maru naka”.">
                <input className="field" value={form.readings} onChange={(e) => patch({ readings: e.target.value })} />
              </Field>
              <Field label="Nghĩa hoặc bản dịch" hint="Dùng cho lệnh tra nghĩa từ. Cách nhau bằng dấu phẩy.">
                <input className="field" value={form.meanings} onChange={(e) => patch({ meanings: e.target.value })} />
              </Field>
              <Field label="Chủ đơn" hint="Ghi vào báo cáo tra cứu."><input className="field" value={form.applicant} onChange={(e) => patch({ applicant: e.target.value })} /></Field>
              <Field label="Ngày tra cứu"><input type="date" className="field" value={form.searchDate} onChange={(e) => patch({ searchDate: e.target.value })} /></Field>
            </div>
          </details>
          {splits.length > 0 && (
            <Notice title="Nhãn viết liền.">Chọn cách tách để có thêm lệnh theo từng phần:{' '}
              {splits.map((s) => <button key={s} type="button" className="link mr-2.5 underline" onClick={() => patch({ readings: form.readings.trim() ? `${form.readings.trim()}, ${s}` : s })}>{s}</button>)}
            </Notice>
          )}
          {build.error && <Notice kind="error">{build.error.message}</Notice>}
          <div className="flex gap-2">
            <Button type="submit" variant={form.rows.length && !stale ? 'secondary' : 'primary'} icon="refresh" disabled={!form.mark.trim() || !form.classes.length || build.isPending}>{form.rows.length ? 'Lập lại bảng lệnh' : 'Lập bảng lệnh'}</Button>
            <Button variant="text" onClick={onReset}>Xoá hết</Button>
          </div>
        </form>

        <section className="card min-w-0 flex-[1.6_1_440px] overflow-hidden">
          <div className="px-5 pt-5 pb-3.5"><h2 className="text-base font-semibold">Bảng lệnh tra cứu</h2><p className="text-[13px] text-ink-500">Lập từ thông tin bên trái. Các dòng được gộp vào một lần gọi, nên chạy cả bảng chỉ dùng 1 lượt. Sửa được từng dòng.</p></div>
          {!form.rows.length ? (
            <div className="border-t border-line-soft px-5 py-12 text-center text-[13px] text-ink-500">Nhập nhãn hiệu và nhóm Nice, rồi bấm “Lập bảng lệnh”.</div>
          ) : (
            <div className="overflow-x-auto border-t border-line-soft">
              <table className="table min-w-115">
                <thead><tr>
                  <th className="w-12"><input type="checkbox" aria-label="Chọn tất cả lệnh" checked={usable.length > 0 && usable.every((r) => r.on)} onChange={(e) => patch({ rows: form.rows.map((r) => ({ ...r, on: e.target.checked && !!r.terms.trim() })) })} /></th>
                  <th className="w-[46%]">Lệnh tra cứu</th><th>Cách so</th><th className="w-[18%]">Nhóm</th>
                </tr></thead>
                <tbody>
                  {form.rows.map((r, i) => (
                    <tr key={r.code} className="align-top">
                      <td><input type="checkbox" aria-label={`Chọn lệnh ${r.code}`} checked={r.on && !!r.terms.trim()} disabled={!r.terms.trim()} onChange={(e) => setRow(i, { on: e.target.checked })} /></td>
                      <td><textarea aria-label={`Lệnh ${r.code}`} rows={2} spellCheck={false} value={r.terms} placeholder={r.code === 'L6' ? 'Điền nghĩa ở “Tuỳ chọn thêm” để có lệnh này' : 'Trống'} onChange={(e) => setRow(i, { terms: e.target.value, on: r.on || !r.terms.trim() })} className="field field-sizing-content px-2.5! py-1.5! text-[13px] leading-snug font-semibold" /></td>
                      <td><span className="font-semibold text-accent-dark">{r.code}</span> <span className="whitespace-pre-line">{r.type}</span></td>
                      <td>{r.scope === 'all' ? 'Cả 45 nhóm' : <>{form.classes.join(', ')}{form.related.trim() && <div className="hint">và {form.related}</div>}</>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {[...form.notes, ...(preview.data?.warnings ?? [])].length > 0 && <div className="flex flex-col gap-2 border-t border-line-soft px-5 py-3">{[...form.notes, ...(preview.data?.warnings ?? [])].map((n) => <Notice key={n} kind="warn">{n}</Notice>)}</div>}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-3 border-t border-line bg-panel px-5 py-3.5">
            <div className="flex-[1_1_220px] text-[13px]" id="run-why">
              {why ? <span className="text-ink-700">{why}</span> : (
                <><strong>{rows.length} dòng lệnh · {cached ? 'không trừ lượt' : 'dùng 1 lượt'}.</strong>{' '}
                  <span className="text-ink-500">{cached ? 'Bảng này đã chạy trước đó nên lấy lại từ máy.' : usage && `Sau khi chạy còn ${usage.leftToday - 1}/${usage.dailyLimit} lượt hôm nay.`}</span></>
              )}
              {start.error && <div role="alert" className="font-medium text-bad">{start.error.message}</div>}
            </div>
            <Button variant="primary" icon="search" disabled={!!why || start.isPending} aria-describedby="run-why" onClick={() => start.mutate()}>Chạy tra cứu</Button>
          </div>
        </section>
      </div>
    </PageBody>
  );
}

function Field({ label, hint, required, children }: { label: string; hint?: string; required?: boolean; children: React.ReactNode }) {
  return <label className="flex flex-col gap-1.5"><span className="label">{label}{required && <span className="text-bad"> *</span>}</span>{children}{hint && <span className="hint">{hint}</span>}</label>;
}

function Classes({ value, onChange }: { value: number[]; onChange: (v: number[]) => void }) {
  const [text, setText] = useState('');
  const [bad, setBad] = useState('');
  const box = useRef<HTMLInputElement>(null);
  const commit = (raw: string) => {
    const parts = raw.split(/[^\d]+/).filter(Boolean);
    const good = parts.map(Number).filter((n) => n >= 1 && n <= 45);
    const wrong = parts.filter((p) => Number(p) < 1 || Number(p) > 45);
    setBad(wrong.length ? `Nhóm ${wrong.join(', ')} không có. Nhóm Nice từ 1 đến 45.` : '');
    setText('');
    if (good.length) onChange([...new Set([...value, ...good])].sort((a, b) => a - b));
  };
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor="nice" className="label">Nhóm Nice<span className="text-bad"> *</span></label>
      <div onClick={() => box.current?.focus()} className="field flex flex-wrap items-center gap-1.5 px-2! py-1.5!">
        {value.map((n) => (
          <span key={n} className="inline-flex h-6.5 items-center gap-1 rounded-md bg-sky-50 pr-1 pl-2.5 text-[13px] font-semibold text-accent-dark">{n}
            <button type="button" aria-label={`Bỏ nhóm ${n}`} onClick={() => onChange(value.filter((x) => x !== n))} className="flex size-5 items-center justify-center rounded hover:bg-sky-100"><Icon name="cross" size={12} /></button>
          </span>
        ))}
        <input ref={box} id="nice" inputMode="numeric" placeholder="Thêm nhóm" value={text} aria-describedby="nice-hint" className="h-6.5 min-w-20 flex-1 text-[13px] outline-0"
          onChange={(e) => (/[,;\s]/.test(e.target.value) ? commit(e.target.value) : setText(e.target.value))} onBlur={() => text && commit(text)}
          onKeyDown={(e) => { if (e.key === 'Enter' && text) { e.preventDefault(); commit(text); } if (e.key === 'Backspace' && !text) onChange(value.slice(0, -1)); }} />
      </div>
      <span id="nice-hint" className={bad ? 'text-xs font-medium text-bad' : 'hint'}>{bad || 'Nhập số nhóm từ 1 đến 45, cách nhau bằng dấu phẩy.'}</span>
    </div>
  );
}

function useDelayed<T>(value: T, ms: number) {
  const [late, setLate] = useState(value);
  useEffect(() => { const t = setTimeout(() => setLate(value), ms); return () => clearTimeout(t); }, [value, ms]);
  return late;
}
