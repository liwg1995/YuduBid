import { useLayoutEffect, useRef, useState } from 'react';
import { ArrowRightIcon, CheckIcon, ChevronDownIcon, MagicWandIcon } from '@radix-ui/react-icons';
import type { SoftwareCopyrightFields } from '../types';
import { extraKeys, fieldGroup, fieldGroups, type FieldGroup, type FieldKey } from '../model/workflow';

const fieldsByKey: Record<FieldKey, [string, string?, number?]> = {
  softwareName: ['软件全称', '例如，文档管理系统', 50], version: ['版本号', 'V1.0', 20],
  copyrightOwner: ['著作权人', '个人姓名或单位全称', 200], developmentCompletedDate: ['开发完成日期'],
  shortName: ['软件简称', '选填', 20], category: ['软件分类', '应用软件', 20],
  developmentMode: ['开发方式', '例如，单独开发', 20], softwareDescription: ['软件说明', '例如，原创'],
  rightsScope: ['权利范围', '全部权利', 30], rightsAcquisition: ['权利取得方式', '原始取得', 30],
  publishStatus: ['发表状态', '未发表', 20], firstPublishDate: ['首次发表日期'],
  developmentHardware: ['开发硬件', '例如，i7 处理器、16 GB 内存', 50],
  developmentOs: ['开发操作系统', '例如，Windows 11', 50],
  developmentTools: ['开发工具', '例如，VS Code、Git', 50],
  runningHardware: ['运行硬件', '用户设备的硬件要求', 50],
  runningPlatform: ['运行平台', '支持的操作系统或平台', 50],
  runtimeSupport: ['运行支撑环境', '例如，Node.js、Chromium', 50],
  programmingLanguage: ['编程语言', '例如，TypeScript', 50], sourceLineCount: ['源程序量（行）', '仅填数字', 12],
  industry: ['应用领域或行业', '例如，企业协同办公', 50], developmentPurpose: ['开发目的', '希望解决什么问题？', 50],
  mainFunctions: ['主要功能', '用户能用软件完成哪些工作？留空可在生成草稿时补充。', 200],
  technicalFeatures: ['技术特点', '简述架构、平台或数据处理方式，可根据源码生成。', 100],
  pageCount: ['代码材料页数', '抽取代码后自动填写', 6],
};

const choices: Partial<Record<FieldKey, string[]>> = {
  publishStatus: ['未发表', '已发表'], developmentMode: ['单独开发', '合作开发', '委托开发', '下达任务开发'],
  category: ['应用软件', '系统软件', '嵌入式软件', '中间件'], softwareDescription: ['原创', '修改'],
  rightsAcquisition: ['原始取得', '继受取得'], rightsScope: ['全部权利', '部分权利'],
};

export interface FieldTarget { key: string }

interface Props {
  fields: SoftwareCopyrightFields;
  group: FieldGroup;
  focus?: FieldTarget;
  hasSource: boolean;
  hasDrafts: boolean;
  disabled: boolean;
  pending: string;
  missing: FieldKey[];
  modified: boolean;
  onChange: (patch: Partial<SoftwareCopyrightFields>) => void;
  onGroup: (group: FieldGroup) => void;
  onSuggest: () => void;
  onSave: () => void;
  onGenerate: () => void;
  onSelectSource: () => void;
  onDrafts: () => void;
}

