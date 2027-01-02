import { useEffect, useRef, useState } from 'react';
import { ArrowRightIcon } from '@radix-ui/react-icons';
import type { FactoryRequirementWorkflow } from '../../shared/types/factoryRequirements';
import type { FactoryProjectSummary } from '../../shared/types/factoryProjects';
import { registerNavigationBlocker } from '../../shared/navigationBlocker';
import { useAppDialog } from '../../shared/ui/AppDialogProvider';
import { useToast } from '../../shared/ui/ToastProvider';
import AppDialog from '../../shared/ui/AppDialog';
import { factoryDisplayName } from './factoryDisplayName';
import { workflowExample, workflowHint } from './factoryRequirementOptions';
import { FactoryReadState, useFactoryResourceLoad } from './useFactoryResourceLoad';

const api = () => window.yibiao!.factory;
const readSources = async () => (await api().projectList()).filter(item => !item.managedWorkspace);

async function readDefaults() {
  // 全局模型的名称由主进程解析，无需把完整配置读入表单。
  const [models, defaults] = await Promise.all([api().conversationModels(), api().executionDefaults()]);
  const text = models.options.find(item => item.id === 'default');
  const dev = defaults.developmentResourceId
    ? (await api().executionResources()).find(item => item.id === defaults.developmentResourceId)
    : undefined;
  return {
    text: text?.modelName || '未配置',
    development: dev ? dev.modelName || [dev.name, dev.model].filter(Boolean).join(' · ') : '',
    textUnavailable: !text?.available,
    developmentUnavailable: Boolean(defaults.developmentResourceId && !dev?.tested),
  };
}

