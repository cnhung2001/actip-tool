import { useEffect, useState } from 'react';
import type { Box, Item, Review, Verdict } from '../types';
import { Icon, Kbd, LevelChip, LEVELS, NumberBadge } from '../ui';
import { FeedbackButton } from '../Feedback';
import { DiffText, placesOf, SIDE_NAME, type Data, type Side } from './marks';

interface Props { runId: string; data: Data; item: Item; index: number; review: Review; big: boolean; onVerdict: (v: Verdict) => void; onNote: (note: string) => void }

export function CloseUp({ runId, data, item, index, review, big, onVerdict, onNote }: Props) {
  const scanned = item.source_1 === 'ocr' || item.source_2 === 'ocr';
  const verdict = (v: Verdict, label: string, icon: 'check' | 'cross', key: string, idle: string, on: string) => (
    <button type="button" aria-pressed={review.verdict === v} onClick={() => onVerdict(v)} className={`inline-flex h-9 items-center gap-2 rounded-md border px-3 text-[13px] font-semibold whitespace-nowrap ${review.verdict === v ? on : idle}`}><Icon name={icon} />{label}<Kbd>{key}</Kbd></button>
  );
  return (
    <section aria-label="Cận cảnh mục đang chọn" className={`card flex flex-col gap-2.5 px-3.5 py-3 ${big ? 'min-h-0 flex-1 overflow-y-auto' : 'flex-none'}`}>
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
        <NumberBadge n={index + 1} level={item.status} />
        <h2 className="text-[15px] font-semibold">{item.key}</h2>
        <LevelChip level={item.status} />
        <span className="hint">{item.page_1 ? `trang ${item.page_1}` : 'không có'} ↔ {item.page_2 ? `trang ${item.page_2}` : 'không thấy'}</span>
        <span className="flex-1" />
        {scanned && <span className="inline-flex h-5.5 items-center gap-1.5 rounded-md border border-line bg-panel px-2 text-xs font-medium text-ink-700"><Icon name="scan" size={12} />Đọc từ bản scan, chữ có thể sai</span>}
      </div>
      <div className={`flex gap-3 ${big ? 'flex-col' : ''}`}>
        {([1, 2] as Side[]).map((side) => {
          const place = placesOf(item, side)[0];
          const page = (side === 1 ? data.pages_1 : data.pages_2).find((p) => p.number === place?.page);
          const value = side === 1 ? item.value_1 : item.value_2;
          return (
            <div key={side} className="flex min-w-0 flex-[1_1_0] flex-col gap-1">
              <span className="hint"><strong className="text-accent-dark">{SIDE_NAME[side]}</strong>{place && ` · trang ${place.page}`}</span>
              {page?.image && place.bbox && <Crop src={`/api/runs/${runId}/pages/${page.image}`} box={place.bbox} color={LEVELS[item.status].line} max={big ? 420 : 96} />}
              {value ? <p className={`overflow-y-auto text-[13px] wrap-anywhere ${big ? '' : 'max-h-15'}`}><DiffText item={item} side={side} /></p>
                : <p className="rounded-md border border-dashed border-line-strong bg-panel px-3 py-2.5 text-[13px] text-ink-500">{side === 2 && item.status !== 'empty' ? 'Không tìm thấy trong file đối chiếu.' : 'Không có nội dung.'}</p>}
            </div>
          );
        })}
      </div>
      {item.note && <p className={`overflow-y-auto text-[13px] wrap-anywhere ${big ? '' : 'max-h-10'}`}>{item.note}.</p>}
      {item.status === 'visual' && <p className="text-[13px]">Đây là phần hình, máy không so được. Hãy nhìn trực tiếp hai tài liệu.</p>}
      <div className="flex flex-wrap items-center gap-2">
        {verdict('ok', 'Đã kiểm, đúng', 'check', '1', 'border-[#9FD6B5] bg-white text-ok hover:bg-ok-bg', 'border-ok bg-ok-bg text-ok ring-1 ring-ok')}
        {verdict('wrong', 'Sai, cần sửa', 'cross', '2', 'border-[#E5B5B5] bg-white text-bad hover:bg-bad-bg', 'border-bad bg-bad-bg text-bad ring-1 ring-bad')}
        <input aria-label="Ghi chú" placeholder="Ghi chú (không bắt buộc)" value={review.note ?? ''} maxLength={1000} onChange={(e) => onNote(e.target.value)} className="field min-h-9! flex-[1_1_200px] text-[13px]" />
        <FeedbackButton small key={index} tool="compare" runId={runId} label="Báo lỗi mục này" items={[{ id: index, name: `Mục ${index + 1}: ${item.key}` }]} />
      </div>
    </section>
  );
}

/** Phần ảnh quanh khung của mục, phóng to vừa bề rộng. */
function Crop({ src, box, color, max }: { src: string; box: Box; color: string; max: number }) {
  const [ratio, setRatio] = useState(0);                          // cao / rộng của trang
  useEffect(() => {
    const img = new Image();
    img.onload = () => setRatio(img.naturalHeight / img.naturalWidth);
    img.src = src;
    return () => { img.onload = null; };
  }, [src]);
  const width = Math.min(1, Math.max(0.35, box[2] - box[0] + 0.03));
  const left = Math.min(1 - width, Math.max(0, (box[0] + box[2] - width) / 2));
  const top = Math.max(0, box[1] - 0.006);
  const height = Math.min(1, box[3] + 0.006) - top;
  return (
    <div className="overflow-y-auto rounded-md border-2 bg-white" style={{ borderColor: color, maxHeight: max }}>
      <div className="relative w-full overflow-hidden" style={{ aspectRatio: ratio ? `${width} / ${height * ratio}` : '8 / 1' }}>
        {ratio > 0 && <img src={src} alt="" className="absolute max-w-none" style={{ width: `${100 / width}%`, left: `${(-left / width) * 100}%`, top: `${(-top / height) * 100}%` }} />}
      </div>
    </div>
  );
}
