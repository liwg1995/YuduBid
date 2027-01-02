import { ChevronRightIcon } from '@radix-ui/react-icons';
import type { FactorySkillEvidence, FactorySkillTrace } from '../../shared/types/factoryProjects';
import { factorySkillDisplayName } from './factoryDisplayName';

const actions: Record<FactorySkillEvidence['action'], string> = {
  read: '读取', read_many: '批量读取', write: '写入', command: '执行命令', run: '运行脚本', mcp: '调用工具',
};
const versionKey = (skill: { id: string; revision: number }) => skill.id + ':' + skill.revision;

export function FactorySkillSummary({ trace }: { trace?: FactorySkillTrace }) {
  if (!trace) return null;
  const linked = new Set(trace.skillUsage?.filter(item => item.evidence).map(versionKey));
  const label = linked.size ? linked.size + ' 项技能有关联操作' : trace.skillUsage?.length ? '有技能使用说明' :
    trace.injectedSkills?.length ? '已附入技能指令' : trace.loadedSkills?.length ? '已加载技能' :
    trace.boundSkills?.length ? '技能尚未加载' : null;
  return label ? <small className="factory-skill-summary">{label}</small> : null;
}

export default function FactorySkillEvidencePanel({ trace, onPreview }: {
  trace: FactorySkillTrace;
  onPreview?: (path: string) => void;
}) {
  const { boundSkills, loadedSkills, injectedSkills, skillUsage } = trace;
  const skills = new Map([...(boundSkills || []), ...(loadedSkills || []), ...(injectedSkills || []), ...(skillUsage || [])]
    .map(skill => [versionKey(skill), skill]));
  if (!skills.size) return null;
  const associated = new Set(skillUsage?.filter(item => item.evidence).map(versionKey));
  const summary = associated.size ? associated.size + ' 项有关联操作' : skillUsage?.length ? '仅有模型说明' :
    injectedSkills?.length ? '已附入指令' : loadedSkills?.length ? '已加载，暂无关联操作' : '尚未加载';
  return <details className="factory-skill-evidence">
    <summary>
      <ChevronRightIcon aria-hidden="true" />
      <strong>技能记录</strong>
      <span>{skills.size === 1 ? factorySkillDisplayName(skills.values().next().value?.name) : skills.size + ' 项技能'}</span>
      <span>{summary}</span>
    </summary>
    {Array.from(skills, ([key, skill]) => {
      const loaded = loadedSkills?.find(item => versionKey(item) === key);
      const injected = injectedSkills?.some(item => versionKey(item) === key);
      const reports = skillUsage?.filter(item => versionKey(item) === key);
      const status = loaded?.mode === 'preload' ? '执行前已载入' : loaded?.mode === 'tool' ? '模型主动加载' :
        loaded ? '已加载' : injected ? '已附入指令' : reports?.length ? '未记录加载方式' : '已绑定，尚未加载';
      return <div key={key} className="factory-skill-evidence-row">
        <div><strong>{factorySkillDisplayName(skill.name)}</strong> v{skill.revision} · {status}</div>
        {loaded?.included?.length ? <div>随技能附带 · {loaded.included.join('、')}</div> : null}
        {loaded?.readFiles?.length ? <div>按需查阅 · {loaded.readFiles.join('、')}</div> : null}
        {reports?.map(({ purpose, evidence }, index) => {
          const file = evidence && ['read','write'].includes(evidence.action) ? evidence.target : undefined;
          return <div key={index}>
            {evidence && <div className="factory-skill-operation">
              第 {evidence.turn} 轮 · {actions[evidence.action]}{' '}
              {file && onPreview ? <button type="button" onClick={() => onPreview(file)} title="查看当前文件">{file}</button> : evidence.target}
            </div>}
            <div>模型说明 · {purpose}</div>
          </div>;
        })}
        {!reports?.length && <div>{injected ? '执行器未返回技能使用记录。' : '暂无模型提供的使用说明。'}</div>}
      </div>;
    })}
  </details>;
}
