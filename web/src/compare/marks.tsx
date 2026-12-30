import type { ReactNode } from 'react';
import type { CompareRun, Item, Level, Place } from '../types';
import { LEVELS } from '../ui';

export type Side = 1 | 2;
export type Data = NonNullable<CompareRun['result']>;
export const SIDE_NAME = { 1: 'File cần kiểm tra', 2: 'File đối chiếu' } as const;
/** Mức cần người dùng xem: lệch, nghi ngờ, không thấy. */
export const PROBLEMS: Level[] = ['mismatch', 'review', 'not_found'];
export const isProblem = (item: Item) => PROBLEMS.includes(item.status);

/** Các chỗ của mục trên một file. File cần kiểm tra chỉ có tối đa một chỗ. */
export const placesOf = (item: Item, side: Side): Place[] =>
  side === 2 ? item.places_2 : item.page_1 ? [{ page: item.page_1, bbox: item.bbox_1, start: 0, end: 0 }] : [];

type Range = [number, number];
/** Vị trí của một đoạn chữ, đếm theo ký tự Unicode như phía Python. */
export function locate(text: string, part: string): Range | null {
  const i = part ? text.toLowerCase().indexOf(part.toLowerCase()) : -1;
  if (i < 0) return null;
  const start = Array.from(text.slice(0, i)).length;
  return [start, start + Array.from(part).length];
}

/** Chữ của mục ở một file, tô đậm chỗ khác nhau. */
export function DiffText({ item, side }: { item: Item; side: Side }) {
  const text = side === 1 ? item.value_1 : item.value_2;
  const parts = side === 1 ? [...item.missing, ...item.unsure] : item.extra;
  const ranges = [...(side === 1 ? item.diff_1 : item.diff_2), ...parts.map((p) => locate(text, p.replace(/…$/, ''))).filter((r) => r !== null)].sort((a, b) => a[0] - b[0]);
  const chars = Array.from(text);
  const out: ReactNode[] = [];
  let at = 0;
  for (const [start, end] of ranges) {
    if (end <= at) continue;
    const from = Math.max(start, at);
    out.push(chars.slice(at, from).join(''), (
      <mark key={from} style={{ background: LEVELS[item.status].mark }} className="rounded-sm px-0.5 font-bold text-ink underline decoration-2 underline-offset-2">{chars.slice(from, end).join('')}</mark>
    ));
    at = end;
  }
  out.push(chars.slice(at).join(''));
  return <>{out}</>;
}
