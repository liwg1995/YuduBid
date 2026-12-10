import { ChevronDownIcon } from '@radix-ui/react-icons';
import { BufferedNumberInput } from '../../../shared/ui/BufferedNumberInput';
import type { ContentGenerationOptions, ContentTableRequirement } from '../types';
export const expansionTableOptions: Array<{value:ContentTableRequirement;label:string;description:string}> = [
  {value:'none',label:'不要',description:'只扩写文字，不新增表格。'},
  {value:'light',label:'少量',description:'在验收、风险、分工等适合时补少量表格。'},
  {value:'moderate',label:'适中',description:'为所选章节适度补充表格。'},
  {value:'heavy',label:'较多',description:'更积极地补充表格，避免硬插。'},
];
interface Props { options:ContentGenerationOptions; onChange:(options:ContentGenerationOptions)=>void; disabled:boolean; selectedCount:number; technicalDiagramAvailable:boolean; imageModelAvailable:boolean; }
export default function ExpansionSettings({options,onChange,disabled,selectedCount,technicalDiagramAvailable,imageModelAvailable}:Props) {
  const set = (patch:Partial<ContentGenerationOptions>)=>onChange({...options,...patch});
  const toggle = (key:'useMermaidImages'|'useHtmlImages'|'useTechnicalDiagrams'|'useAiImages'|'enableConsistencyAudit',title:string,hint:string,available=true)=><label><span><strong>{title}</strong><small>{hint}</small></span><input type="checkbox" aria-label={title} checked={Boolean(options[key])&&available} disabled={disabled||!available} onChange={event=>set({[key]:event.target.checked})}/></label>;
  return <>
    <div className="modern-expand-setting-group"><h4>篇幅设置</h4>
      <label><span><strong>所选小节目标字数</strong><small>原有正文与新增内容合计；0 表示每节扩写一轮。</small></span><BufferedNumberInput aria-label="所选小节目标字数" type="number" min="0" step="500" value={options.minimumWords||0} disabled={disabled} onChange={event=>set({minimumWords:Math.max(0,Math.round(Number(event.target.value)||0))})}/></label>
      <label><span><strong>补充表格</strong><small>{expansionTableOptions.find(item=>item.value===(options.tableRequirement||'moderate'))?.description}</small></span>
        <span className="expansion-select">
          <select aria-label="补充表格" value={options.tableRequirement||'moderate'} disabled={disabled} onChange={event=>set({tableRequirement:event.target.value as ContentTableRequirement})}>{expansionTableOptions.map(item=><option key={item.value} value={item.value}>{item.label}</option>)}</select>
          <ChevronDownIcon aria-hidden="true" />
        </span>
      </label>
    </div>
    <div className="modern-expand-setting-group"><h4>图示补充</h4>
      {toggle('useMermaidImages','Mermaid 图','补充流程、结构和关系图。')}
      {toggle('useHtmlImages','HTML 配图','适用于甘特图、WBS 等图示。')}
      {options.useHtmlImages&&<label><span><strong>HTML 配图上限</strong><small>在本次所选小节中分配。</small></span><BufferedNumberInput aria-label="HTML 配图上限" type="number" min="0" max={Math.max(1,selectedCount)} value={options.maxHtmlImages||0} disabled={disabled} onChange={event=>set({maxHtmlImages:Math.max(0,Math.min(selectedCount,Number(event.target.value)||0))})}/></label>}
      {toggle('useTechnicalDiagrams','技术图谱',technicalDiagramAvailable?'适合架构、拓扑与数据流。':'请先在技能管理启用 technical-diagram。',technicalDiagramAvailable)}
      {toggle('useAiImages','AI 生图',imageModelAvailable?'择优生成少量图示。':'请先在设置中配置生图模型。',imageModelAvailable)}
      {options.useAiImages&&<label><span><strong>AI 图最大数量</strong><small>在本次所选小节中分配。</small></span><BufferedNumberInput aria-label="AI 图最大数量" type="number" min="0" max={Math.max(1,selectedCount)} value={options.maxAiImages||0} disabled={disabled||!imageModelAvailable} onChange={event=>set({maxAiImages:Math.max(0,Math.min(selectedCount,Number(event.target.value)||0))})}/></label>}
    </div>
    <details className="modern-expand-advanced"><summary>高级设置<span>并发控制与一致性检查</span></summary><div className="modern-expand-setting-group">
      <label><span><strong>扩写并发速度</strong><small>接口限流较严格时建议 1–3。</small></span><BufferedNumberInput aria-label="扩写并发速度" type="number" min="1" max="8" value={options.contentConcurrency||3} disabled={disabled} onChange={event=>set({contentConcurrency:Math.max(1,Math.min(8,Math.round(Number(event.target.value)||1)))})}/></label>
      {toggle('enableConsistencyAudit','扩写后一致性审计','仅核对已知要求与原稿，不要求补齐未知信息。')}
    </div></details>
  </>;
}
