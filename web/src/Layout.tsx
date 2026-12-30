import { skipToken, useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useMatch } from 'react-router';
import { useStatus } from './api';
import type { CompareRun } from './types';
import { Icon, TOOLS, type IconName } from './ui';

export default function Layout() {
  const { pathname } = useLocation();
  const { data: status } = useStatus();
  const compareId = useMatch('/so-sanh/:id')?.params.id;
  const { data: run } = useQuery<CompareRun>({ queryKey: ['run', compareId], queryFn: skipToken });   // trang kết quả tự tải, ở đây chỉ nghe theo
  const inCompare = !!compareId && run?.status === 'done';
  const [saved, setSaved] = useState(() => localStorage.getItem('sidebar'));
  const [narrow, setNarrow] = useState(() => matchMedia('(max-width: 1100px)').matches);
  useEffect(() => {
    const mq = matchMedia('(max-width: 1100px)');
    const on = () => setNarrow(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  // Màn kết quả so sánh cần chỗ cho hai tài liệu nên luôn bắt đầu bằng thanh bên thu gọn.
  const [openHere, setOpenHere] = useState(false);
  useEffect(() => setOpenHere(false), [inCompare]);
  const collapsed = inCompare || narrow ? !openHere : saved === 'collapsed';
  const toggle = () => {
    if (inCompare || narrow) return setOpenHere(!openHere);
    const next = collapsed ? 'open' : 'collapsed';
    localStorage.setItem('sidebar', next);
    setSaved(next);
  };

  const item = (to: string, icon: IconName, name: string) => (
    <NavLink key={to} to={to} end={to === '/'} title={collapsed ? name : undefined}
      className={({ isActive }) => `flex h-9.5 items-center gap-2.5 rounded-lg px-2.5 ${collapsed ? 'justify-center' : ''} ${isActive ? 'bg-sky-50 font-semibold text-accent-dark' : 'font-medium text-ink-700 hover:bg-panel'}`}>
      <Icon name={icon} />{collapsed ? <span className="sr-only">{name}</span> : <span className="truncate">{name}</span>}
    </NavLink>
  );
  const tool = Object.values(TOOLS).find((t) => pathname.startsWith(t.to));

  return (
    <div className="flex min-h-screen">
      <nav aria-label="Điều hướng chính" className={`sticky top-0 flex h-screen flex-none flex-col gap-0.5 overflow-y-auto border-r border-line bg-white px-3 py-3.5 ${collapsed ? 'w-16' : 'w-60'}`}>
        <div className={`flex items-center gap-2.5 pb-3.5 ${collapsed ? 'flex-col' : 'pt-0.5 pr-1 pl-2'}`}>
          <span aria-hidden="true" className="flex size-7 flex-none items-center justify-center rounded-lg bg-accent text-xs font-bold text-white">SH</span>
          {!collapsed && <span className="flex-1 text-[15px] font-semibold">Công cụ SHTT</span>}
          <button type="button" onClick={toggle} aria-expanded={!collapsed} aria-label={collapsed ? 'Mở rộng thanh bên' : 'Thu gọn thanh bên'} className="flex size-8 items-center justify-center rounded-lg text-ink-500 hover:bg-sky-50"><Icon name="sidebar" /></button>
        </div>
        {item('/', 'home', 'Trang chủ')}
        {item('/lich-su', 'history', 'Lịch sử')}
        {status?.feedback && item('/phan-hoi', 'flag', 'Phản hồi')}
        {collapsed ? <hr className="my-2 border-line" /> : <div className="px-2.5 pt-4 pb-1.5 text-xs font-semibold tracking-wide text-ink-500 uppercase">Công cụ</div>}
        {Object.values(TOOLS).map((t) => item(t.to, t.icon, t.name))}
      </nav>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex min-h-14 flex-none items-center gap-4 border-b border-line bg-white px-8">
          {tool
            ? <span className="flex items-center gap-1.5"><Link to="/" className="text-ink-500 hover:text-accent-dark">Công cụ</Link><Icon name="right" size={14} className="text-ink-500" /><span className="font-semibold">{tool.name}</span></span>
            : <span className="font-semibold">{{ '/lich-su': 'Lịch sử', '/phan-hoi': 'Phản hồi' }[pathname] ?? 'Trang chủ'}</span>}
          <span className="flex-1" />
          {status?.userName && (
            <span className="flex h-9 items-center gap-2 rounded-full border border-line-strong pr-3.5 pl-1.5 text-[13px] text-ink-700">
              <span className="flex size-6 items-center justify-center rounded-full bg-sky-50 text-accent-dark"><Icon name="user" size={14} /></span>{status.userName}
            </span>
          )}
        </header>
        <Outlet />
      </div>
    </div>
  );
}