export default function SoftwareRegistrationFields({ fields, group, focus, hasSource, hasDrafts, disabled, pending, missing, modified,
  onChange, onGroup, onSuggest, onSave, onGenerate, onSelectSource, onDrafts }: Props) {
  const [expanded, setExpanded] = useState(false);
  const body = useRef<HTMLDivElement>(null);
  const index = fieldGroups.findIndex(item => item.id === group);
  const canGenerate = hasSource && Boolean(fields.softwareName.trim() && fields.version.trim());
  const needsExtra = extraKeys.some(key => missing.includes(key));
  useLayoutEffect(() => {
    if (body.current) body.current.scrollTop = 0;
    if (!focus || fieldGroup(focus.key) !== group) return;
    if (extraKeys.some(key => key === focus.key)) setExpanded(true);
    const frame = requestAnimationFrame(() => {
      const input = document.getElementById(`sc-input-${focus.key}`);
      input?.focus({ preventScroll: true });
      input?.scrollIntoView({ block: 'center' });
    });
    return () => cancelAnimationFrame(frame);
  }, [group, focus]);

  function field(key: FieldKey) {
    const [label, placeholder, limit] = fieldsByKey[key];
    const text = fields[key] || '';
    const long = key === 'mainFunctions' || key === 'technicalFeatures';
    const date = key === 'firstPublishDate' || key === 'developmentCompletedDate';
    const id = `sc-input-${key}`;
    const overLimit = Boolean(limit && text.length > limit);
    const showCount = Boolean(limit && (long || overLimit));
    return <div key={key} className={`sc-field${long ? ' sc-span' : ''}`} data-software-copyright-field={key}>
      <div className="sc-row">
        <label htmlFor={id}>{label}</label>
        {showCount && <small className={overLimit ? 'sc-warn' : ''}>
          <span className="yb-figure" data-tone={overLimit ? 'warning' : 'neutral'}>{text.length}</span> / {limit}
          {overLimit && ' · 已超出'}
        </small>}
        {key === 'technicalFeatures' && <button type="button" className="sc-link sc-end" disabled={!hasSource || disabled}
          title={hasSource ? '使用当前文本模型，根据项目分析生成' : '请先选择源码目录'} onClick={onSuggest}>
          <MagicWandIcon />{pending === '正在生成技术特点' ? '生成中…' : '根据源码生成'}
        </button>}
      </div>
      {long ? <textarea id={id} rows={2} disabled={disabled} value={text} placeholder={placeholder} onChange={event => onChange({ [key]: event.target.value })} />
        : <input id={id} type={date ? 'date' : 'text'} inputMode={key === 'sourceLineCount' || key === 'pageCount' ? 'numeric' : undefined}
          autoComplete="off" value={text} list={choices[key] ? id + '-choices' : undefined}
          placeholder={placeholder} disabled={disabled} onChange={event => onChange({ [key]: event.target.value })} />}
      {choices[key] && <datalist id={id + '-choices'}>{choices[key]?.map(value => <option key={value} value={value} />)}</datalist>}
    </div>;
  }

  const next = fieldGroups[index + 1];
  return <>
    <div className="sc-scroll" ref={body}>
      <div className="sc-form">
        <div className="sc-row sc-wrap">
          <div className="sc-switch" role="group" aria-label="登记信息分组">
            {fieldGroups.map(item => <button key={item.id} type="button" aria-pressed={group === item.id}
              onClick={() => onGroup(item.id)}>{item.label}
              {!missing.some(key => fieldGroup(key) === item.id) && <CheckIcon aria-label="已填写" />}</button>)}
          </div>
          {modified ? <button type="button" className="sc-link sc-end" onClick={onSave} disabled={disabled}>
            {pending === '正在保存登记信息' ? '保存中…' : '保存修改'}
          </button> : <small role="status" className="sc-row sc-end sc-success"><CheckIcon />已保存</small>}
        </div>
        {group === 'basic' ? <>
          <div className="sc-grid">{fieldGroups[0].keys.map(field)}</div>
          <div className="sc-extra">
            <button type="button" className="sc-link" aria-expanded={expanded} aria-controls="sc-extra-fields" onClick={() => setExpanded(!expanded)}>
              <ChevronDownIcon />分类、权利与发表
            </button>
            {!expanded && <small className={needsExtra ? 'sc-warn' : ''}>{needsExtra ? '还有信息待补充' : [fields.category, fields.developmentMode, fields.publishStatus].filter(Boolean).join(' · ')}</small>}
          </div>
          {expanded && <div id="sc-extra-fields" className="sc-grid">{extraKeys.map(key =>
            key !== 'firstPublishDate' || fields.publishStatus !== '未发表' || fields.firstPublishDate || focus?.key === key ? field(key) : null)}</div>}
        </> : group === 'environment' ? <div className="sc-grid">
          <section className="sc-stack">
            <h3>开发时使用</h3>{fieldGroups[1].keys.slice(0, 3).map(field)}
          </section>
          <section className="sc-stack">
            <div className="sc-row"><h3>用户运行需要</h3>
              <button type="button" className="sc-link sc-end" disabled={disabled || !((fields.developmentHardware && !fields.runningHardware) || (fields.developmentOs && !fields.runningPlatform))}
                title="仅填入空白的运行硬件和平台" onClick={() => onChange({ runningHardware: fields.runningHardware || fields.developmentHardware, runningPlatform: fields.runningPlatform || fields.developmentOs })}>沿用硬件和系统</button>
            </div>{fieldGroups[1].keys.slice(3).map(field)}
          </section>
        </div> : <div className="sc-grid">
          {fieldGroups[2].keys.slice(0, 6).map(field)}
          {hasDrafts && field('pageCount')}
        </div>}
      </div>
    </div>
    <footer className="sc-bar">
      <small className="sc-push" role="status">{!hasSource ? '生成前请先选择源码目录' : !canGenerate ? '请填写软件全称和版本号' :
        missing.length ? <><span className="yb-figure" data-tone="warning">还有 {missing.length} 项待填写</span>，可在确认草稿前补齐</> :
          hasDrafts ? '修改后请重新核对申请表和草稿' : <span className="sc-success">登记信息已填写，可以生成草稿</span>}</small>
      {hasDrafts && <button className="secondary-action" disabled={disabled} onClick={onDrafts}>查看草稿</button>}
      {!hasSource && <button className="secondary-action" disabled={disabled} onClick={onSelectSource}>选择源码</button>}
      {hasSource && (canGenerate || !next) && <button className={next ? 'sc-btn' : 'primary-action'} disabled={!canGenerate || disabled} onClick={onGenerate}>
        {hasDrafts ? '重新生成' : '生成草稿'}
      </button>}
      {next && <button className="primary-action" disabled={disabled} onClick={() => onGroup(next.id)}>{next.label}<ArrowRightIcon /></button>}
    </footer>
  </>;
}
