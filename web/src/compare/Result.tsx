import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useSavedState, useStatus } from '../api';
import type { CompareRun, Item, Level, Review, Verdict } from '../types';
import { Button, Empty, Icon, Kbd, LEVEL_ORDER, LevelChip, LEVELS, LinkButton, Notice, NumberBadge, Progress } from '../ui';
import { FeedbackButton, ReportBar } from '../Feedback';
import { CloseUp } from './CloseUp';
import { DocPane } from './DocPane';
import { DiffText, isProblem } from './marks';

export default function CompareResult({ run }: { run: CompareRun }) {
  const data = run.result!;
  const { items } = data;
  const { state, update, failed } = useSavedState(run.id, run.state);
  const reviews: Record<number, Review> = state.reviews ?? {};
  const problems = useMemo(() => items.flatMap((it, i) => (isProblem(it) ? [i] : [])), [items]);
  const urgent = useMemo(() => problems.filter((i) => items[i].status !== 'not_found').sort((a, b) => LEVEL_ORDER.indexOf(items[a].status) - LEVEL_ORDER.indexOf(items[b].status)), [items, problems]);
  const [selected, setSelected] = useState(urgent[0] ?? problems[0] ?? 0);
  const [levels, setLevels] = useState<Level[]>([]);
  const [onlyProblems, setOnlyProblems] = useState(false);
  const canReport = !!useStatus().data?.feedback;
  const [reported, setReported] = useState<number[]>([]);         // các mục đang chọn để báo lỗi
  const [big, setBig] = useState(false);

  const shown = items.map((_, i) => i).filter((i) => (!levels.length || levels.includes(items[i].status)) && (!onlyProblems || isProblem(items[i])));
  const setReview = (i: number, change: (r: Review) => Review) => update((s) => ({ ...s, reviews: { ...s.reviews, [i]: change(s.reviews?.[i] ?? {}) } }));
  const judge = (v: Verdict) => setReview(selected, (r) => ({ ...r, verdict: r.verdict === v ? undefined : v }));
  const step = (d: 1 | -1) => {
    const next = d > 0 ? problems.find((i) => i > selected) ?? problems[0] : problems.findLast((i) => i < selected) ?? problems.at(-1);
    if (next !== undefined) setSelected(next);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || !items.length) return;
      if (e.target instanceof HTMLElement && e.target.closest('input:not([type=checkbox]), textarea, select, dialog')) return;
      const act = { ArrowLeft: () => step(-1), ArrowRight: () => step(1), 1: () => judge('ok'), 2: () => judge('wrong'), c: () => setBig((b) => !b), C: () => setBig((b) => !b) }[e.key];
      if (act) { e.preventDefault(); act(); }
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  });

  const top = (
    <div className="flex flex-none flex-wrap items-center gap-x-4 gap-y-2">
      <div className="flex max-w-md min-w-0 flex-[1_1_260px] flex-col text-[13px]">
        {[['Kiểm tra', run.input.file1.name], ['Đối chiếu', run.input.file2.name]].map(([label, name]) => <span key={label} className="flex gap-2"><span className="w-16 flex-none text-ink-500">{label}</span><strong className="truncate font-semibold" title={name}>{name}</strong></span>)}
      </div>
      <div role="group" aria-label="Lọc theo mức" className="flex flex-[1_1_320px] flex-wrap gap-1.25">
        {LEVEL_ORDER.map((l) => {
          const n = items.filter((x) => x.status === l).length;
          const on = levels.includes(l);
          return n > 0 && <button key={l} type="button" aria-pressed={on} onClick={() => setLevels(on ? levels.filter((x) => x !== l) : [...levels, l])} className={`rounded-full ${on ? 'ring-2 ring-accent' : ''}`}><LevelChip level={l} count={n} /></button>;
        })}
      </div>
      <button type="button" role="switch" aria-checked={onlyProblems} onClick={() => setOnlyProblems(!onlyProblems)} className="inline-flex h-8 items-center gap-2 text-[13px] font-semibold whitespace-nowrap">
        <span aria-hidden="true" className={`flex h-5 w-8.5 rounded-full p-0.5 ${onlyProblems ? 'justify-end bg-accent' : 'bg-[#7A8A95]'}`}><span className="size-4 rounded-full bg-white" /></span>Chỉ mục có vấn đề
      </button>
      <span className="flex gap-2"><FeedbackButton small tool="compare" runId={run.id} /><LinkButton small to="/lich-su?tool=compare" icon="history">Lịch sử</LinkButton><LinkButton small to="/so-sanh" icon="plus">Lần chạy mới</LinkButton></span>
    </div>
  );

  if (!items.length) {
    return (
      <main className="flex flex-col gap-4 px-6 py-4">{top}
        {data.warnings.map((w) => <Notice key={w} kind="warn">{w}</Notice>)}
        <div className="card"><Empty icon="search" title="Không tách được mục nào từ file cần kiểm tra" action={<LinkButton to="/so-sanh">Chọn file khác</LinkButton>}>File có thể trống, quá mờ, hoặc trình bày khác dạng nhãn và nội dung.</Empty></div>
      </main>
    );
  }

  const row = (i: number, compact?: boolean) => <Row key={`${compact}-${i}`} item={items[i]} index={i} on={i === selected} verdict={reviews[i]?.verdict} compact={compact} onClick={() => setSelected(i)}
    picked={canReport ? reported.includes(i) : undefined} onPick={(yes) => setReported((r) => (yes ? [...r, i].sort((a, b) => a - b) : r.filter((x) => x !== i)))} />;
  const done = items.filter((_, i) => reviews[i]?.verdict).length;
  const urgentShown = urgent.filter((i) => shown.includes(i));
  const visible = new Set(shown);

  return (
    <main className="flex h-[calc(100vh-3.5rem)] min-h-170 flex-col gap-3 px-5 py-3.5">
      {top}
      {data.warnings.map((w) => <Notice key={w} kind="warn">{w}</Notice>)}
      {failed && <Notice kind="error" title="Chưa lưu được phần duyệt.">Kiểm tra ứng dụng còn đang chạy, rồi bấm lại một mục.</Notice>}
      <div className="flex min-h-0 flex-1 gap-3">
        <div className="flex min-h-0 max-w-90 min-w-0 flex-[1_1_260px] flex-col gap-2.5">
          {urgentShown.length > 0 && (
            <section className="flex max-h-[45%] flex-none flex-col overflow-hidden rounded-[10px] border border-[#F2BDBD] bg-white">
              <h2 className="flex flex-none items-center gap-2 bg-bad-bg px-3 py-1.75 text-[13px] font-bold text-bad"><Icon name="warning" size={14} />Cần chú ý · {urgentShown.length} mục</h2>
              <div className="min-h-0 overflow-y-auto">{urgentShown.map((i) => row(i, true))}</div>
            </section>
          )}
          <section className="card flex min-h-0 flex-1 flex-col overflow-hidden">
            <div className="flex items-baseline gap-2 border-b border-line px-3 py-1.75"><h2 className="text-[13px] font-bold">Tất cả mục</h2><span className="hint">{shown.length === items.length ? `${items.length} mục, theo thứ tự trên giấy` : `${shown.length}/${items.length} mục đang hiện`}</span></div>
            <div className="min-h-0 flex-1 overflow-y-auto">{shown.length ? shown.map((i) => row(i)) : <p className="p-4 text-center text-[13px] text-ink-500">Không có mục nào khớp bộ lọc.</p>}</div>
            <ReportBar tool="compare" runId={run.id} items={reported.map((i) => ({ id: i, name: `Mục ${i + 1}: ${items[i].key}` }))} onClear={() => setReported([])} />
          </section>
        </div>
        <div className="flex min-h-0 min-w-0 flex-[3_1_560px] flex-col gap-2.5">
          <div className="flex flex-none flex-wrap items-center gap-x-2.5 gap-y-2 text-[13px] text-ink-700">
            {problems.length ? (
              <>
                <Button small icon="left" onClick={() => step(-1)}>Trước<Kbd>←</Kbd></Button>
                <span>Mục có vấn đề <strong className="text-ink">{problems.includes(selected) ? problems.indexOf(selected) + 1 : '–'}/{problems.length}</strong></span>
                <Button small onClick={() => step(1)}>Sau<Icon name="right" /><Kbd>→</Kbd></Button>
              </>
            ) : <span className="inline-flex items-center gap-1.5 font-semibold text-ok"><Icon name="check" />Không có mục nào lệch</span>}
            <span className="flex-1" />
            <span>Đã duyệt <strong className="text-ink">{done}/{items.length}</strong></span><span className="w-24"><Progress value={done / items.length} /></span>
            <div role="group" aria-label="Chế độ xem" className="inline-flex gap-0.5 rounded-lg border border-line-strong bg-white p-0.5">
              <ViewButton on={!big} onClick={() => setBig(false)}><Icon name="split" size={14} />Hai tài liệu</ViewButton>
              <ViewButton on={big} onClick={() => setBig(true)}><Icon name="expand" size={14} />Cận cảnh<Kbd>C</Kbd></ViewButton>
            </div>
          </div>
          {!big && (
            <div className="flex min-h-55 flex-1 gap-2.5">
              {([1, 2] as const).map((side) => <DocPane key={side} runId={run.id} name={side === 1 ? run.input.file1.name : run.input.file2.name} side={side} data={data} selected={selected} visible={visible} onSelect={setSelected} />)}
            </div>
          )}
          <CloseUp runId={run.id} data={data} item={items[selected]} index={selected} review={reviews[selected] ?? {}} big={big} onVerdict={judge} onNote={(note) => setReview(selected, (r) => ({ ...r, note }))} />
        </div>
      </div>
    </main>
  );
}

