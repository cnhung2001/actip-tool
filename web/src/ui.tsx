import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { Link } from 'react-router';
import type { Level, RunLight, Tool, Usage } from './types';

// ---------- biểu tượng ----------
const ICONS = {
  home: <path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" />,
  history: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
  compare: <><rect x="3" y="4" width="7" height="16" rx="1.5" /><rect x="14" y="4" width="7" height="16" rx="1.5" /></>,
  lookup: <><circle cx="12" cy="12" r="9" /><path d="M9.5 16V8h3a2.5 2.5 0 0 1 0 5h-3m3 0l2.5 3" /></>,
  sidebar: <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M9 4v16" /></>,
  search: <><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></>,
  user: <><circle cx="12" cy="8" r="4" /><path d="M4 20c1.5-4 4.5-5 8-5s6.5 1 8 5" /></>,
  pin: <path d="M9 4h6l-1 6 3 3H7l3-3zM12 13v7" />,
  plus: <path d="M12 5v14M5 12h14" />,
  minus: <path d="M5 12h14" />,
  check: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  cross: <path d="M6 6l12 12M18 6L6 18" />,
  bang: <path strokeWidth={2.6} d="M12 5v9M12 18.8v.01" />,
  dash: <path d="M6 12h12" />,
  waves: <path d="M5 9.5c2.5-2.5 4.5-2.5 7 0s4.5 2.5 7 0M5 15.5c2.5-2.5 4.5-2.5 7 0s4.5 2.5 7 0" />,
  swap: <path d="M8 4v16m0 0l-3-3m3 3l3-3M16 20V4m0 0l-3 3m3-3l3 3" />,
  blank: <rect x="5" y="5" width="14" height="14" rx="2" strokeDasharray="3 3" />,
  eye: <><path d="M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6z" /><circle cx="12" cy="12" r="2.5" /></>,
  warning: <path d="M12 4l9 16H3zM12 10v4m0 3v.5" />,
  info: <><circle cx="12" cy="12" r="9" /><path d="M12 11v5m0-8.5v.5" /></>,
  left: <path d="M15 6l-6 6 6 6" />,
  right: <path d="M9 6l6 6-6 6" />,
  spinner: <path d="M12 3a9 9 0 1 0 9 9" />,
  file: <path d="M7 3h7l4 4v14H7zM14 3v4h4M10 12h5M10 16h5" />,
  upload: <path d="M12 16V5m0 0l-4 4m4-4l4 4M5 20h14" />,
  download: <path d="M12 4v11m0 0l-4-4m4 4l4-4M5 20h14" />,
  scan: <path d="M4 8V5h3M17 5h3v3M20 16v3h-3M7 19H4v-3M4 12h16" />,
  edit: <path d="M4 20h4L19 9l-4-4L4 16zM13 7l4 4" />,
  refresh: <path d="M20 12a8 8 0 1 1-2.3-5.6M20 4v5h-5" />,
  expand: <path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5" />,
  split: <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M12 4v16" /></>,
  stop: <rect x="6" y="6" width="12" height="12" rx="2" />,
  flag: <path d="M6 21V4m0 0h11l-2 4 2 4H6" />,
  trash: <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5" />,
} satisfies Record<string, ReactNode>;
export type IconName = keyof typeof ICONS;

export function Icon({ name, size = 16, className = '' }: { name: IconName; size?: number; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" fill="none" stroke="currentColor" strokeWidth={1.8}
      strokeLinecap="round" strokeLinejoin="round" className={`flex-none ${className}`}>
      {ICONS[name]}
    </svg>
  );
}

// ---------- nút ----------
type Variant = 'primary' | 'secondary' | 'text' | 'danger';
const VARIANT: Record<Variant, string> = {
  primary: 'bg-accent text-white border-accent hover:bg-accent-dark',
  secondary: 'bg-white text-accent-dark border-line-strong hover:bg-sky-50',
  text: 'bg-transparent text-accent-dark border-transparent hover:bg-sky-50',
  danger: 'bg-white text-bad border-[#E5B5B5] hover:bg-bad-bg',
};
const buttonClass = (variant: Variant, small?: boolean) =>
  `inline-flex items-center justify-center gap-2 rounded-md border font-semibold whitespace-nowrap ${small ? 'h-8 px-3 text-[13px]' : 'h-10 px-4 text-sm'} ${VARIANT[variant]}`;

