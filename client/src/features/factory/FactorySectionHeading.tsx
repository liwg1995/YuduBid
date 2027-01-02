import type { ReactNode } from 'react';
import { ArchiveIcon, BackpackIcon, ChatBubbleIcon, CheckCircledIcon, MixerHorizontalIcon, LayersIcon } from '@radix-ui/react-icons';
import './factorySections.css';

const sections = {
  chat: [ChatBubbleIcon, '开发对话', ''],
  tasks: [BackpackIcon, '流程任务', '从新建需求到交付'],
  templates: [LayersIcon, '流程模板', '选择流程，或编辑个人副本'],
  review: [CheckCircledIcon, '待我复核', '检查成果，通过或退回修改'],
  archive: [ArchiveIcon, '交付档案', '查阅成果与生成正式文档'],
  resources: [MixerHorizontalIcon, '资源与配置', ''],
} as const;

export default function FactorySectionHeading({ section, children }: {
  section: keyof typeof sections;
  children?: ReactNode;
}) {
  const [Icon, title, hint] = sections[section];
  return <header className="factory-header factory-section-heading">
    <div className="factory-section-title">
      <Icon aria-hidden="true" />
      <h1>{title}</h1>
      {hint && <p className="factory-page-description">{hint}</p>}
    </div>
    {children && <div className="factory-actions">{children}</div>}
  </header>;
}
