import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { get, useStatus } from './api';
import type { RunList, Tool } from './types';
import { Button, Empty, Icon, LinkButton, Notice, runLink, Outcome, Skeleton, TOOLS, when } from './ui';

const plain = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase();
const readPins = (): Tool[] => {
  try { return JSON.parse(localStorage.getItem('pins') || '') as Tool[]; } catch { return ['lookup', 'compare']; }
};

export default function Home() {
  const { data: status } = useStatus();
  const recent = useQuery({ queryKey: ['runs', 'recent'], queryFn: () => get<RunList>('/runs?size=5') });
  const [search, setSearch] = useState('');
  const [pins, setPins] = useState(readPins);
  const toggle = (t: Tool) => {
    const next = pins.includes(t) ? pins.filter((p) => p !== t) : [...pins, t];
    localStorage.setItem('pins', JSON.stringify(next));
    setPins(next);
  };
  const lastCompare = recent.data?.runs.find((r) => r.tool === 'compare');
  const detail = (t: Tool) => (t === 'lookup'
    ? status && `Còn ${status.usage.leftToday}/${status.usage.dailyLimit} lượt hôm nay`
    : lastCompare ? `Gần nhất: ${when(lastCompare.created_at).toLowerCase()}` : 'Chưa chạy lần nào gần đây');

  const q = plain(search.trim());
  const tools = (Object.keys(TOOLS) as Tool[]).filter((t) => plain(`${TOOLS[t].name} ${TOOLS[t].blurb}`).includes(q));

  return (
    <main className="flex w-full max-w-[1120px] flex-col gap-7 px-8 pt-7 pb-10">
      <div className="flex flex-wrap items-end gap-x-6 gap-y-4">
        <div className="flex-[1_1_320px]">
          <h1 className="text-2xl leading-[1.3] font-semibold">Công cụ nghiệp vụ</h1>
          <p className="text-ink-500">Chọn một công cụ để bắt đầu lần chạy mới, hoặc mở lại kết quả cũ.</p>
        </div>
        <label className="field flex max-w-100 flex-[1_1_320px] items-center gap-2 text-ink-500"><Icon name="search" />
          <input type="search" aria-label="Tìm công cụ" placeholder="Tìm công cụ theo tên hoặc việc cần làm" value={search} onChange={(e) => setSearch(e.target.value)} className="min-w-0 flex-1 text-ink outline-0" />
        </label>
      </div>

      {pins.length > 0 && !q && (
        <section className="flex flex-col gap-2.5">
          <h2 className="flex items-center gap-1.5 text-[13px] font-semibold text-ink-700"><Icon name="pin" size={14} />Đã ghim</h2>
          <div className="flex flex-wrap gap-3">
            {pins.map((t) => (
              <Link key={t} to={TOOLS[t].to} className="card flex flex-[0_1_300px] items-center gap-3 py-2.5 pr-3.5 pl-2.5 hover:border-line-strong">
                <span className="flex size-9 items-center justify-center rounded-lg bg-sky-50 text-accent-dark"><Icon name={TOOLS[t].icon} size={20} /></span>
                <span className="flex min-w-0 flex-1 flex-col"><span className="font-semibold">{TOOLS[t].name}</span><span className="hint">{detail(t)}</span></span>
                <Icon name="right" />
              </Link>
            ))}
          </div>
        </section>
      )}

      <section className="flex flex-col gap-2.5">
        <div className="flex items-baseline gap-2"><h2 className="text-base font-semibold">Tất cả công cụ</h2><span className="text-[13px] text-ink-500">{Object.keys(TOOLS).length} sẵn sàng · 2 sắp có</span></div>
        {tools.length === 0
          ? <div className="card"><Empty icon="search" title={`Không có công cụ nào khớp “${search.trim()}”`} action={<Button onClick={() => setSearch('')}>Xoá tìm kiếm</Button>}>Thử từ khác hoặc xem toàn bộ công cụ.</Empty></div>
          : (
            <div className="grid grid-cols-[repeat(auto-fit,minmax(min(220px,100%),1fr))] gap-4">
              {tools.map((t) => (
                <article key={t} className="card flex max-w-md flex-col gap-2.5 p-4">
                  <div className="flex items-center justify-between">
                    <span className="flex size-9 items-center justify-center rounded-lg bg-sky-50 text-accent-dark"><Icon name={TOOLS[t].icon} size={20} /></span>
                    <span className="inline-flex h-5.5 items-center gap-1.5 rounded-full bg-ok-bg px-2 text-xs font-semibold text-ok"><span className="size-1.5 rounded-full bg-[#1F9D55]" />Sẵn sàng</span>
                  </div>
                  <h3 className="text-[15px] font-semibold">{TOOLS[t].name}</h3>
                  <p className="min-h-10 text-[13px] text-ink-500">{TOOLS[t].blurb}</p>
                  <div className="flex items-center justify-between">
                    <LinkButton small variant="primary" to={TOOLS[t].to}>Mở công cụ</LinkButton>
                    <button type="button" onClick={() => toggle(t)} aria-pressed={pins.includes(t)} aria-label={`${pins.includes(t) ? 'Bỏ ghim' : 'Ghim'} ${TOOLS[t].name}`}
                      className={`flex size-8 items-center justify-center rounded-md ${pins.includes(t) ? 'bg-sky-50 text-accent-dark' : 'text-ink-500 hover:bg-sky-50'}`}><Icon name="pin" className={pins.includes(t) ? 'fill-current' : ''} /></button>
                  </div>
                </article>
              ))}
              {!q && [1, 2].map((n) => (
                <article key={n} className="flex flex-col gap-2.5 rounded-[10px] border border-dashed border-line-strong bg-panel p-4">
                  <div className="flex items-center justify-between">
                    <span className="flex size-9 items-center justify-center rounded-lg bg-mute-bg text-mute"><Icon name="plus" size={20} /></span>
                    <span className="inline-flex h-5.5 items-center rounded-full bg-mute-bg px-2 text-xs font-semibold text-mute">Sắp có</span>
                  </div>
                  <h3 className="text-[15px] font-semibold text-ink-700">Công cụ mới</h3>
                  <p className="min-h-10 text-[13px] text-ink-500">Đang chuẩn bị. Sẽ mở khi sẵn sàng.</p>
                  <div className="flex h-8 items-center text-[13px] text-ink-500">Chưa mở</div>
                </article>
              ))}
            </div>
          )}
      </section>

      <section className="flex flex-col gap-2.5">
        <div className="flex items-baseline gap-2"><h2 className="text-base font-semibold">Gần đây</h2><span className="flex-1 text-[13px] text-ink-500">5 lần chạy mới nhất</span><Link to="/lich-su" className="link text-[13px]">Xem toàn bộ lịch sử</Link></div>
        {recent.error ? <Notice kind="error" title="Không tải được lịch sử." action={<Button small onClick={() => recent.refetch()}>Thử lại</Button>}>{recent.error.message}</Notice> : (
          <div className="card overflow-x-auto">
            {!recent.data ? <Skeleton label="Đang tải lịch sử" /> : recent.data.runs.length === 0
              ? <Empty icon="history" title="Chưa có lần chạy nào">Mở một công cụ để bắt đầu. Các lần chạy sẽ hiện ở mục “Gần đây”.</Empty>
              : (
                <table className="table min-w-200">
                  <thead><tr><th className="w-[19%]">Công cụ</th><th className="w-[31%]">Nội dung</th><th className="w-[26%]">Kết quả</th><th className="w-[14%]">Thời gian</th><th className="w-[10%] text-right!">Thao tác</th></tr></thead>
                  <tbody>
                    {recent.data.runs.map((r) => (
                      <tr key={r.id}>
                        <th scope="row">{TOOLS[r.tool].name}</th><td className="wrap-anywhere">{r.title}</td><td><Outcome run={r} /></td>
                        <td className="text-ink-500">{when(r.created_at)}</td>
                        <td className="text-right!"><Link to={runLink(r)} className="link">{r.status === 'error' ? 'Chạy lại' : 'Mở lại'}</Link></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
          </div>
        )}
      </section>
    </main>
  );
}
