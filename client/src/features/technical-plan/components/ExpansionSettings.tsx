import { AppSwitch } from '../../../shared/ui';
import FigureSettings from '../components/FigureSettings';
import { ChevronDownIcon } from '@radix-ui/react-icons';
import ExpansionNumberInput from './ExpansionNumberInput';
import type { ContentGenerationOptions, ContentTableRequirement } from '../types';
export const expansionTableOptions: Array<{value:ContentTableRequirement;label:string;description:string}> = [
  {value:'none',label:'不要',description:'只扩写文字，不新增表格。'},
  {value:'light',label:'少量',description:'在验收、风险、分工等适合时补少量表格。'},
  {value:'moderate',label:'适中',description:'为所选章节适度补充表格。'},
  {value:'heavy',label:'较多',description:'优先用表格呈现对比、清单与分工。'},
];
interface Props {
  /** 正文扩写沿用现有目录，独立方案扩写额外支持拆节和字数分配。 */
  fixedOutline?: boolean;
  chapters?: Array<{id:string;title:string}>;
  rebuild?: {active:boolean; parents:number; children:number; locked:boolean; change:(active:boolean)=>void};
  options:ContentGenerationOptions; onChange:(options:ContentGenerationOptions)=>void; disabled:boolean; selectedCount?:number; technicalDiagramAvailable:boolean; imageModelAvailable:boolean; }
export default function ExpansionSettings({fixedOutline,chapters,options,onChange,rebuild,disabled,selectedCount,technicalDiagramAvailable,imageModelAvailable}:Props) {
  const set = (patch:Partial<ContentGenerationOptions>)=>onChange({...options,...patch});
  const toggle = (key:'planFirst'|'autoSubchapters'|'enableConsistencyAudit',title:string,hint:string,available=true)=><label><span><strong>{title}</strong><small>{hint}</small></span><AppSwitch aria-label={title} checked={Boolean(options[key])&&available} disabled={disabled || !available} onCheckedChange={checked=>set({[key]:checked})}/></label>;
  return <>
    <div className="modern-expand-setting-group"><h4>篇幅设置</h4>
      {!fixedOutline && <label><span><strong>字数分配</strong><small>智能分配会优先补充核心技术与实施章节。</small></span>
        <select aria-label="字数分配" value={options.allocation || 'equal'} disabled={disabled}
          onChange={event => set({allocation:event.target.value as ContentGenerationOptions['allocation']})}>
          <option value="smart">智能分配</option><option value="equal">平均分配</option><option value="manual">逐节指定</option>
        </select>
      </label>}
      {options.allocation !== 'manual' && <label><span><strong>所选小节目标字数</strong><small>{fixedOutline ? '目标包含已选正文的现有字数。填 0 时每节扩写一轮。' : '含保留的原稿和扩写正文。先预留概述字数，填 0 时普通小节各写一轮。'}</small></span><ExpansionNumberInput label="所选小节目标字数" min={0} value={options.minimumWords ?? 0} disabled={disabled} onChange={minimumWords=>set({minimumWords})}/></label>}
      {!fixedOutline && toggle('autoSubchapters','自动创建下级目录','仅拆分普通小节，需额外调用模型整理目录。')}
      {rebuild && <label>
        <span><strong>重新生成下级目录</strong><small>{rebuild.parents
          ? `所选 ${rebuild.parents} 个上级下有 ${rebuild.children} 个自动子节。开启后重拟标题并重写子节正文，保留原稿目录、手动目录和含下级的子节。`
          : '请勾选含自动子节的上级目录。手动编辑过或含下级的子节将保留。'}</small></span>
        <AppSwitch aria-label="重新生成下级目录" checked={rebuild.active}
          disabled={disabled || rebuild.locked || !rebuild.parents} onCheckedChange={rebuild.change}/>
      </label>}
      {(options.autoSubchapters || rebuild?.active) && <label>
        <span><strong>下级目录数量（可选）</strong><small>{rebuild?.active ? '每个上级可指定 1–8 个。留空时重建沿用原数量，新建由 AI 判断。' : '每个小节可指定 1–8 个，留空由 AI 根据扩写内容判断。'}</small></span>
        <input type="number" aria-label="下级目录数量" placeholder="自动" min={1} max={8} step={1}
          value={options.subchapterCount ?? ''} disabled={disabled || (rebuild?.active && rebuild.locked)}
          onChange={event => set({ subchapterCount: event.target.value === '' ? undefined : event.target.valueAsNumber })} />
      </label>}
      {options.autoSubchapters && !!options.subchapterCount && toggle('planFirst','先拟目录再逐节生成','每个子节单独请求模型，适合长篇扩写。')}
      <label><span><strong>补充表格</strong><small>{expansionTableOptions.find(item=>item.value===(options.tableRequirement||'moderate'))?.description}</small></span>
        <span className="expansion-select">
          <select aria-label="补充表格" value={options.tableRequirement||'moderate'} disabled={disabled} onChange={event=>set({tableRequirement:event.target.value as ContentTableRequirement})}>{expansionTableOptions.map(item=><option key={item.value} value={item.value}>{item.label}</option>)}</select>
          <ChevronDownIcon aria-hidden="true" />
        </span>
      </label>
    </div>
    <FigureSettings chapters={chapters} layout="expansion" value={options} change={set} disabled={disabled}
      maxImages={selectedCount} imageModelAvailable={imageModelAvailable} technicalDiagramAvailable={technicalDiagramAvailable} />
    <details className="modern-expand-advanced"><summary>高级设置<span>并发控制与一致性检查</span></summary><div className="modern-expand-setting-group">
      <label><span><strong>扩写并发速度</strong><small>同时处理的小节数不超过待处理小节数。接口限流较严格时建议 1–3。{(options.contentConcurrency ?? 3) > 8 && '并发较高，可能触发接口限流。'}</small></span>
        <ExpansionNumberInput label="扩写并发速度" min={1} value={options.contentConcurrency ?? 3} disabled={disabled} onChange={contentConcurrency=>set({contentConcurrency})}/></label>
      {toggle('enableConsistencyAudit','扩写后一致性审计','仅核对已知要求与原稿，不要求补齐未知信息。')}
    </div></details>
  </>;
}