export function Button({ variant = 'secondary', small, icon, className = '', children, ...rest }:
  ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; small?: boolean; icon?: IconName }) {
  const off = rest.disabled ? 'bg-[#E6EEF2]! text-[#556A77]! border-[#E6EEF2]! cursor-not-allowed' : '';
  return <button type="button" {...rest} className={`${buttonClass(variant, small)} ${off} ${className}`}>{icon && <Icon name={icon} />}{children}</button>;
}
export function LinkButton({ to, variant = 'secondary', small, icon, children }: { to: string; variant?: Variant; small?: boolean; icon?: IconName; children: ReactNode }) {
  return <Link to={to} className={buttonClass(variant, small)}>{icon && <Icon name={icon} />}{children}</Link>;
}
export const Kbd = ({ children }: { children: ReactNode }) => (
  <kbd className="inline-flex h-5 min-w-5 items-center justify-center rounded border border-b-2 border-line-strong bg-panel px-1.25 font-sans text-[11px] leading-none font-semibold text-ink-700">{children}</kbd>
);

// ---------- mức kết quả ----------
export const LEVELS: Record<Level, { label: string; short: string; icon: IconName; chip: string; line: string; fill: string; mark: string }> = {
  mismatch: { label: 'Lệch', short: 'lệch', icon: 'cross', chip: 'bg-bad-bg text-bad', line: '#D32F2F', fill: 'rgba(211,47,47,.16)', mark: '#F8B4B4' },
  review: { label: 'Cần xem lại', short: 'cần xem lại', icon: 'bang', chip: 'bg-warn-bg text-warn', line: '#D97706', fill: 'rgba(217,119,6,.16)', mark: '#FBD38D' },
  not_found: { label: 'Không thấy', short: 'không thấy', icon: 'dash', chip: 'bg-mute-bg text-mute', line: '#7A8A95', fill: 'rgba(122,138,149,.12)', mark: '#D5DDE2' },
  empty: { label: 'Bỏ trống', short: 'bỏ trống', icon: 'blank', chip: 'bg-white text-mute border border-dashed border-[#7A8A95]', line: '#7A8A95', fill: 'transparent', mark: '#D5DDE2' },
  visual: { label: 'So bằng mắt', short: 'so bằng mắt', icon: 'eye', chip: 'bg-sky-50 text-accent-dark', line: '#0A76A0', fill: 'rgba(10,118,160,.10)', mark: '#B4E9FD' },
  format: { label: 'Khớp, khác hình thức', short: 'khác hình thức', icon: 'waves', chip: 'bg-info-bg text-info', line: '#3B66E0', fill: 'rgba(59,102,224,.08)', mark: '#C9D6FB' },
  reordered: { label: 'Khớp, khác thứ tự', short: 'khác thứ tự', icon: 'swap', chip: 'bg-info-bg text-info', line: '#3B66E0', fill: 'rgba(59,102,224,.08)', mark: '#C9D6FB' },
  exact: { label: 'Khớp', short: 'khớp', icon: 'check', chip: 'bg-ok-bg text-ok', line: '#1F9D55', fill: 'rgba(31,157,85,.07)', mark: '#BFE8CE' },
};
export const LEVEL_ORDER = Object.keys(LEVELS) as Level[];

export function LevelChip({ level, count }: { level: Level; count?: number }) {
  const l = LEVELS[level];
  return (
    <span className={`inline-flex h-5.5 items-center gap-1 rounded-full px-2 text-xs font-semibold whitespace-nowrap ${l.chip}`}>
      <Icon name={l.icon} size={12} />{count === undefined ? l.label : `${count} ${l.short}`}
    </span>
  );
}
export function NumberBadge({ n, level, size = 22 }: { n: number; level: Level; size?: number }) {
  const l = LEVELS[level];
  return (
    <span aria-hidden="true" style={{ height: size, minWidth: size, borderColor: l.line, borderStyle: level === 'empty' ? 'dashed' : 'solid' }}
      className={`inline-flex flex-none items-center justify-center rounded-full border-[1.5px] px-1 text-xs leading-none font-bold ${l.chip}`}>{n}</span>
  );
}

