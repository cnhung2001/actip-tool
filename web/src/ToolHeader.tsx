import { FeedbackButton } from './Feedback';
import type { Tool } from './types';
import { Icon, LinkButton, TOOLS } from './ui';

export function ToolHeader({ tool, runId }: { tool: Tool; runId?: string }) {
  const t = TOOLS[tool];
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
      <span className="flex size-11 items-center justify-center rounded-[10px] bg-sky-100 text-accent-dark"><Icon name={t.icon} size={24} /></span>
      <div className="flex-[1_1_320px]">
        <h1 className="text-2xl leading-[1.3] font-semibold">{t.name}</h1>
        <p className="text-ink-500">{t.lede}</p>
      </div>
      <div className="flex gap-2">
        <FeedbackButton tool={tool} runId={runId} />
        <LinkButton to={`/lich-su?tool=${tool}`} icon="history">Lịch sử</LinkButton>
        <LinkButton to={t.to} icon="plus">Lần chạy mới</LinkButton>
      </div>
    </div>
  );
}
