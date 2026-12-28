import { useEffect, useState } from 'react';
import type { LastBidExport, LayoutSummary } from '../../../shared/types/contracts/bidOutput';
import { useToast } from '../../../shared/ui';

const names = {
  'custom-template': '自定义模板',
  'word-optimization': '优化排版',
  'original-template': '原方案格式',
  basic: '基础格式',
};

export function LastWordExport({ projectId, disabled, repeat }: {
  projectId: string;
  disabled: boolean;
  repeat: (record: LastBidExport) => Promise<void>;
}) {
  const [record, setRecord] = useState<LastBidExport | null>(null);
  const { showToast } = useToast();
  useEffect(() => {
    let active = true;
    setRecord(null);
    void window.yibiao?.export.reviewBidDocument({ projectId, action: 'last-export' })
      .then(next => { if (active) setRecord(next); })
      .catch(() => { if (active) showToast('无法读取上次排版，仍可选择本次导出方式。', 'info'); });
    return () => { active = false; };
  }, [projectId, showToast]);
  if (!record) return null;
  const description = [record.templateName || names[record.mode], record.page && (record.page.two_column ? '双栏' : '单栏'),
    record.includeToc && '自动目录', record.figureIndex && '插图索引'].filter(Boolean).join(' · ');
  return (
    <div className="bid-last-export">
      <div>
        <strong>上次整本导出 · {description}</strong>
        <small>沿用上次排版，使用当前已保存正文另存新文件。下方设置仅用于普通导出。</small>
      </div>
      <button type="button" className="secondary-action" disabled={disabled}
        onClick={() => void repeat(record)}>按上次排版复验</button>
    </div>
  );
}

export function LayoutComparison({ previous, current }: { previous: LayoutSummary; current: LayoutSummary }) {
  const comparable = previous.renderer === current.renderer;
  const scope = current.renderer === '内置分页预检' ? '整本分页与结构' : '文档结构';
  return (
    <p className="bid-layout-comparison">{comparable
      ? `${scope} · 上次 ${previous.issueCount} 处，本次 ${current.issueCount} 处。`
      : `上次为${previous.renderer}，本次为${current.renderer}，两次检查范围不同，无法直接比较。`}
    </p>
  );
}
