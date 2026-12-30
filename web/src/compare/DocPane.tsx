import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { Item } from '../types';
import { Icon, LEVELS, NumberBadge } from '../ui';
import { isProblem, locate, placesOf, SIDE_NAME, type Data, type Side } from './marks';

interface Props { runId: string; name: string; side: Side; data: Data; selected: number; visible: Set<number>; onSelect: (i: number) => void }

/** Một tài liệu: cột trang nhỏ, trang đang xem và khung đánh số trên từng mục. */
export function DocPane(props: Props) {
  const { runId, name, side, data, selected, visible, onSelect } = props;
  const pages = side === 1 ? data.pages_1 : data.pages_2;
  const item = data.items[selected];
  const target = item && placesOf(item, side)[0];
  const [number, setNumber] = useState(target?.page ?? pages[0]?.number);
  const [zoom, setZoom] = useState(1);
  const [ready, setReady] = useState(0);
  const view = useRef<HTMLDivElement>(null);
  const page = pages.find((p) => p.number === number) ?? pages[0];
  const isText = page && !page.image;

  useEffect(() => {
    if (!target) return;
    setNumber(target.page);
    if (target.bbox) setZoom(Math.min(2.5, Math.max(1, 0.85 / (target.bbox[2] - target.bbox[0]))));
  }, [selected]);                                                 // eslint-disable-line react-hooks/exhaustive-deps

  // Đưa mục đang chọn vào giữa khung nhìn, sau khi ảnh trang đã có kích thước.
  useLayoutEffect(() => {
    const el = view.current;
    if (!el || !target || target.page !== page?.number) return;
    if (isText) return void el.querySelector('[data-selected]')?.scrollIntoView({ block: 'center' });
    if (!target.bbox) return;
    const [x0, y0, x1, y1] = target.bbox;
    el.scrollTo({ left: ((x0 + x1) / 2) * el.scrollWidth - el.clientWidth / 2, top: ((y0 + y1) / 2) * el.scrollHeight - el.clientHeight / 2 });
  }, [selected, zoom, page?.number, ready]);                      // eslint-disable-line react-hooks/exhaustive-deps

  const here = data.items.map((it, i) => ({ it, i, places: placesOf(it, side).filter((p) => p.page === page?.number) })).filter((x) => x.places.length && (visible.has(x.i) || x.i === selected));
  const troubles = (n: number) => data.items.filter((it) => isProblem(it) && placesOf(it, side).some((p) => p.page === n)).length;
  const tool = 'flex size-6 flex-none items-center justify-center rounded-md border border-line bg-white text-ink-700 hover:bg-sky-50 disabled:opacity-40';
  const at = pages.indexOf(page);

  return (
    <section aria-label={SIDE_NAME[side]} className="card flex min-h-0 min-w-0 flex-[1_1_0] flex-col overflow-hidden">
      <div className="flex min-h-10 items-center gap-1.5 border-b border-line pr-2 pl-2.5 text-xs">
        <span className="min-w-0 truncate rounded-md bg-sky-100 px-2 py-0.5 font-bold text-accent-dark min-[1101px]:flex-none">{SIDE_NAME[side]}</span>
        <span className="min-w-0 flex-1 truncate text-ink-700 max-[1100px]:hidden" title={name}>{name}</span>
        {!isText && page && (
          <>
            <span className="min-[1101px]:hidden min-w-0 flex-1" />
            <button type="button" className={tool} aria-label="Trang trước" disabled={at <= 0} onClick={() => setNumber(pages[at - 1].number)}><Icon name="left" size={14} /></button>
            <span className="flex-none font-semibold text-ink-700">Trang {page.number}/{pages.at(-1)!.number}</span>
            <button type="button" className={tool} aria-label="Trang sau" disabled={at >= pages.length - 1} onClick={() => setNumber(pages[at + 1].number)}><Icon name="right" size={14} /></button>
            <button type="button" className={tool} aria-label="Thu nhỏ" disabled={zoom <= 0.5} onClick={() => setZoom((z) => Math.max(0.5, z / 1.25))}><Icon name="minus" size={14} /></button>
            <button type="button" className={tool} aria-label="Phóng to" disabled={zoom >= 4} onClick={() => setZoom((z) => Math.min(4, z * 1.25))}><Icon name="plus" size={14} /></button>
          </>
        )}
      </div>
      <div className="flex min-h-0 flex-1">
        {!isText && pages.length > 1 && (
          <div className="thumbs flex w-14 flex-none flex-col items-center gap-2 overflow-y-auto border-r border-line-soft bg-panel py-2.5">
            {pages.map((p) => {
              const n = troubles(p.number);
              const on = p === page;
              return (
                <button key={p.number} type="button" onClick={() => setNumber(p.number)} aria-current={on} aria-label={`Trang ${p.number}${n ? `, ${n} mục cần chú ý` : ''}`} className={`relative flex flex-none flex-col items-center gap-0.5 text-[11px] font-semibold ${on ? 'text-accent-dark' : 'text-ink-500'}`}>
                  <img src={`/api/runs/${runId}/pages/${p.image}`} alt="" loading="lazy" className={`h-12 w-9 rounded-[3px] bg-white object-cover object-top ${on ? 'border-2 border-accent' : 'border border-line-strong'}`} />
                  {p.number}
                  {n > 0 && <span className="absolute -top-1 -right-1.5 flex size-4 items-center justify-center rounded-full bg-[#D97706] text-[10px] font-bold text-white">{n}</span>}
                </button>
              );
            })}
          </div>
        )}
        <div ref={view} tabIndex={0} aria-label={`Trang ${page?.number ?? ''} của ${SIDE_NAME[side].toLowerCase()}`} className="min-w-0 flex-1 overflow-auto bg-[#E9F1F5]">
          {!page ? <p className="p-4 text-[13px] text-ink-500">Không có trang nào để xem.</p>
            : isText ? <TextPage text={page.text || ''} {...{ side, here, selected, onSelect }} />
              : (
                <div className="relative mx-auto" style={{ width: `${zoom * 100}%` }}>
                  <img key={page.image} src={`/api/runs/${runId}/pages/${page.image}`} alt={`Trang ${page.number}`} onLoad={() => setReady((n) => n + 1)} className="block w-full bg-white" />
                  {here.flatMap(({ it, i, places }) => places.filter((p) => p.bbox).map((p, k) => {
                    const [x0, y0, x1, y1] = p.bbox!;
                    const l = LEVELS[it.status];
                    const on = i === selected;
                    return (
                      <button key={`${i}-${k}`} type="button" onClick={() => onSelect(i)} aria-label={`Mục ${i + 1}: ${it.key}, ${l.label}`} aria-pressed={on}
                        style={{ left: `${x0 * 100}%`, top: `${y0 * 100}%`, width: `${(x1 - x0) * 100}%`, height: `${(y1 - y0) * 100}%`, borderColor: l.line, background: on ? l.fill : 'transparent', borderStyle: ['not_found', 'empty'].includes(it.status) ? 'dashed' : 'solid', borderWidth: on ? 2.5 : 1.5, zIndex: on ? 2 : 1, boxShadow: on ? '0 0 0 3px rgba(255,255,255,.85)' : undefined }}
                        className="absolute rounded-[3px]">
                        <span className="absolute top-1/2 right-full mr-1 flex -translate-y-1/2"><NumberBadge n={i + 1} level={it.status} size={on ? 22 : 18} /></span>
                      </button>
                    );
                  }))}
                </div>
              )}
        </div>
      </div>
    </section>
  );
}

