import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router';
import { get, send } from './api';
import { KINDS } from './Feedback';
import type { Feedback } from './types';
import { Button, Empty, Icon, LevelChip, Notice, PageBody, Skeleton, TOOLS, when } from './ui';

export default function FeedbackList() {
  const client = useQueryClient();
  const list = useQuery({ queryKey: ['feedback'], queryFn: () => get<Feedback[]>('/feedback') });
  const change = useMutation({
    mutationFn: ({ id, done }: { id: string; done?: boolean }) => (done === undefined ? send('DELETE', `/feedback/${id}`) : send('PUT', `/feedback/${id}`, { done })),
    onSettled: () => client.invalidateQueries({ queryKey: ['feedback'] }),
  });
  const error = list.error || change.error;
  return (
    <PageBody>
      <div><h1 className="text-2xl leading-[1.3] font-semibold">Phản hồi</h1><p className="text-ink-500">Các lỗi đã báo ở từng công cụ, chỉ lưu trên máy này.</p></div>
      {error && <Notice kind="error">{error.message}</Notice>}
      {!list.data ? !list.error && <div className="card"><Skeleton label="Đang tải phản hồi" /></div> : !list.data.length
        ? <div className="card"><Empty icon="flag" title="Chưa có phản hồi nào">Bấm “Báo lỗi” ở một công cụ khi thấy kết quả sai hoặc gặp lỗi.</Empty></div>
        : (
          <ul className="flex flex-col gap-3">
            {list.data.map((f) => (
              <li key={f.id} className={`card flex flex-col gap-2 px-5 py-4 ${f.done ? 'opacity-70' : ''}`}>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[13px]">
                  <Icon name={TOOLS[f.tool].icon} /><strong>{TOOLS[f.tool].name}</strong><span className="text-ink-700">{KINDS[f.kind]}</span><span className="flex-1 text-ink-500">{when(f.created_at)}</span>
                  <label className="flex items-center gap-1.5"><input type="checkbox" checked={f.done} onChange={(e) => change.mutate({ id: f.id, done: e.target.checked })} />Đã xử lý</label>
                  <Button small variant="danger" icon="trash" onClick={() => confirm('Xoá phản hồi này? Không khôi phục được.') && change.mutate({ id: f.id })}>Xoá</Button>
                </div>
                <p className="wrap-anywhere whitespace-pre-wrap">{f.message}</p>
                {!!f.context?.items.length && (
                  <ul className="flex flex-col divide-y divide-line-soft rounded-lg border border-line bg-panel px-3.5 text-[13px] wrap-anywhere">
                    {f.context.items.map((x, i) => (
                      <li key={i} className="py-2.5">
                        <div className="mb-1 flex flex-wrap items-center gap-2"><strong>{x.title}</strong>{x.level && <LevelChip level={x.level} />}</div>
                        {x.level ? x.lines.map(([label, v]) => <div key={label} className="line-clamp-3"><span className="text-ink-500">{label}:</span> {v}</div>)
                          : <div className="text-ink-700">{x.lines.map(([label, v]) => `${label}: ${v}`).join(' · ')}</div>}
                      </li>
                    ))}
                  </ul>
                )}
                {f.context?.error && <p className="text-[13px] text-bad">{f.context.error}</p>}
                {f.run_id && <Link to={`${TOOLS[f.tool].to}/${f.run_id}`} className="link text-[13px] wrap-anywhere">Mở lần chạy: {f.run_title}</Link>}
              </li>
            ))}
          </ul>
        )}
    </PageBody>
  );
}
