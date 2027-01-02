import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import {
  BarChartIcon, ChevronRightIcon, Cross2Icon, DashboardIcon, DesktopIcon, FileTextIcon,
  GearIcon, ImageIcon, InfoCircledIcon, MagicWandIcon, MagnifyingGlassIcon, MixerHorizontalIcon, ReaderIcon,
} from '@radix-ui/react-icons';

export const settingsTabs = [
  { id: 'general', label: '通用', group: '使用偏好', icon: MixerHorizontalIcon, tone: 'violet', description: '管理模型切换、存储和开发选项', keywords: '备用 自动 日志 文件夹 缓存 动效 动态 Agent' },
  { id: 'appearance', label: '界面与外观', group: '使用偏好', icon: DesktopIcon, tone: 'blue', description: '切换布局和颜色主题，项目与配置保持不变', keywords: '启象 守矩 日间 夜间 深色 浅色 暗黑 柔光 经典' },
  { id: 'text-model', label: '文本模型', group: '模型与服务', icon: ReaderIcon, tone: 'blue', description: '管理文本生成服务，测试连接并选择默认模型', keywords: 'API Key 密钥 地址 上下文 温度 推理 Ollama' },
  { id: 'image-model', label: '生图模型', group: '模型与服务', icon: ImageIcon, tone: 'rose', description: '管理图片生成服务、输出参数和工作流', keywords: 'API Key 密钥 地址 ComfyUI Ollama 比例 质量' },
  { id: 'file-parser', label: '文件解析', group: '模型与服务', icon: FileTextIcon, tone: 'teal', description: '选择文档解析方式，比较适用格式和限制', keywords: 'MinerU 扫描件 PDF Word Token 本地' },
  { id: 'features', label: '功能管理', group: '工作空间', icon: DashboardIcon, tone: 'violet', description: '选择首页和侧边栏显示的业务入口', keywords: '模块 导航' },
  { id: 'skills', label: '技能管理', group: '工作空间', icon: MagicWandIcon, tone: 'gold', description: '设置方案生成和导出时使用的技能', keywords: 'Word 排版 图谱 技术图 SVG' },
  { id: 'usage', label: '用量统计', group: '应用信息', icon: BarChartIcon, tone: 'teal', description: '查看本机文本请求与 Token 消耗', keywords: '缓存 输入 输出 趋势 记录' },
  { id: 'about', label: '关于', group: '应用信息', icon: InfoCircledIcon, tone: 'blue', description: '查看版本、更新渠道和隐私声明', keywords: '升级 GitCode GitHub' },
] as const;

export type SettingsTab = typeof settingsTabs[number]['id'];

interface Props {
  activeTab: SettingsTab;
  onTabChange: (id: SettingsTab) => void;
  headerAction?: ReactNode;
  navigationDisabled?: boolean;
  children: ReactNode;
}

export default function SettingsLayout({ activeTab, onTabChange, headerAction, navigationDisabled, children }: Props) {
  const current = settingsTabs.find(tab => tab.id === activeTab)!;
  const boardRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [search, setSearch] = useState('');
  const query = search.trim().toLowerCase();
  const visible = settingsTabs.filter(tab => [tab.label, tab.description, tab.group, tab.keywords].join(' ').toLowerCase().includes(query));
  const select = (id: SettingsTab) => {
    if (navigationDisabled) return;
    setSearch('');
    onTabChange(id);
  };

  useLayoutEffect(() => {
    if (boardRef.current) boardRef.current.scrollTop = 0;
  }, [activeTab]);

  return (
    <div className="modern-settings-board pref-board">
      <aside className="modern-settings-index pref-index" aria-label="设置分类">
        <div className="pref-index-title"><GearIcon aria-hidden="true" />设置</div>
        <div className="pref-search">
          <MagnifyingGlassIcon aria-hidden="true" />
          <input ref={inputRef} type="text" value={search} placeholder="搜索设置" aria-label="搜索设置"
            onChange={event => setSearch(event.target.value)}
            onKeyDown={event => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === 'Escape') setSearch('');
              if (event.key === 'Enter' && visible.length) select(visible[0].id);
            }} />
          {search && <button type="button" aria-label="清空搜索" onClick={() => { setSearch(''); inputRef.current?.focus(); }}><Cross2Icon /></button>}
        </div>
        <nav aria-label="设置分类" className="settings-tab-shell pref-tabs" role="tablist">
          {visible.map(({ id, label, group, tone, icon: Icon }, i) => (
            <div className="pref-tab-entry" key={id} role="presentation">
              {visible[i - 1]?.group !== group && <div className="pref-group" aria-hidden="true">{group}</div>}
              <button type="button" role="tab" data-setting-tab={id} className={'settings-tab' + (activeTab === id ? ' is-active' : '')}
                aria-selected={activeTab === id} aria-controls="preferences-panel" disabled={navigationDisabled}
                onClick={() => select(id)}
                onKeyDown={event => {
                  const delta = ['ArrowUp', 'ArrowLeft'].includes(event.key) ? -1 : ['ArrowDown', 'ArrowRight'].includes(event.key) ? 1 : 0;
                  if (!delta && event.key !== 'Home' && event.key !== 'End') return;
                  event.preventDefault();
                  const buttons = event.currentTarget.closest('nav')!.querySelectorAll<HTMLButtonElement>('button');
                  buttons[delta ? (i + delta + buttons.length) % buttons.length : event.key === 'Home' ? 0 : buttons.length - 1]?.focus();
                }}>
                <Icon className={'pref-' + tone} aria-hidden="true" /><strong>{label}</strong>
                {activeTab === id && <ChevronRightIcon className="pref-current" aria-hidden="true" />}
              </button>
            </div>
          ))}
        </nav>
        {!visible.length && <p className="pref-empty" role="status">未找到匹配的设置</p>}
      </aside>
      <section className="modern-settings-main pref-main" id="preferences-panel" role="tabpanel" aria-label={current.label + '设置'}>
        <header className="modern-settings-heading pref-heading">
          <div><h1>{current.label}</h1><p>{current.description}</p></div>
          {headerAction}
        </header>
        <div ref={boardRef} key={activeTab} className="modern-settings-body pref-body">{children}</div>
      </section>
    </div>
  );
}