export default function FactoryRequirementComposer({ workflows, initial, onCreated, onClose, workflowError, onReload }: {
  workflows: FactoryRequirementWorkflow[];
  initial: string;
  onCreated: (id: string) => void;
  onClose: () => void;
  workflowError: string;
  onReload: () => void;
}) {
  const { confirm } = useAppDialog();
  const { showToast } = useToast();
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [conditions,setConditions]=useState('');
  const [budget,setBudget]=useState('');
  const [workflowId, setWorkflowId] = useState(initial);
  const selectedWorkflow = workflows.find(item => item.id === workflowId);
  const example = selectedWorkflow && workflowExample(selectedWorkflow);
  const needsSource = workflowId === 'issue-fix-production' || selectedWorkflow?.source.derivedFrom === 'issue-fix-production';
  const hasCode = selectedWorkflow?.nodes.some(node => node.id === 'implement');
  const hasAcceptance=hasCode&&selectedWorkflow?.nodes.some(node=>node.id==='accept'&&node.type==='approval');
  const criteria=hasAcceptance?[...new Set(conditions.split(/\r?\n/).map(line=>line.trim()).filter(Boolean))]:[];
  // 缺陷修复临时要求已有源码，切回其他模板时还原用户上次主动选择的来源。
  const [preferredSource, setPreferredSource] = useState<'new' | 'existing'>('new');
  const sourceMode = needsSource ? 'existing' : preferredSource;
  const [sourceId, setSourceId] = useState('');
  const [sources, setSources] = useState<FactoryProjectSummary[]>([]);
  const pickedId = useRef('');
  const sourceLoad = useFactoryResourceLoad(readSources, list => {
    setSources(list);
    if (pickedId.current && !list.some(item => item.id === pickedId.current)) {
      showToast('请选择本地源码目录，无法使用流程管理的工作区。', 'error');
    }
    const next = pickedId.current || sourceId;
    setSourceId(list.some(item => item.id === next) ? next : '');
    pickedId.current = '';
  }, sourceMode === 'existing');
  const source = sourceLoad.loading || sourceLoad.error ? undefined : sources.find(item => item.id === sourceId);
  const [defaults, setDefaults] = useState<Awaited<ReturnType<typeof readDefaults>>>();
  const config = useFactoryResourceLoad(readDefaults, setDefaults);
  const [action, setAction] = useState<'choose' | 'create'>();
  const busy = Boolean(action);
  const submitting = useRef(false);
  const missing = workflowError ? '请重新读取标准流程'
    : !workflows.length ? '正在读取流程…'
    : !selectedWorkflow || selectedWorkflow.published === false ? '请选择已发布的流程'
    : !title.trim() && !description.trim() ? example ? '请填写标题和描述，或使用示例' : '请填写标题和描述'
    : !title.trim() ? '请填写需求标题'
    : !description.trim() ? '请填写需求描述'
    : criteria.length>20||criteria.some(text=>text.length>240) ? '最多 20 条验收条件，每条不超过 240 字'
    : budget&&(!Number.isInteger(Number(budget))||Number(budget)<1||Number(budget)>1e9)?'请检查 Token 预算'
    : sourceMode === 'existing' && !source ? '请选择本地源码目录' : '';
  const leave = useRef(async () => true);
  leave.current = async () => !busy && (!(title.trim() || description.trim() || conditions.trim() || budget) || await confirm({
    title: '放弃未创建的需求？', description: '离开将清空本次填写的需求和验收设置。', confirmLabel: '放弃并离开',
  }));
  useEffect(() => registerNavigationBlocker(() => leave.current()), []);

  async function chooseFolder() {
    if (busy) return;
    setAction('choose');
    try {
      const project = await api().projectOpen();
      if (!project) return;
      pickedId.current = project.id;
      // 主进程登记目录后重读可选项目，同时作废此前仍在等待的列表请求。
      await sourceLoad.refresh();
    } catch (error) { showToast(String(error), 'error'); }
    finally { setAction(undefined); }
  }

  async function submit() {
    if (missing || busy || submitting.current) return;
    submitting.current = true;
    setAction('create');
    try {
      const id = await api().requirementCreate({
        title: title.trim(), description: description.trim(), workflowId, sourceMode,
        ...(criteria.length?{acceptanceCriteria:criteria}:{}),...(budget?{tokenBudget:Number(budget)}:{}),
        sourceProjectId: sourceMode === 'existing' && source ? source.id : undefined,
      });
      leave.current = async () => true;
      onCreated(id);
    } catch (error) {
      showToast(String(error), 'error');
      submitting.current = false;
      setAction(undefined);
    }
  }
  async function close() { if (await leave.current()) onClose(); }

  return <AppDialog open onOpenChange={open => { if (!open) void close(); }} title="新建需求"
    description="先保存需求，确认启动后才会调用模型或执行脚本。" cardClassName="factory-page factory-req-dialog" preventClose={busy}
    actions={<>
      <span className="factory-req-foot-note" role="status">{missing || '创建后可核对需求，再启动流程'}</span>
      <button disabled={busy} onClick={() => void close()}>取消</button>
      <button className="factory-primary" type="submit" form="factory-requirement-create" disabled={busy || Boolean(missing)}>
        {action === 'create' ? '正在创建…' : '创建需求'}<ArrowRightIcon />
      </button>
    </>}>
    <form id="factory-requirement-create" className="factory-req-create-form factory-new-requirement" onSubmit={event => { event.preventDefault(); void submit(); }}>
      <fieldset className="factory-flow-fields" disabled={busy}>
        <div className="factory-req-entry">
          <div>
            <label htmlFor="factory-req-title">需求标题</label>
            {example && <button type="button" className="factory-req-quiet" disabled={Boolean(title.trim() && description.trim())}
              onClick={() => {
                if (!title.trim()) setTitle(example.title);
                if (!description.trim()) setDescription(example.description);
              }}>用示例填入空白项</button>}
          </div>
          <input id="factory-req-title" autoFocus aria-label="需求标题" value={title} maxLength={100} required
            placeholder={'例如：' + (example?.title || '为订单增加批量导出功能')} onChange={event => setTitle(event.target.value)} />
        </div>
        <label className="factory-req-composer">需求描述
          <textarea aria-label="需求描述" value={description} rows={3} maxLength={12000} required
            placeholder={needsSource ? '怎样复现问题？实际结果和预期结果分别是什么？' : '谁会使用？需要哪些功能？怎样算验收通过？'}
            onChange={event => setDescription(event.target.value)} /><small>{description.length} / 12000</small>
        </label>
        {workflowError && <p role="alert" className="factory-error">{workflowError} <button type="button" onClick={onReload}>重试</button></p>}
        <label>标准流程
          <select aria-label="需求标准流程" value={selectedWorkflow ? workflowId : ''} disabled={!workflows.length}
            onChange={event => setWorkflowId(event.target.value)}>
            {!selectedWorkflow && <option value="" disabled>{workflows.length || workflowError ? '请选择流程' : '正在读取流程…'}</option>}
            {workflows.map(workflow => <option key={workflow.id} value={workflow.id} disabled={workflow.published === false}>
              {factoryDisplayName(workflow.name)}{workflow.published === false ? '（草稿）' : ''}
            </option>)}
          </select>
          {selectedWorkflow && <span className="factory-field-hint">{workflowHint(selectedWorkflow)}</span>}
        </label>
        {!needsSource && <fieldset className="factory-req-source"><legend>{hasCode ? '代码来源' : '参考源码（可选）'}</legend><div>
          <label data-selected={sourceMode === 'new'}>
            <input type="radio" name="sourceMode" checked={sourceMode === 'new'} onChange={() => setPreferredSource('new')} />
            <span><strong>{hasCode ? '从零创建' : '无需源码'}</strong><small>自动准备独立工作区</small></span>
          </label>
          <label data-selected={sourceMode === 'existing'}>
            <input type="radio" name="sourceMode" checked={sourceMode === 'existing'} onChange={() => setPreferredSource('existing')} />
            <span><strong>已有源码</strong><small>使用副本，保留原目录</small></span>
          </label>
        </div></fieldset>}
        {sourceMode === 'existing' && <div className="factory-req-source-selection">
          <div className="factory-req-source-picker">
            <label>已有源码
              <select aria-label="已有源码" value={source ? source.id : ''} disabled={sourceLoad.loading || Boolean(sourceLoad.error) || !sources.length}
                onChange={event => setSourceId(event.target.value)}>
                <option value="">{sourceLoad.loading ? '正在读取目录…' : sources.length ? '请选择本地源码' : '暂无已打开的目录'}</option>
                {sources.map(item => <option value={item.id} key={item.id} title={item.root}>{item.name}{item.id !== source?.id && ' · ' + item.root}</option>)}
              </select>
            </label>
            <button type="button" onClick={() => void chooseFolder()}>{action === 'choose' ? '正在选择…' : '选择本地源码目录'}</button>
          </div>
          {sourceLoad.error && <FactoryReadState {...sourceLoad} label="源码目录" />}
          {source && <p className="factory-req-source-path">{source.root}</p>}
          <p className="factory-field-hint">启动时复制源码，不修改原目录。依赖、构建产物、环境密钥与归档目录不带入。</p>
        </div>}
        <details className="factory-harness-options">
          <summary>{hasAcceptance?'验收清单与执行预算':'执行预算'} · {criteria.length?criteria.length+' 条条件':budget?'已设预算':'可选'}</summary>
          {hasAcceptance&&<label>验收条件
            <textarea aria-label="验收条件" rows={3} value={conditions} maxLength={4820} onChange={e=>setConditions(e.target.value)}
              placeholder={'每行一条，例如\n按负责人筛选工单\n清空筛选后恢复全部工单'}/>
            <small>每行一条，最多 20 条。添加后，交付复核时需逐项通过人工或浏览器验证。</small>
          </label>}
          <label>Token 预算<input aria-label="Token 预算" type="number" min="1" max="1000000000" step="1" placeholder="留空不限制" value={budget} onChange={e=>setBudget(e.target.value)}/>
            <small>按本任务已报告的用量，在下一节点或批次前暂停。运行中的调用与未报告的用量可能超出预算。</small>
          </label>
        </details>
        {selectedWorkflow && <details className="factory-req-preview" onToggle={event => {
          if (event.currentTarget.open) event.currentTarget.scrollIntoView({ block: 'nearest' });
        }}>
          <summary>查看流程与模型 · {selectedWorkflow.nodes.length} 步 · {selectedWorkflow.nodes.filter(node => node.type === 'approval').length} 次人工复核</summary>
          {config.error || config.loading ? <FactoryReadState {...config} label="默认执行配置" /> : defaults && <>
            <p>默认文本模型 · {defaults.text}{hasCode && '　开发 · ' + (defaults.development || '沿用文本模型')}</p>
            <p className="factory-field-hint">各步骤优先使用角色指定的配置。</p>
          </>}
          <ol className="factory-req-flow-preview">{selectedWorkflow.nodes.map(node => <li key={node.id} data-review={node.type === 'approval'}>{node.name}</li>)}</ol>
        </details>}
        {defaults && (defaults.textUnavailable || (hasCode && defaults.developmentUnavailable)) &&
          <p className="factory-field-hint" role="status">默认{defaults.textUnavailable ? '文本模型' : '开发配置'}尚未配置或检测，可前往「资源与配置 → 模型与开发执行器」检查。</p>}
      </fieldset>
    </form>
  </AppDialog>;
}
