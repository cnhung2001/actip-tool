import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { download, post, useSavedState, useStatus } from '../api';
import { ReportBar } from '../Feedback';
import type { Candidate, LookupRun, LookupState, Mark } from '../types';
import { Button, Empty, Icon, LinkButton, Notice, Pager, when } from '../ui';

const SIZE = 20;
const KIND: Record<string, { label: string; chip: string }> = {
  granted: { label: 'Đã cấp bằng', chip: 'bg-ok-bg text-ok' },
  pending: { label: 'Đang thẩm định', chip: 'bg-warn-bg text-warn' },
  expired: { label: 'Hết hiệu lực', chip: 'bg-mute-bg text-mute' },
  refused: { label: 'Từ chối', chip: 'bg-bad-bg text-bad' },
};
const GRADES: [string, string, number][] = [['A', 'Rất tốt', 80], ['B', 'Tốt', 70], ['C', 'Khá tốt', 60], ['D', 'Trung bình', 51], ['E', 'Thấp', 40], ['F', 'Rất thấp', 30]];
const plain = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase();
const safeLink = (s: string) => (/^https?:\/\//.test(s) ? s : '');
/** Khả năng đăng ký gợi ý theo mức thấp nhất trong các đối chứng đã chọn. */
const suggest = (marks: Record<string, Mark>) => {
  const worst = Object.values(marks).filter((m) => m.selected && m.grade).map((m) => m.grade!).sort().at(-1);
  return GRADES.find(([g]) => g === worst)?.[2] ?? 80;
};

export default function LookupResult({ run }: { run: LookupRun }) {
  const client = useQueryClient();
  const { state, update, flush, failed } = useSavedState<LookupState>(run.id, run.state);
  const [tab, setTab] = useState<'list' | 'commands' | 'report'>('list');
  const { candidates, breakdown, counts, overflow, failure } = run.result!;
  const { input, rows } = run.input;
  const total = run.result!.calls.find((c) => c.id === 'U')?.total ?? 0;
  const remaining = Math.max(0, total - counts.fetched);            // các lượt lấy thêm cũng tính là đã lấy
  const marks = state.marks ?? {};
  const picked = candidates.filter((c) => marks[c.id]?.selected);
  const setMark = (id: string, p: Partial<Mark>) => update((s) => {
    const next = { ...s.marks, [id]: { ...s.marks?.[id], ...p } };
    return { ...s, marks: next, ...('note' in p ? {} : { percent: suggest(next) }) };
  });

  const file = useMutation({ mutationFn: async (kind: string) => { await flush(); await download(`/runs/${run.id}/export/${kind}`); } });
  const more = useMutation({
    mutationFn: (body: object) => post<LookupRun>(`/runs/${run.id}/more`, body),
    onSuccess: (next) => client.setQueryData(['run', run.id], next),
    onSettled: () => { client.invalidateQueries({ queryKey: ['status'] }); client.invalidateQueries({ queryKey: ['runs'] }); },
  });
  const cost = <span className="font-normal">(trừ 1 lượt)</span>;
  const tabButton = (key: typeof tab, name: string, n?: number) => (
    <button type="button" role="tab" aria-selected={tab === key} onClick={() => setTab(key)} className={`-mb-px flex h-10 items-center gap-1.5 border-b-2 px-3 font-semibold ${tab === key ? 'border-accent text-accent-dark' : 'border-transparent text-ink-500 hover:text-ink'}`}>{name}{n !== undefined && <span className="rounded-full bg-sky-50 px-2 text-xs text-accent-dark">{n}</span>}</button>
  );

  return (
    <>
      <Notice kind="ok" title="Tra cứu xong." action={<LinkButton small to={`/tra-cuu?tu=${run.id}`} icon="edit">Sửa đầu vào và chạy lại</LinkButton>}>
        {counts.inScope} kết quả từ {rows.length} dòng lệnh cho “{input.mark}”, nhóm {input.mainClass} · {when(run.created_at)} · {run.summary?.paid ? `đã dùng ${run.summary.paid} lượt` : 'không trừ lượt'}.
      </Notice>
      {failure && <Notice kind="warn" title="Chưa lấy được đủ.">{failure.error}</Notice>}
      {remaining > 0 && (
        <Notice kind="warn" title={`Còn ${remaining} nhãn chưa lấy về.`} action={
          <span className="flex flex-wrap gap-2">
            {!overflow.uAllScopeComplete && !run.result!.calls.some((c) => c.id === 'A') && <Button small disabled={more.isPending} onClick={() => more.mutate({ step: 'A' })}>Lấy đủ phần trùng ở 45 nhóm {cost}</Button>}
            {overflow.bPagesFetched === 0 && <Button small disabled={more.isPending} onClick={() => more.mutate({ step: 'B' })}>Lấy phần thuộc nhóm đã chọn {cost}</Button>}
            {overflow.bPagesFetched > 0 && overflow.bRemaining > 0 && overflow.canPage && <Button small disabled={more.isPending} onClick={() => more.mutate({ step: 'B', nextPage: true })}>Lấy trang tiếp, còn {overflow.bRemaining} {cost}</Button>}
          </span>}>
          {overflow.bPagesFetched > 0 && overflow.bRemaining === 0 ? 'Các nhãn thuộc nhóm đã chọn đã lấy đủ. Phần còn lại ở nhóm khác.' : 'Danh sách dưới đây là phần sát nhất.'}
        </Notice>
      )}
      {(more.error || file.error) && <Notice kind="error">{(more.error || file.error)!.message}</Notice>}
      {failed && <Notice kind="error" title="Chưa lưu được lựa chọn.">Kiểm tra ứng dụng còn đang chạy, rồi sửa lại một mục.</Notice>}

      <section className="card overflow-clip">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line px-4">
          <div role="tablist" className="flex flex-1 flex-wrap">{tabButton('list', 'Kết quả', counts.inScope)}{tabButton('commands', 'Bảng lệnh', rows.length)}{tabButton('report', 'Báo cáo tra cứu', picked.length || undefined)}</div>
          <div className="flex flex-wrap gap-2 py-2">
            <Button small icon="download" disabled={file.isPending} onClick={() => file.mutate('data.xlsx')}>Xuất Excel</Button>
            <Button small icon="download" disabled={file.isPending} onClick={() => file.mutate('commands.docx')}>Xuất bảng lệnh</Button>
            <Button small icon="download" variant="primary" disabled={file.isPending} onClick={() => file.mutate('report.docx')}>Xuất báo cáo tra cứu</Button>
          </div>
        </div>
        {tab === 'list' && <List run={run} marks={marks} setMark={setMark} />}
        {tab === 'commands' && (
          <>
            <div className="overflow-x-auto"><table className="table min-w-160">
              <thead><tr><th>Dòng</th><th>Cách so</th><th className="w-[40%]">Lệnh tra cứu</th><th>Số kết quả</th></tr></thead>
              <tbody>{rows.map((r) => (
                <tr key={r.code} className="align-top"><th scope="row">{r.code}</th><td className="whitespace-pre-line">{r.type}</td><td className="font-semibold wrap-anywhere">{r.terms}</td>
                  <td>{breakdown.find((b) => b.code === r.code)?.groups.map((g) => <div key={g.key}><span className="text-ink-500">{/^\d+$/.test(g.label) ? `Nhóm ${g.label}` : g.label}:</span> <strong>{g.exact ? '' : '≥ '}{g.count}</strong></div>)}</td></tr>
              ))}</tbody>
            </table></div>
            {breakdown.some((b) => b.groups.some((g) => !g.exact)) && <p className="hint border-t border-line-soft px-5 py-2.5">Dấu ≥ nghĩa là máy chủ còn nhãn chưa lấy về, con số thật có thể lớn hơn.</p>}
            <details className="border-t border-line-soft px-5 py-3 text-[13px]"><summary className="link">Câu đã gửi và dữ liệu gốc</summary>
              {run.result!.calls.map((c, i) => <div key={i} className="mt-3 flex flex-col gap-1.5"><strong>{c.label} · trang {c.page}{c.fromCache ? ' · lấy lại từ máy' : ''}</strong><code className="rounded bg-panel p-2.5 text-xs wrap-anywhere">{c.query}</code><pre className="max-h-72 overflow-auto rounded bg-panel p-2.5 font-mono text-xs whitespace-pre-wrap">{c.raw}</pre></div>)}
            </details>
          </>
        )}
        {tab === 'report' && <Report state={state} picked={picked} marks={marks} setMark={setMark} update={update} onPick={() => setTab('list')} />}
      </section>
    </>
  );
}

function List({ run, marks, setMark }: { run: LookupRun; marks: Record<string, Mark>; setMark: (id: string, p: Partial<Mark>) => void }) {
  const { candidates, counts } = run.result!;
  const classes = run.input.input.mainClass.split(/\D+/).filter(Boolean).map(Number);
  const [text, setText] = useState('');
  const [nice, setNice] = useState(0);
  const [kind, setKind] = useState('');
  const [all, setAll] = useState(false);
  const [page, setPage] = useState(1);
  const canReport = !!useStatus().data?.feedback;
  const [reported, setReported] = useState<string[]>([]);         // các nhãn đang chọn để báo lỗi
  const reset = <T,>(set: (v: T) => void) => (v: T) => { set(v); setPage(1); };
  const q = plain(text.trim());
  const list = candidates.filter((c) => (all || c.inScope) && (!nice || c.classes.includes(nice)) && (!kind || c.statusKind === kind) && (!q || plain(`${c.name} ${c.owner} ${c.appNo} ${c.number}`).includes(q)));
  const shown = list.slice((page - 1) * SIZE, page * SIZE);
  if (!candidates.length) return <Empty icon="check" title="Không có nhãn nào khớp bảng lệnh">Thử thêm cách tách, cách đọc khác, hoặc mở rộng nhóm liên quan.</Empty>;
  return (
    <>
      <div className="flex flex-wrap items-center gap-2.5 px-4 py-3 text-[13px]">
        <label className="field flex w-auto! flex-[1_1_200px] items-center gap-2 text-ink-500"><Icon name="search" /><input type="search" aria-label="Tìm trong kết quả" placeholder="Tìm theo tên, chủ đơn, số đơn" value={text} onChange={(e) => reset(setText)(e.target.value)} className="min-w-0 flex-1 text-ink outline-0" /></label>
        <div role="group" aria-label="Lọc theo nhóm" className="flex flex-wrap gap-0.5 rounded-lg border border-line-strong bg-white p-0.5">
          {[0, ...classes].map((n) => <button key={n} type="button" aria-pressed={nice === n} onClick={() => reset(setNice)(n)} className={`h-8.5 rounded-[5px] px-3 font-semibold ${nice === n ? 'bg-sky-100 text-accent-dark' : 'text-ink-700 hover:bg-panel'}`}>{n ? `Nhóm ${n}` : 'Tất cả nhóm'}</button>)}
        </div>
        <select aria-label="Trạng thái" className="field w-auto!" value={kind} onChange={(e) => reset(setKind)(e.target.value)}><option value="">Tất cả trạng thái</option>{Object.entries(KIND).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select>
        {counts.outOfScope > 0 && <label className="flex items-center gap-1.5"><input type="checkbox" checked={all} onChange={(e) => reset(setAll)(e.target.checked)} />Hiện cả {counts.outOfScope} nhãn ngoài phạm vi</label>}
      </div>
      {!list.length ? <Empty icon="search" title="Không có nhãn nào khớp bộ lọc" action={<Button onClick={() => { setText(''); setNice(0); setKind(''); setPage(1); }}>Xoá bộ lọc</Button>} /> : (
        <>
          <div className="overflow-x-auto border-t border-line-soft"><table className="table min-w-220">
            <thead><tr><th title="Chọn làm đối chứng trong báo cáo">Đối chứng</th><th>STT</th><th className="w-[24%]">Nhãn hiệu</th><th>Số đơn</th><th className="w-[22%]">Chủ đơn</th><th>Nhóm</th><th>Trạng thái</th><th>Tìm bởi lệnh</th>{canReport && <th>Báo lỗi</th>}</tr></thead>
            <tbody>{shown.map((c, i) => <Hit key={c.id} c={c} n={(page - 1) * SIZE + i + 1} on={!!marks[c.id]?.selected} onPick={(selected) => setMark(c.id, { selected, ...(selected && !marks[c.id]?.grade ? { grade: 'B' } : {}) })}
              reported={canReport ? reported.includes(c.id) : undefined} onReport={(yes) => setReported((r) => (yes ? [...r, c.id] : r.filter((x) => x !== c.id)))} />)}</tbody>
          </table></div>
          <Pager page={page} size={SIZE} total={list.length} unit="kết quả" onPage={setPage} />
        </>
      )}
      <div className="sticky bottom-0"><ReportBar tool="lookup" runId={run.id} items={candidates.filter((c) => reported.includes(c.id)).map((c) => ({ id: c.id, name: [c.name, c.appNo].filter(Boolean).join(' · ') }))} onClear={() => setReported([])} /></div>
    </>
  );
}

function Hit({ c, n, on, onPick, reported, onReport }: { c: Candidate; n: number; on: boolean; onPick: (on: boolean) => void; reported?: boolean; onReport: (yes: boolean) => void }) {
  const k = KIND[c.statusKind];
  return (
    <tr className={on ? 'bg-sky-50' : c.inScope ? '' : 'text-ink-500'}>
      <td><input type="checkbox" checked={on} onChange={(e) => onPick(e.target.checked)} aria-label={`Chọn ${c.name} làm đối chứng`} /></td>
      <td className="text-ink-500">{n}</td>
      <th scope="row" className="wrap-anywhere" title={c.goods}>{c.name}{c.scopeNote && <div className="hint font-normal">{c.scopeNote}</div>}</th>
      <td className="whitespace-nowrap">{safeLink(c.link) ? <a className="link" href={c.link} target="_blank" rel="noreferrer">{c.appNo || c.number}</a> : c.appNo || c.number || '—'}</td>
      <td className="wrap-anywhere">{c.owner || '—'}</td><td>{c.classesText || '—'}</td>
      <td><span className={`inline-flex min-h-5.5 items-center rounded-full px-2 text-xs font-semibold whitespace-nowrap ${k?.chip ?? 'bg-mute-bg text-mute'}`} title={c.status}>{k?.label ?? (c.status || 'Chưa rõ')}</span></td>
      <td className="whitespace-nowrap">{c.codes.join(', ') || '—'}</td>
      {reported !== undefined && <td><input type="checkbox" checked={reported} onChange={(e) => onReport(e.target.checked)} aria-label={`Chọn ${c.name} để báo lỗi`} /></td>}
    </tr>
  );
}

function Report({ state, picked, marks, setMark, update, onPick }: { state: LookupState; picked: Candidate[]; marks: Record<string, Mark>; setMark: (id: string, p: Partial<Mark>) => void; update: (f: (s: LookupState) => LookupState) => void; onPick: () => void }) {
  const [error, setError] = useState('');
  const load = (f?: File) => {
    if (!f) return;
    if (!['image/png', 'image/jpeg'].includes(f.type)) return setError('Chỉ nhận ảnh PNG hoặc JPG.');
    if (f.size > 4 * 1024 * 1024) return setError('Ảnh lớn hơn 4 MB. Hãy chọn ảnh nhỏ hơn.');
    const reader = new FileReader();
    reader.onload = () => { setError(''); update((s) => ({ ...s, image: reader.result as string })); };
    reader.readAsDataURL(f);
  };
  return (
    <div className="flex flex-col gap-5 p-5">
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(260px,100%),1fr))] gap-4">
        <label className="flex flex-col gap-1.5"><span className="label">Khả năng phân biệt</span><input className="field" value={state.distinctiveness ?? 'A: Inherently distinctive'} onChange={(e) => update((s) => ({ ...s, distinctiveness: e.target.value }))} /></label>
        <label className="flex flex-col gap-1.5"><span className="label">Khả năng đăng ký (%)</span><input type="number" min={0} max={100} className="field" value={state.percent ?? 80} onChange={(e) => update((s) => ({ ...s, percent: Math.min(100, Math.max(0, Number(e.target.value))) }))} /><span className="hint">Gợi ý theo đối chứng có mức thấp nhất. Bạn sửa được.</span></label>
        <div className="flex flex-col gap-1.5"><span className="label">Hình nhãn hiệu</span>
          <div className="flex items-center gap-3">
            {state.image && <img src={state.image} alt="Hình nhãn hiệu" className="h-10 max-w-28 rounded border border-line object-contain" />}
            <label className="link cursor-pointer text-[13px]">{state.image ? 'Đổi ảnh' : 'Chọn ảnh'}<input type="file" accept="image/png,image/jpeg" className="sr-only" onChange={(e) => { load(e.target.files?.[0]); e.target.value = ''; }} /></label>
            {state.image && <Button small variant="text" onClick={() => update((s) => ({ ...s, image: null }))}>Bỏ</Button>}
          </div>
          <span className={error ? 'text-xs font-medium text-bad' : 'hint'}>{error || 'PNG hoặc JPG, tối đa 4 MB. Không bắt buộc.'}</span>
        </div>
      </div>
      <div className="flex flex-col gap-2.5">
        <h3 className="text-[15px] font-semibold">Đối chứng trong báo cáo · {picked.length} nhãn</h3>
        {!picked.length ? <div className="rounded-lg border border-dashed border-line-strong bg-panel"><Empty icon="file" title="Chưa chọn đối chứng nào" action={<Button onClick={onPick}>Mở danh sách kết quả</Button>}>Đánh dấu ở cột “Đối chứng” những nhãn cần đưa vào báo cáo.</Empty></div> : (
          <div className="overflow-x-auto rounded-lg border border-line"><table className="table min-w-180">
            <thead><tr><th className="w-[26%]">Nhãn hiệu</th><th>Số</th><th>Nhóm</th><th className="w-[20%]">Mức đánh giá</th><th className="w-[28%]">Ghi chú</th><th /></tr></thead>
            <tbody>{picked.map((c) => (
              <tr key={c.id}><th scope="row" className="wrap-anywhere">{c.name}</th><td>{c.number || c.appNo}</td><td>{c.classesText}</td>
                <td><select aria-label={`Mức đánh giá ${c.name}`} className="field" value={marks[c.id].grade} onChange={(e) => setMark(c.id, { grade: e.target.value })}>{GRADES.map(([g, name]) => <option key={g} value={g}>{g}: {name}</option>)}</select></td>
                <td><input aria-label={`Ghi chú ${c.name}`} className="field" value={marks[c.id].note ?? c.suggestedNote} onChange={(e) => setMark(c.id, { note: e.target.value })} /></td>
                <td><button type="button" aria-label={`Bỏ ${c.name}`} onClick={() => setMark(c.id, { selected: false })} className="flex size-8 items-center justify-center rounded-md text-ink-500 hover:bg-bad-bg hover:text-bad"><Icon name="cross" /></button></td></tr>
            ))}</tbody>
          </table></div>
        )}
      </div>
    </div>
  );
}