const ViewButton = ({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) => (
  <button type="button" aria-pressed={on} onClick={onClick} className={`inline-flex h-6.5 items-center gap-1.5 rounded-[5px] px-2.25 text-xs font-semibold whitespace-nowrap ${on ? 'bg-sky-100 text-accent-dark' : 'text-ink-700 hover:bg-panel'}`}>{children}</button>
);

function Row({ item, index, on, verdict, compact, onClick, picked, onPick }: { item: Item; index: number; on: boolean; verdict?: Verdict; compact?: boolean; onClick: () => void; picked?: boolean; onPick: (yes: boolean) => void }) {
  const same = item.value_1.toLowerCase() === item.value_2.toLowerCase();
  let text: ReactNode;
  if (compact) text = <>{item.page_1 ? `Trang ${item.page_1} · ` : ''}{item.note || LEVELS[item.status].label}</>;
  else if (item.status === 'empty') text = 'Không có nội dung ở file cần kiểm tra';
  else if (item.status === 'visual') text = 'Hình ảnh, cần nhìn trực tiếp';
  else if (item.status === 'not_found') text = <>{item.value_1} ↔ không tìm thấy</>;
  else if (item.count_1 > 0) text = item.note;
  else if (same) text = item.value_1;
  else text = <><DiffText item={item} side={1} /> ↔ <DiffText item={item} side={2} /></>;
  return (
    <div className={`flex items-start border-b border-line-soft last:border-b-0 ${on ? 'bg-sky-50 shadow-[inset_0_0_0_2px_var(--color-accent)]' : 'hover:bg-panel'}`}>
    {picked !== undefined && <label title="Chọn để báo lỗi" className="flex flex-none cursor-pointer self-stretch py-2.5 pl-3"><input type="checkbox" checked={picked} onChange={(e) => onPick(e.target.checked)} aria-label={`Chọn mục ${index + 1} để báo lỗi`} /></label>}
    <button type="button" aria-pressed={on} onClick={onClick} className="flex min-w-0 flex-1 items-start gap-2.5 px-3 py-1.75 text-left">
      <NumberBadge n={index + 1} level={item.status} />
      <span className="flex min-w-0 flex-1 flex-col gap-0.75">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1"><span className={`text-[13px] wrap-anywhere ${isProblem(item) ? 'font-semibold' : 'font-medium text-ink-700'}`}>{item.key}</span><LevelChip level={item.status} /></span>
        <span className="line-clamp-2 text-xs wrap-anywhere">{text}</span>
      </span>
      {verdict ? <span title={verdict === 'ok' ? 'Đã kiểm, đúng' : 'Sai, cần sửa'} className={`flex size-5 flex-none items-center justify-center rounded-full text-white ${verdict === 'ok' ? 'bg-ok' : 'bg-bad'}`}><Icon name={verdict === 'ok' ? 'check' : 'cross'} size={12} /></span>
        : <span title="Chưa duyệt" className="size-5 flex-none rounded-full border-[1.5px] border-line-strong" />}
    </button>
    </div>
  );
}
