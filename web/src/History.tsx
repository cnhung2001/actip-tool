import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { get, send } from './api';
import type { RunLight, RunList, RunStatus } from './types';
import { Button, Empty, Icon, LinkButton, Notice, Outcome, PageBody, Pager, runLink, Skeleton, TOOLS, when, type IconName } from './ui';

const SIZE = 10;
const STATUS: Record<RunStatus, { text: string; icon: IconName; tone: string }> = {
  queued: { text: 'Đang chờ', icon: 'history', tone: 'text-ink-500' },
  running: { text: 'Đang chạy', icon: 'spinner', tone: 'text-accent-dark' },
  done: { text: 'Hoàn tất', icon: 'check', tone: 'text-ink-700' },
  error: { text: 'Lỗi', icon: 'warning', tone: 'text-bad' },
  stopped: { text: 'Đã dừng', icon: 'stop', tone: 'text-ink-500' },
};
/** Mốc 0 giờ (giờ máy) của ngày yyyy-mm-dd, cộng thêm số ngày. */
const dayStart = (day: string, plus = 0) => {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d + plus).toISOString();
};

export default function History() {
  const [params, setParams] = useSearchParams();
  const client = useQueryClient();
  const [doomed, setDoomed] = useState<RunLight | null>(null);
  const [error, setError] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const value = (k: string) => params.get(k) || '';
  const page = Number(value('page')) || 1;
  const set = (k: string, v: string) => setParams((prev) => {
    const next = new URLSearchParams(prev);
    if (v) next.set(k, v); else next.delete(k);
    if (k !== 'page') next.delete('page');
    return next;
  }, { replace: true });
  const filtered = ['tool', 'from', 'to', 'outcome'].some((k) => value(k));

  const query = new URLSearchParams({ page: String(page), size: String(SIZE) });
  if (value('tool')) query.set('tool', value('tool'));
  if (value('outcome')) query.set('outcome', value('outcome'));
  if (value('from')) query.set('from', dayStart(value('from')));
  if (value('to')) query.set('to', dayStart(value('to'), 1));
  const list = useQuery({
    queryKey: ['runs', query.toString()], queryFn: () => get<RunList>(`/runs?${query}`), placeholderData: keepPreviousData,
    refetchInterval: (q) => (q.state.data?.runs.some((r) => r.status === 'running' || r.status === 'queued') ? 2000 : false),
  });

  const remove = async () => {
    dialog.current?.close();
    if (!doomed) return;
    try {
      await send('DELETE', `/runs/${doomed.id}`);
      setError('');
      if (list.data?.runs.length === 1 && page > 1) set('page', String(page - 1));
    } catch (e) { setError((e as Error).message); }
    client.invalidateQueries({ queryKey: ['runs'] });
  };
  const select = 'field w-auto! max-w-full';

  return (
    <PageBody>
      <div><h1 className="text-2xl leading-[1.3] font-semibold">Lịch sử</h1><p className="text-ink-500">Mọi lần chạy của mọi công cụ. Mở lại kết quả cũ không tốn lượt tra cứu.</p></div>
      <div className="flex flex-wrap items-center gap-2.5 text-[13px]">
        <select aria-label="Công cụ" className={select} value={value('tool')} onChange={(e) => set('tool', e.target.value)}>
          <option value="">Tất cả công cụ</option><option value="compare">So sánh tài liệu</option><option value="lookup">Tra cứu nhãn hiệu</option>
        </select>
        <span className="flex items-center gap-1.5">
          <input type="date" aria-label="Từ ngày" className={select} value={value('from')} max={value('to') || undefined} onChange={(e) => set('from', e.target.value)} />–
          <input type="date" aria-label="Đến ngày" className={select} value={value('to')} min={value('from') || undefined} onChange={(e) => set('to', e.target.value)} />
        </span>
        <select aria-label="Kết quả" className={select} value={value('outcome')} onChange={(e) => set('outcome', e.target.value)}>
          <option value="">Tất cả kết quả</option><option value="mismatch">Có mục lệch</option><option value="review">Có mục cần xem lại</option>
          <option value="match">Khớp toàn bộ</option><option value="none">Không có kết quả</option><option value="error">Lỗi khi chạy</option>
        </select>
        {filtered && <Button variant="text" onClick={() => setParams({}, { replace: true })}>Xoá bộ lọc</Button>}
      </div>
      {error && <Notice kind="error">{error}</Notice>}
      {list.error ? <Notice kind="error" title="Không tải được lịch sử." action={<Button small onClick={() => list.refetch()}>Thử lại</Button>}>Các kết quả cũ vẫn được lưu. {list.error.message}</Notice> : (
        <div className="card overflow-hidden">
          {!list.data ? <Skeleton rows={6} label="Đang tải lịch sử" /> : list.data.total === 0
            ? (list.data.any && filtered
              ? <Empty icon="search" title="Không có lần chạy nào khớp bộ lọc" action={<Button onClick={() => setParams({}, { replace: true })}>Xoá bộ lọc</Button>}>Thử nới khoảng ngày hoặc bỏ bớt điều kiện.</Empty>
              : <Empty icon="history" title="Chưa có lần chạy nào" action={<LinkButton to="/">Về trang chủ</LinkButton>}>Khi bạn chạy một công cụ, lần chạy sẽ được lưu ở đây.</Empty>)
            : (
              <>
                <div className="overflow-x-auto">
                  <table className="table min-w-225">
                    <thead><tr><th>Thời gian</th><th>Công cụ</th><th>Nội dung</th><th>Kết quả</th><th>Trạng thái</th><th className="text-right!">Thao tác</th></tr></thead>
                    <tbody>
                      {list.data.runs.map((r) => {
                        const s = STATUS[r.status];
                        return (
                          <tr key={r.id}>
                            <td className="whitespace-nowrap text-ink-500">{when(r.created_at)}</td>
                            <th scope="row" className="whitespace-nowrap">{TOOLS[r.tool].name}</th>
                            <td className="wrap-anywhere">{r.title}</td>
                            <td><Outcome run={r} /></td>
                            <td><span className={`inline-flex items-center gap-1.5 font-medium whitespace-nowrap ${s.tone}`}><Icon name={s.icon} size={14} className={r.status === 'running' ? 'animate-spin' : ''} />{s.text}</span></td>
                            <td><span className="flex items-center justify-end gap-2 whitespace-nowrap">
                              <Link to={runLink(r)} className="link">{r.status === 'error' ? 'Chạy lại' : 'Mở lại'}</Link>
                              <button type="button" aria-label={`Xoá ${r.title}`} title="Xoá" onClick={() => { setDoomed(r); dialog.current?.showModal(); }} className="flex size-8 items-center justify-center rounded-md text-ink-500 hover:bg-bad-bg hover:text-bad"><Icon name="trash" /></button>
                            </span></td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <Pager page={page} size={SIZE} total={list.data.total} unit="lần chạy" onPage={(p) => set('page', String(p))} />
              </>
            )}
        </div>
      )}
      <dialog ref={dialog} aria-labelledby="del-title" className="m-auto w-110 max-w-[90vw] rounded-[10px] border border-line p-6 backdrop:bg-ink/40">
        <h2 id="del-title" className="text-base font-semibold">Xoá lần chạy này?</h2>
        <p className="mt-2 text-[13px] wrap-anywhere text-ink-700">“{doomed?.title}” cùng kết quả, ảnh trang và ghi chú sẽ bị xoá khỏi máy này. Không khôi phục được.</p>
        <div className="mt-5 flex justify-end gap-2"><Button onClick={() => dialog.current?.close()}>Huỷ</Button><Button variant="danger" onClick={remove}>Xoá</Button></div>
      </dialog>
    </PageBody>
  );
}
