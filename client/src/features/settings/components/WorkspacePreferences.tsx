import { useState } from 'react';
import {
  BackpackIcon, CheckIcon, ChevronDownIcon, CodeIcon, Component1Icon, FileTextIcon, LayersIcon,
  Pencil2Icon, ReaderIcon, RocketIcon, StackIcon, TargetIcon, TextIcon,
} from '@radix-ui/react-icons';
import { configurableFeatureModules } from '../../../app/menuConfig';
import type { FeatureModuleId, FeatureModuleSettings, SkillSettings } from '../../../shared/types';
import { PreferenceSwitch, RowSummary } from './PreferenceRows';

const moduleIcons = {
  presales: <StackIcon className="pref-violet" />, bid: <ReaderIcon className="pref-blue" />,
  factory: <CodeIcon className="pref-teal" />, 'official-document': <Pencil2Icon className="pref-teal" />,
  'grant-application': <TargetIcon className="pref-rose" />, 'project-management': <LayersIcon className="pref-blue" />,
  'thesis-tutor': <BackpackIcon className="pref-gold" />, copyright: <FileTextIcon className="pref-violet" />,
  patent: <RocketIcon className="pref-rose" />,
};

export function FeaturePreferences({ value, modern, onChange }: {
  value: FeatureModuleSettings; modern: boolean; onChange: (id: FeatureModuleId, next: boolean) => void;
}) {
  const [filter, setFilter] = useState('全部');
  const modules = configurableFeatureModules.filter(item => modern || !item.modernOnly);
  const enabled = (id: FeatureModuleId) => value.modules[id]?.enabled !== false;
  const count = modules.filter(item => enabled(item.id)).length;
  const filters = { 全部: modules.length, 已显示: count, 已隐藏: modules.length - count };
  const items = modules.filter(item => filter === '全部' || enabled(item.id) === (filter === '已显示'));
  return (
    <section className="settings-page-section pref-section">
      <div className="pref-feature-head">
        <div className="pref-filter" role="group" aria-label="按显示状态筛选">
          {Object.entries(filters).map(([name, size]) => <button type="button" key={name} aria-pressed={filter === name}
            onClick={() => setFilter(name)}>{name}<b>{size}</b></button>)}
        </div>
        <span className="pref-hint">隐藏入口会保留工作区数据</span>
      </div>
      <div className="pref-group-box pref-modules">
        {items.map(item => <label className="pref-row feature-module-row" data-enabled={enabled(item.id)} key={item.id}>
          <RowSummary icon={moduleIcons[item.id]} title={item.label} description={item.description} />
          <PreferenceSwitch title={'显示' + item.label} checked={enabled(item.id)} onChange={next => onChange(item.id, next)} />
        </label>)}
        {!items.length && <div className="pref-no-results">没有{filter}的入口<button type="button" onClick={() => setFilter('全部')}>查看全部</button></div>}
      </div>
    </section>
  );
}

const skills = [
  {
    id: 'word-optimization', name: 'Word 导出版式优化', icon: <TextIcon className="pref-blue" />,
    description: '导出标书时统一文字、表格和插图的排版，便于制作目录和交付。',
    items: ['正文两端对齐、首行缩进，固定 28 磅行距', '标题使用黑体，接入多级编号', '常见编号段落使用悬挂缩进',
      '表格使用黑色边框，重复表头并适应窗口', '图片居中嵌入，限制在页边距内', '自动生成图表题注和居中页码'],
  },
  {
    id: 'technical-diagram', name: '技术图谱生成', icon: <Component1Icon className="pref-violet" />,
    description: '生成或扩写技术方案时，为适合的小节绘制结构图和流程图。默认关闭。',
    items: ['系统架构、部署拓扑和模块关系图', '数据流、业务流程和运维流程图', '节点分层，使用不同箭头表示关系',
      '与 AI 生图、Mermaid 配图自动择优', '默认使用本地 SVG 技术图', '图片保存在本地工作区'],
  },
] as const;

export function SkillPreferences({ value, onChange }: {
  value: SkillSettings; onChange: (id: keyof SkillSettings['skills'], next: boolean) => void;
}) {
  return <section className="settings-page-section pref-section">
    {skills.map(skill => {
      const enabled = value.skills[skill.id].enabled;
      return <article key={skill.id} className="pref-group-box pref-skill" data-enabled={enabled}>
        <label className="pref-row">
          <RowSummary icon={skill.icon} title={skill.name} description={skill.description} />
          <span className="pref-switch-label">{enabled ? '已启用' : '已停用'}
            <PreferenceSwitch title={'启用' + skill.name} checked={enabled} onChange={next => onChange(skill.id, next)} />
          </span>
        </label>
        <details>
          <summary><ChevronDownIcon aria-hidden="true" />功能说明 <code>{skill.id}</code></summary>
          <ul>{skill.items.map(text => <li key={text}><CheckIcon aria-hidden="true" />{text}</li>)}</ul>
        </details>
      </article>;
    })}
  </section>;
}
