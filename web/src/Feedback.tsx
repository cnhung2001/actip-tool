import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useId, useRef, useState } from 'react';
import { post, useStatus } from './api';
import type { FeedbackKind, Tool } from './types';
import { Button, Notice, TOOLS } from './ui';

export const KINDS: Record<FeedbackKind, string> = { wrong: 'Kết quả sai', crash: 'Lỗi khi chạy', other: 'Góp ý khác' };

/** Các mục được báo: mã gửi lên máy chủ và tên để người dùng xem lại. */
export type Reported = { id: number | string; name: string }[];

/** Nút “Báo lỗi” kèm hộp thoại. Không hiện khi FEEDBACK=off trong .env. */
export function FeedbackButton({ tool, runId, items, small, label = 'Báo lỗi', onDone }: { tool: Tool; runId?: string; items?: Reported; small?: boolean; label?: string; onDone?: () => void }) {
  const { data: status } = useStatus();
  const client = useQueryClient();
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  const [kind, setKind] = useState<FeedbackKind>('wrong');
  const [message, setMessage] = useState('');
  const save = useMutation({
    mutationFn: () => post('/feedback', { tool, kind, message, runId, items: items?.map((x) => x.id) }),
    onSuccess: () => { setMessage(''); client.invalidateQueries({ queryKey: ['feedback'] }); },
  });
  if (!status?.feedback) return null;
  return (
    <>
      <Button small={small} icon="flag" onClick={() => { save.reset(); dialog.current?.showModal(); }}>{label}</Button>
      <dialog ref={dialog} onClose={() => save.isSuccess && onDone?.()} aria-labelledby={id} className="m-auto w-120 max-w-[90vw] rounded-[10px] border border-line p-6 backdrop:bg-ink/40">
        <h2 id={id} className="text-base font-semibold">Báo lỗi</h2>
        {!items ? <p className="text-[13px] text-ink-500">{TOOLS[tool].name}</p>
          : <ul className="mt-1 max-h-28 overflow-y-auto text-[13px] wrap-anywhere text-ink-700">{items.map((x) => <li key={x.id}>{x.name}</li>)}</ul>}
        {save.isSuccess ? (
          <div className="mt-4 flex flex-col gap-5">
            <Notice kind="ok" title="Đã lưu phản hồi.">Xem lại ở trang Phản hồi.</Notice>
            <div className="flex justify-end"><Button variant="primary" onClick={() => dialog.current?.close()}>Đóng</Button></div>
          </div>
        ) : (
          <form className="mt-4 flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
            <fieldset className="flex flex-wrap gap-x-5 gap-y-2 text-[13px]">
              <legend className="label mb-1.5">Loại</legend>
              {(Object.keys(KINDS) as FeedbackKind[]).map((k) => <label key={k} className="flex items-center gap-1.5"><input type="radio" name={`${id}-kind`} checked={kind === k} onChange={() => setKind(k)} />{KINDS[k]}</label>)}
            </fieldset>
            <label className="flex flex-col gap-1.5"><span className="label">Mô tả</span>
              <textarea className="field" rows={5} maxLength={5000} value={message} onChange={(e) => setMessage(e.target.value)} placeholder="Sai ở đâu, đúng ra phải thế nào?" />
            </label>
            <p className="hint">{runId ? `Lưu kèm lần chạy này${items ? ' và nội dung các mục trên' : ''}. ` : ''}Phản hồi chỉ lưu trên máy này.</p>
            {save.error && <Notice kind="error">{save.error.message}</Notice>}
            <div className="flex justify-end gap-2"><Button onClick={() => dialog.current?.close()}>Huỷ</Button><Button type="submit" variant="primary" disabled={!message.trim() || save.isPending}>Lưu phản hồi</Button></div>
          </form>
        )}
      </dialog>
    </>
  );
}

/** Thanh hiện khi đã chọn mục: báo lỗi đúng các mục đó, hoặc bỏ chọn. */
export function ReportBar({ tool, runId, items, onClear }: { tool: Tool; runId: string; items: Reported; onClear: () => void }) {
  if (!items.length) return null;
  return (
    <div role="status" className="flex flex-none flex-wrap items-center gap-2 border-t border-line bg-sky-50 px-3 py-2 text-[13px]">
      <strong className="flex-1 whitespace-nowrap">Đã chọn {items.length} mục</strong>
      <Button small variant="text" onClick={onClear}>Bỏ chọn</Button>
      <FeedbackButton small tool={tool} runId={runId} items={items} onDone={onClear} />
    </div>
  );
}