// ---------- công cụ, lần chạy ----------
export const TOOLS: Record<Tool, { name: string; icon: IconName; to: string; blurb: string; lede: string }> = {
  compare: { name: 'So sánh tài liệu', icon: 'compare', to: '/so-sanh', blurb: 'Đối chiếu hai file, báo từng mục khớp hay lệch.', lede: 'Đối chiếu file cần kiểm tra với file đối chiếu và chỉ ra từng mục khớp hay lệch.' },
  lookup: { name: 'Tra cứu nhãn hiệu', icon: 'lookup', to: '/tra-cuu', blurb: 'Lập bảng lệnh, chạy tra cứu, xuất Excel và báo cáo.', lede: 'Lập bảng lệnh từ nhãn hiệu, nhóm Nice và hàng hoá/dịch vụ, rồi chạy tra cứu.' },
};
export const runLink = (r: RunLight) => (r.tool === 'lookup' && r.status === 'error' ? `/tra-cuu?tu=${r.id}` : r.status === 'error' ? '/so-sanh' : `${TOOLS[r.tool].to}/${r.id}`);

export function Outcome({ run }: { run: RunLight }) {
  const s = run.summary || {};
  if (run.status === 'error') return <span className="flex items-center gap-1.5 font-medium text-bad"><Icon name="warning" size={14} /><span className="line-clamp-2">{s.quota ? 'Hết lượt tra cứu' : run.error}</span></span>;
  if (run.status !== 'done') return <span className="text-ink-500">—</span>;
  if (run.tool === 'lookup') return <>{s.inScope ? `${s.inScope} kết quả` : 'Không có kết quả'} · {s.commands} dòng lệnh</>;
  const matched = (s.exact || 0) + (s.format || 0) + (s.reordered || 0);
  return (
    <span className="flex flex-wrap gap-1.5">
      {matched > 0 && <LevelChip level="exact" count={matched} />}
      {(['mismatch', 'review', 'not_found'] as Level[]).map((l) => s[l] > 0 && <LevelChip key={l} level={l} count={s[l]} />)}
      {!matched && !s.mismatch && !s.review && !s.not_found && <span className="text-ink-500">Không có mục nào để so</span>}
    </span>
  );
}

// ---------- khung trang công cụ ----------
export const PageBody = ({ children }: { children: ReactNode }) => <main className="flex w-full max-w-[1120px] flex-col gap-5 px-8 pt-7 pb-10">{children}</main>;

export function Steps({ at }: { at: 1 | 2 | 3 }) {
  return (
    <ol className="flex flex-[1_1_360px] flex-wrap items-center gap-2.5 text-[13px]">
      {['Nhập liệu', 'Đang xử lý', 'Kết quả'].map((name, i) => {
        const n = i + 1;
        const look = n < at ? 'bg-sky-100 text-accent-dark' : n === at ? 'bg-accent text-white' : 'border border-line-strong text-ink-500';
        return (
          <li key={name} aria-current={n === at ? 'step' : undefined} className="flex items-center gap-2">
            {i > 0 && <span aria-hidden="true" className="mr-0.5 h-px w-7 bg-line-strong" />}
            <span aria-hidden="true" className={`flex size-6 items-center justify-center rounded-full text-xs font-bold ${look}`}>{n < at ? <Icon name="check" size={14} /> : n}</span>
            <span className={n === at ? 'font-semibold' : n < at ? 'font-medium text-ink-700' : 'text-ink-500'}>{name}</span>
          </li>
        );
      })}
    </ol>
  );
}

export function UsageMeter({ usage }: { usage?: Usage }) {
  if (!usage) return null;
  const bar = (left: number, limit: number, unit: string) => {
    const share = limit ? left / limit : 0;
    const tone = left === 0 ? 'text-bad' : share <= 0.2 ? 'text-warn' : '';
    return (
      <span className="flex min-w-30 flex-col gap-1.25">
        <span className="text-[13px] text-ink-700"><strong className={`text-[15px] ${tone || 'text-ink'}`}>{left}</strong>/{limit} {unit}</span>
        <Progress value={share} color={left === 0 ? '#A61B1B' : share <= 0.2 ? '#D97706' : undefined} />
      </span>
    );
  };
  return (
    <div className="card flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2.5">
      <span className="text-xs font-semibold text-ink-500">Lượt còn lại</span>
      {bar(usage.leftToday, usage.dailyLimit, 'hôm nay')}
      {bar(usage.leftMonth, usage.monthlyLimit, 'tháng này')}
    </div>
  );
}

