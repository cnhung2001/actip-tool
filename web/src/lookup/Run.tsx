import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useParams } from 'react-router';
import { get, post, useStatus } from '../api';
import type { LookupRun } from '../types';
import { Button, Empty, Icon, LinkButton, Notice, PageBody, Skeleton, Steps, UsageMeter } from '../ui';
import { ToolHeader } from '../ToolHeader';
import Result from './Result';

export default function LookupRunPage() {
  const { id = '' } = useParams();
  const client = useQueryClient();
  const { data: status } = useStatus();
  const run = useQuery({
    queryKey: ['run', id], queryFn: () => get<LookupRun>(`/runs/${id}`), gcTime: 0,
    refetchInterval: (q) => (['queued', 'running'].includes(q.state.data?.status ?? '') ? 500 : false),
  });
  const state = run.data?.status;
  useEffect(() => {
    if (!state) return;
    client.invalidateQueries({ queryKey: ['runs'] });
    client.invalidateQueries({ queryKey: ['status'] });
  }, [state, client]);

  const edit = <LinkButton small to={`/tra-cuu?tu=${id}`} icon="edit">Sửa đầu vào</LinkButton>;
  const r = run.data?.tool === 'lookup' ? run.data : undefined;
  return (
    <PageBody>
      <ToolHeader tool="lookup" runId={id} />
      <div className="flex flex-wrap items-center gap-4"><Steps at={state === 'done' ? 3 : 2} /><UsageMeter usage={status?.usage} /></div>
      {run.error || (run.data && !r) ? <div className="card"><Empty icon="search" title="Không mở được lần chạy này" action={<LinkButton to="/lich-su">Về lịch sử</LinkButton>}>{run.error?.message}</Empty></div>
        : !r ? <div className="card"><Skeleton label="Đang mở" /></div>
          : state === 'done' ? <Result key={id} run={r} />
            : state === 'error' ? <Notice kind="error" title={r.summary?.quota ? 'Hết lượt tra cứu.' : 'Tra cứu không thành công.'} action={edit}>{r.error}</Notice>
              : state === 'stopped' ? <Notice title="Đã dừng lần tra cứu này." action={edit}>Nếu câu tra cứu đã gửi đi thì lượt vẫn được tính. Kết quả đó được giữ trên máy, nên chạy lại đúng bảng lệnh sẽ không trừ lượt nữa.</Notice>
                : <Working run={r} edit={edit} onStop={async () => { await post(`/runs/${id}/stop`); run.refetch(); }} />}
    </PageBody>
  );
}

const STEPS = [
  { key: 'connect', name: 'Kết nối máy chủ tra cứu', doing: 'Đang kết nối' },
  { key: 'search', name: 'Gửi bảng lệnh và chờ kết quả', doing: 'Đang tra cứu' },
  { key: 'filter', name: 'Lọc theo nhóm và gắn dòng lệnh', doing: 'Đang lọc kết quả' },
];

function Working({ run, edit, onStop }: { run: LookupRun; edit: React.ReactNode; onStop: () => void }) {
  const { input, rows } = run.input;
  const at = Math.max(0, STEPS.findIndex((s) => s.key === run.progress?.step));
  return (
    <>
      <div className="card flex flex-wrap items-center gap-3 px-5 py-3 text-[13px]"><span className="text-ink-500">Đầu vào</span><span className="flex-1"><strong>{input.mark}</strong> · nhóm Nice {input.mainClass} · {rows.length} dòng lệnh</span></div>
      <section className="card overflow-hidden">
        <div className="flex items-center gap-3 border-b border-line px-5 py-4"><h2 aria-live="polite" className="flex-1 text-base font-semibold">{STEPS[at].doing}</h2>{edit}<Button small icon="stop" onClick={onStop}>Dừng</Button></div>
        <ol>
          {STEPS.map((s, i) => (
            <li key={s.key} className="flex items-center gap-3 border-b border-line-soft px-5 py-3 last:border-0">
              <span className={`flex size-6 items-center justify-center rounded-full ${i < at ? 'bg-ok-bg text-ok' : i === at ? 'bg-sky-100 text-accent-dark' : 'border border-line-strong text-ink-500'}`}>{i < at ? <Icon name="check" size={14} /> : i === at ? <Icon name="spinner" size={14} className="animate-spin" /> : <span className="text-xs font-bold">{i + 1}</span>}</span>
              <span className={`flex-1 ${i > at ? 'text-ink-500' : 'font-semibold'}`}>{s.name}</span>
              <span className={`text-[13px] font-medium ${i < at ? 'text-ok' : i === at ? 'text-accent-dark' : 'text-ink-500'}`}>{i < at ? 'Xong' : i === at ? 'Đang chạy' : 'Chờ'}</span>
            </li>
          ))}
        </ol>
      </section>
      <p className="text-[13px] text-ink-500">Cả bảng lệnh đi trong một lần gọi. Nếu dừng sau khi đã gửi, lượt đó vẫn được tính.</p>
    </>
  );
}
