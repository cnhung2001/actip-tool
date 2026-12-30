import { useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Status } from './types';

async function check(res: Response) {
  if (res.ok) return res;
  const body = await res.json().catch(() => null);
  throw new Error(body?.error || 'Máy chủ không phản hồi. Kiểm tra ứng dụng còn đang chạy không.');
}

export async function send<T>(method: string, path: string, body?: unknown): Promise<T> {
  const init: RequestInit = { method };
  if (body instanceof FormData) init.body = body;
  else if (body !== undefined) {
    init.headers = { 'Content-Type': 'application/json' };
    init.body = JSON.stringify(body);
  }
  const res = await fetch(`/api${path}`, init).catch(() => {
    throw new Error('Không kết nối được máy chủ. Kiểm tra ứng dụng còn đang chạy không.');
  });
  return (await check(res)).json();
}
export const get = <T,>(path: string) => send<T>('GET', path);
export const post = <T,>(path: string, body: unknown = {}) => send<T>('POST', path, body);

export async function download(path: string, body: unknown = {}) {
  const res = await check(await fetch(`/api${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }));
  const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') || '')?.[1] || 'tai-ve';
  const url = URL.createObjectURL(await res.blob());
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export const useStatus = () => useQuery({ queryKey: ['status'], queryFn: () => get<Status>('/status') });

/** Trạng thái người dùng chỉnh trên một lần chạy (duyệt, ghi chú, đối chứng), tự lưu về máy chủ sau mỗi thay đổi. */
export function useSavedState<T extends object>(runId: string, initial: T | null) {
  const [state, setState] = useState<T>(initial ?? ({} as T));
  const [failed, setFailed] = useState(false);
  const latest = useRef(state);
  const timer = useRef<number | undefined>(undefined);

  const flush = useCallback(() => {
    if (timer.current === undefined) return Promise.resolve();
    clearTimeout(timer.current);
    timer.current = undefined;
    return fetch(`/api/runs/${runId}/state`, {
      method: 'PUT', keepalive: JSON.stringify(latest.current).length < 60_000,
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(latest.current),
    }).then((r) => setFailed(!r.ok), () => setFailed(true));
  }, [runId]);

  const update = useCallback((change: (prev: T) => T) => {
    latest.current = change(latest.current);
    setState(latest.current);
    clearTimeout(timer.current);
    timer.current = window.setTimeout(flush, 300);
  }, [flush]);

  useEffect(() => {
    addEventListener('pagehide', flush);
    return () => { removeEventListener('pagehide', flush); void flush(); };
  }, [flush]);

  return { state, update, flush, failed };
}
