import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useParams } from 'react-router';
import { get, post } from '../api';
import type { CompareRun, StepProgress } from '../types';
import { Button, Empty, Icon, LinkButton, Notice, PageBody, Progress, Skeleton, Steps } from '../ui';
import { ToolHeader } from '../ToolHeader';
import { scanNote } from './Input';
import Result from './Result';

export default function CompareRunPage() {
  const { id = '' } = useParams();
  const client = useQueryClient();
  const run = useQuery({
    queryKey: ['run', id], queryFn: () => get<CompareRun>(`/runs/${id}`), gcTime: 0,
    refetchInterval: (q) => (['queued', 'running'].includes(q.state.data?.status ?? '') ? 700 : false),
  });
  const status = run.data?.status;
  useEffect(() => { if (status) client.invalidateQueries({ queryKey: ['runs'] }); }, [status, client]);

  if (run.data?.tool === 'compare' && status === 'done') return <Result key={id} run={run.data} />;
  return (
    <PageBody>
      <ToolHeader tool="compare" runId={id} />
      {run.error ? <div className="card"><Empty icon="search" title="Không mở được lần chạy này" action={<LinkButton to="/lich-su">Về lịch sử</LinkButton>}>{run.error.message}</Empty></div>
        : !run.data ? <div className="card"><Skeleton label="Đang mở" /></div>
          : status === 'error' ? <Notice kind="error" title="So sánh không thành công." action={<LinkButton small to="/so-sanh">Chọn lại file</LinkButton>}>{run.data.error}</Notice>
            : status === 'stopped' ? <Notice title="Đã huỷ lần so sánh này." action={<LinkButton small to="/so-sanh">So sánh lại</LinkButton>}>Hai file đã chọn đã được xoá khỏi máy chủ.</Notice>
              : <Working run={run.data} onStop={async () => { await post(`/runs/${id}/stop`); run.refetch(); }} />}
    </PageBody>
  );
}

const STEPS = [
  { key: 'read_1', name: 'Đọc file cần kiểm tra' },
  { key: 'read_2', name: 'Đọc file đối chiếu' },
  { key: 'extract', name: 'Tách các mục', text: 'Tên chủ sở hữu, địa chỉ, số đơn, ngày nộp, nhóm, danh mục hàng hoá…' },
  { key: 'match', name: 'Tìm từng mục trong file đối chiếu', text: 'Gán mức kết quả và mô tả chỗ khác nhau.' },
];
const reading = (p?: StepProgress) => (p?.page ? `Trang ${p.page}/${p.total}${p.ocr ? ', đang đọc chữ trên bản scan' : ''}` : '');

function Working({ run, onStop }: { run: CompareRun; onStop: () => void }) {
  const p = run.progress || {};
  const files = [run.input.file1, run.input.file2];
  const started = STEPS.findLastIndex((s) => p[s.key]);
  const now = run.status === 'queued' ? 'Đang chờ lần so sánh khác xong' : started < 0 ? 'Đang khởi động' : `Đang ${STEPS[started].name.charAt(0).toLowerCase()}${STEPS[started].name.slice(1)}`;
  const part = started >= 0 && !p[STEPS[started].key].done ? ((p[STEPS[started].key].page ?? 1) - 1) / (p[STEPS[started].key].total ?? 1) : 1;
  const scans = files.reduce((n, f) => n + f.scanPages.length, 0);
  return (
    <>
      <div className="flex"><Steps at={2} /></div>
      <div className="card grid grid-cols-[repeat(auto-fit,minmax(min(280px,100%),1fr))] gap-4 px-5 py-4">
        {files.map((f, i) => (
          <div key={i} className="flex min-w-0 items-center gap-3">
            <span className="flex size-9 flex-none items-center justify-center rounded-lg bg-sky-50 text-accent-dark"><Icon name="file" size={20} /></span>
            <div className="min-w-0"><div className="hint">{i ? 'File đối chiếu' : 'File cần kiểm tra'}</div><div className="font-semibold wrap-anywhere">{f.name}</div><div className="hint">{[f.pages && `${f.pages} trang`, scanNote(f)].filter(Boolean).join(' · ')}</div></div>
          </div>
        ))}
      </div>
      <section className="card overflow-hidden">
        <div className="flex flex-col gap-3 border-b border-line px-5 py-4">
          <div className="flex items-center gap-3"><h2 aria-live="polite" className="flex-1 text-base font-semibold">{now}{started >= 0 && reading(p[STEPS[started].key]) ? ` · trang ${p[STEPS[started].key].page}/${p[STEPS[started].key].total}` : ''}</h2><Button small icon="cross" onClick={onStop}>Huỷ</Button></div>
          <Progress value={started < 0 ? 0 : (started + part) / STEPS.length} />
        </div>
        <ol>
          {STEPS.map((s, i) => {
            const mine = p[s.key];
            const state = mine?.done || i < started ? 'done' : i === started ? 'run' : 'wait';
            const file = files[i];
            const text = s.text ?? (state === 'run' ? reading(mine) : !file.pages ? 'File Word, đọc ngay.' : `${file.pages} trang, ${file.scanPages.length ? scanNote(file).toLowerCase() : 'có sẵn chữ nên đọc ngay'}.`);
            return (
              <li key={s.key} className="flex items-center gap-3 border-b border-line-soft px-5 py-3 last:border-0">
                <span className={`flex size-6 items-center justify-center rounded-full ${state === 'done' ? 'bg-ok-bg text-ok' : state === 'run' ? 'bg-sky-100 text-accent-dark' : 'border border-line-strong text-ink-500'}`}>
                  {state === 'done' ? <Icon name="check" size={14} /> : state === 'run' ? <Icon name="spinner" size={14} className="animate-spin" /> : <span className="text-xs font-bold">{i + 1}</span>}
                </span>
                <div className="flex-1"><div className={state === 'wait' ? 'text-ink-500' : 'font-semibold'}>{s.name}</div><div className="hint">{text}</div></div>
                <span className={`text-[13px] font-medium ${state === 'done' ? 'text-ok' : state === 'run' ? 'text-accent-dark' : 'text-ink-500'}`}>{state === 'done' ? 'Xong' : state === 'run' ? 'Đang chạy' : 'Chờ'}</span>
              </li>
            );
          })}
        </ol>
      </section>
      <p className="text-[13px] text-ink-500">{scans ? `Trang scan mất vài giây tới vài chục giây mỗi trang. Hai file có ${scans} trang scan. ` : ''}Có thể mở trang khác, kết quả vẫn được lưu ở Lịch sử.</p>
    </>
  );
}