function TextPage({ text, side, here, selected, onSelect }: { text: string; side: Side; here: { it: Item; i: number; places: { start: number; end: number }[] }[]; selected: number; onSelect: (i: number) => void }) {
  const chars = Array.from(text);
  const spots = here.flatMap(({ it, i, places }) => (side === 2 ? places.map((p) => [p.start, p.end]) : [locate(text, it.value_1)].filter((r) => r !== null)).map(([start, end]) => ({ start, end, i, it })))
    .filter((s) => s.end > s.start)
    .sort((a, b) => Number(b.i === selected) - Number(a.i === selected));
  const kept: typeof spots = [];                                  // các mục chồng nhau: giữ mục đang chọn
  for (const s of spots) if (!kept.some((k) => s.start < k.end && k.start < s.end)) kept.push(s);
  kept.sort((a, b) => a.start - b.start);
  const out: ReactNode[] = [];
  let at = 0;
  for (const { start, end, i, it } of kept) {
    const l = LEVELS[it.status];
    out.push(chars.slice(at, start).join(''), (
      <mark key={start} data-selected={i === selected || undefined} onClick={() => onSelect(i)} title={`${i + 1}. ${it.key}`} style={{ background: l.fill, outline: `${i === selected ? 2.5 : 1}px solid ${l.line}` }} className="cursor-pointer rounded-sm px-0.5 text-ink">{chars.slice(start, end).join('')}</mark>
    ));
    at = end;
  }
  out.push(chars.slice(at).join(''));
  return <div className="m-4 rounded bg-white p-6 text-[13px] leading-relaxed whitespace-pre-wrap">{out}</div>;
}