export const Progress = ({ value, color = '#0A76A0' }: { value: number; color?: string }) => (
  <span aria-hidden="true" className="block h-1.5 overflow-hidden rounded-full bg-track"><span className="block h-full rounded-full transition-[width]" style={{ width: `${Math.round(Math.min(1, Math.max(0, value)) * 100)}%`, background: color }} /></span>
);

const NOTICE = {
  info: { icon: 'info', box: 'bg-sky-50 border-line-strong', text: 'text-accent-dark' },
  ok: { icon: 'check', box: 'bg-ok-bg border-[#B5E3C6]', text: 'text-ok' },
  warn: { icon: 'warning', box: 'bg-warn-bg border-[#F3D3A1]', text: 'text-warn' },
  error: { icon: 'warning', box: 'bg-bad-bg border-[#F2BDBD]', text: 'text-bad' },
} as const;
export function Notice({ kind = 'info', title, children, action }: { kind?: keyof typeof NOTICE; title?: string; children?: ReactNode; action?: ReactNode }) {
  const n = NOTICE[kind];
  return (
    <div role={kind === 'error' ? 'alert' : 'status'} className={`flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border px-3.5 py-2.5 text-[13px] ${n.box}`}>
      <Icon name={n.icon} className={n.text} />
      <span className="flex-[1_1_240px] whitespace-pre-line">{title && <span className={`font-semibold ${n.text}`}>{title} </span>}{children}</span>
      {action}
    </div>
  );
}

export function Empty({ icon, title, children, action }: { icon: IconName; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 px-6 py-12 text-center">
      <span className="flex size-11 items-center justify-center rounded-[10px] bg-sky-50 text-accent-dark"><Icon name={icon} size={24} /></span>
      <h2 className="text-[15px] font-semibold">{title}</h2>
      {children && <p className="max-w-md text-[13px] text-ink-500">{children}</p>}
      {action && <div className="mt-2 flex gap-2">{action}</div>}
    </div>
  );
}

export function Skeleton({ rows = 4, label }: { rows?: number; label: string }) {
  return (
    <div role="status" aria-label={label} className="flex flex-col gap-4 p-5">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex gap-4">{[24, 18, 30, 16].map((w) => <span key={w} className="h-3 animate-pulse rounded-md bg-track" style={{ width: `${w}%` }} />)}</div>
      ))}
    </div>
  );
}

export function Pager({ page, size, total, unit, onPage }: { page: number; size: number; total: number; unit: string; onPage: (p: number) => void }) {
  const last = Math.max(1, Math.ceil(total / size));
  return (
    <div className="flex items-center gap-2 border-t border-line bg-panel px-5 py-2.5 text-[13px] text-ink-700">
      <span className="flex-1">{total ? `${(page - 1) * size + 1}–${Math.min(total, page * size)} trong ${total} ${unit}` : `0 ${unit}`}</span>
      <Button small aria-label="Trang trước" disabled={page <= 1} onClick={() => onPage(page - 1)}><Icon name="left" /></Button>
      <span>{page}/{last}</span>
      <Button small aria-label="Trang sau" disabled={page >= last} onClick={() => onPage(page + 1)}><Icon name="right" /></Button>
    </div>
  );
}

// ---------- thời gian ----------
const two = (n: number) => String(n).padStart(2, '0');
export function when(iso: string) {
  const d = new Date(iso);
  const time = `${two(d.getHours())}:${two(d.getMinutes())}`;
  const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(iso).setHours(0, 0, 0, 0)) / 86_400_000);
  if (days === 0) return `Hôm nay, ${time}`;
  if (days === 1) return `Hôm qua, ${time}`;
  return `${two(d.getDate())}/${two(d.getMonth() + 1)}${d.getFullYear() === new Date().getFullYear() ? '' : `/${d.getFullYear()}`}, ${time}`;
}
