import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowLeftIcon, ArrowRightIcon } from '@radix-ui/react-icons';

interface Props {
  selected: number;
  total: number;
  actions: ReactNode;
  chapters: ReactNode;
  words: number;
  scopeSummary?: ReactNode;
  wordSummary?: ReactNode;
  children: ReactNode;
}

/** 两种扩写共用的操作区。标题和操作固定，目录与长表单各自滚动。 */
export default function ExpansionWorkspace({
  selected, total, actions, chapters, words, scopeSummary, wordSummary, children,
}: Props) {
  const [showSettings, setShowSettings] = useState(false);
  const choicesId = useId();
  const settingsId = useId();
  const toChoices = useRef<HTMLButtonElement>(null);
  const toSettings = useRef<HTMLButtonElement>(null);
  const switching = useRef(false);
  useLayoutEffect(() => {
    if (!switching.current) return;
    switching.current = false;
    (showSettings ? toChoices : toSettings).current?.focus({ preventScroll: true });
  }, [showSettings]);
  const swapPanel = () => {
    switching.current = true;
    setShowSettings(current => !current);
  };
  return (
    <div className="modern-expand-workspace" data-panel={showSettings ? 'settings' : 'choices'}>
      <section className="modern-expand-choices" aria-label="扩写范围" id={choicesId}>
        <div className="modern-expand-panel-head expansion-selection-head">
          <div className="expansion-selection-summary">
            <h3>选择小节</h3>
            <span className="expand-range-count" aria-label={`已选 ${selected} 个，共 ${total} 个可选章节`}>
              {selected} / {total}
            </span>
          </div>
          <div className="modern-expand-select-tools">
            {actions}
            <button type="button" className="expand-panel-switch" ref={toSettings} aria-controls={settingsId} onClick={swapPanel}>
              扩写参数<ArrowRightIcon aria-hidden="true" />
            </button>
          </div>
        </div>
        <div className="modern-expand-list">{chapters}</div>
        <div className="modern-expand-selection-footer" role="status">
          {scopeSummary || <span>所选正文</span>}
          <strong>{words.toLocaleString('zh-CN')} 字</strong>
        </div>
      </section>
      <section className="modern-expand-settings" aria-label="扩写参数" id={settingsId}>
        <div className="modern-expand-panel-head expansion-settings-head">
          <button type="button" className="expand-panel-switch" ref={toChoices} aria-controls={choicesId} onClick={swapPanel}>
            <ArrowLeftIcon aria-hidden="true" />选择小节
          </button>
          <h3>扩写参数</h3>
          {wordSummary}
        </div>
        <div className="modern-expand-setting-scroll">{children}</div>
      </section>
    </div>
  );
}
