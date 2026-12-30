export type Tool = 'compare' | 'lookup';
export type RunStatus = 'queued' | 'running' | 'done' | 'error' | 'stopped';
export type Level = 'exact' | 'format' | 'reordered' | 'review' | 'mismatch' | 'not_found' | 'empty' | 'visual';

export interface Usage {
  today: number; month: number; dailyLimit: number; monthlyLimit: number; leftToday: number; leftMonth: number;
}
export interface Status { usage: Usage; hasKey: boolean; userName: string | null; feedback: boolean }

export interface RunLight {
  id: string; tool: Tool; title: string; status: RunStatus; error: string | null;
  summary: Record<string, number> | null; created_at: string; finished_at: string | null;
}
export type FeedbackKind = 'wrong' | 'crash' | 'other';
export interface Feedback {
  id: string; tool: Tool; kind: FeedbackKind; message: string; run_id: string | null; run_title: string | null; done: boolean; created_at: string;
  context: { status: RunStatus; error: string | null; items: { title: string; level?: Level; lines: [string, string][] }[] } | null;
}
export interface RunList { total: number; any: boolean; runs: RunLight[] }

/** Khung theo tỉ lệ 0..1 của trang: trái, trên, phải, dưới. */
export type Box = [number, number, number, number];
export interface Place { page: number; bbox: Box | null; start: number; end: number }
export interface DocPage { number: number; source: 'text' | 'ocr' | 'empty'; image: string | null; text: string | null }
export interface Item {
  key: string; status: Level; value_1: string; value_2: string; note: string;
  page_1: number; page_2: number; source_1: string; source_2: string; bbox_1: Box | null; places_2: Place[];
  diff_1: [number, number][]; diff_2: [number, number][];
  missing: string[]; extra: string[]; unsure: string[]; count_1: number;
}
export interface FileMeta { id: string; name: string; size: number; pages: number | null; scanPages: number[] }
export interface StepProgress { page?: number; total?: number; ocr?: boolean; ocr_pages?: number; done?: boolean }
export type Verdict = 'ok' | 'wrong';
export interface Review { verdict?: Verdict; note?: string }
export interface CompareRun extends RunLight {
  tool: 'compare';
  input: { file1: Omit<FileMeta, 'id'>; file2: Omit<FileMeta, 'id'>; pages1: string; pages2: string };
  progress: Record<string, StepProgress> | null;
  result: { items: Item[]; warnings: string[]; pages_1: DocPage[]; pages_2: DocPage[] } | null;
  state: { reviews?: Record<number, Review> } | null;
}

export interface CommandRow { code: string; type: string; terms: string; scope: 'all' | 'related' }
export interface LookupForm {
  mark: string; classes: number[]; goods: string; related: string; readings: string; meanings: string; applicant: string; searchDate: string;
  words: Record<string, boolean>; wordMode: 'together' | 'separate';
  rows: (CommandRow & { on: boolean })[]; notes: string[]; madeFrom: string;
}
export interface Candidate {
  id: string; name: string; appNo: string; number: string; owner: string; classes: number[]; classesText: string;
  status: string; statusKind: string; goods: string; filing: string; expiry: string; link: string; codes: string[]; inScope: boolean; scopeNote: string; suggestedNote: string;
}
export interface Call { id: string; page: number; label: string; query: string; total: number | null; fetched: number; fromCache: boolean; format: string; raw: string }
export interface Breakdown { code: string; type: string; groups: { key: string; label: string; count: number; exact: boolean; ids: string[] }[] }
export interface Mark { selected?: boolean; grade?: string; note?: string }
export interface LookupState { marks?: Record<string, Mark>; distinctiveness?: string; percent?: number; image?: string | null }
export interface LookupRun extends RunLight {
  tool: 'lookup';
  input: { input: { mark: string; mainClass: string; relatedClasses: string; searchDate: string }; rows: CommandRow[]; form: LookupForm | null };
  progress: { step: 'connect' | 'search' | 'filter' } | null;
  result: {
    candidates: Candidate[]; calls: Call[]; breakdown: Breakdown[]; failure: { error: string } | null;
    counts: { fetched: number; inScope: number; outOfScope: number };
    overflow: { uRemaining: number; uAllScopeComplete: boolean; bRemaining: number; bPagesFetched: number; canPage: boolean };
  } | null;
  state: LookupState | null;
}
