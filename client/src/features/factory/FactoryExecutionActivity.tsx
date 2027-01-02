import { factorySkillDisplayName } from './factoryDisplayName';
import { Fragment, useMemo, useState, type ReactNode } from 'react';
import AppDialog from '../../shared/ui/AppDialog';
import DeferredDetails from '../../shared/ui/DeferredDetails';
import FactoryOperationList from './FactoryOperationList';
import { factoryOperations, type FactoryOperation } from './factoryOperations';
import { ChevronRightIcon, FileTextIcon, MagnifyingGlassIcon, CodeIcon } from '@radix-ui/react-icons';
import MarkdownRenderer from '../../shared/ui/MarkdownRenderer';
import { useToast } from '../../shared/ui/ToastProvider';
import FactoryCodePreview from './FactoryCodePreview';
import FactoryExecutionFileChange from './FactoryExecutionFileChange';
import FactorySkillEvidencePanel from './FactorySkillEvidence';
import type { FactoryCommandRun } from '../../shared/types/factoryProjects';
import { factoryExecutionFailureLabel } from './factoryWorkflowStatus';
function label(action: string, active: boolean) {
  const pairs: Record<string, [string, string]> = {
    'execution-continue': ['正在续接当前任务', '已续接任务'],
    'context-compact': ['正在整理上下文', '已整理上下文'],
    model: ['正在分析下一步', '分析完成'],
    'recovery-analysis': ['正在诊断执行问题', '执行诊断完成'],
    list: ['正在浏览目录', '已浏览目录'],
    read: ['正在读取文件', '已读取文件'],
    read_many: ['正在批量读取文件', '已批量读取文件'],
    write: ['正在写入文件', '已写入文件'],
    mkdir: ['正在创建目录', '已创建目录'],
    command: ['正在运行命令', '已运行命令'],
    run: ['正在运行', '已运行'],
    mcp: ['正在调用工具', '已调用工具'],
    skill: ['正在加载技能', '已加载技能'],
    'delivery-check': ['正在核验交付', '交付核验完成'],
    'strategy-change': ['正在调整策略', '已提示调整策略'],
    mcp_load: ['正在加载工具定义', '已加载工具定义'],
    result: ['正在读取工具结果', '已读取工具结果'],
    task_update: ['正在更新任务事项', '已更新任务事项'],
    artifact_register: ['正在登记文档依据', '已登记文档依据'],
    'connection-retry': ['等待模型连接恢复', '已安排连接重试'],
    'output-truncated': ['模型输出受限', '模型输出受限'],
    'format-retry': ['正在校正操作格式', '已请求校正操作格式'],
    'rate-limit-wait': ['等待模型频率恢复', '等待重试'],
  };
  return pairs[action]?.[active ? 0 : 1] || '执行记录';
}
const statusLabels: Record<string, string> = {
  running: '执行中',
  stopping: '正在停止',
  passed: '成功',
  failed: '失败',
  stopped: '已停止',
  interrupted: '已中断',
  waiting: '待补充',
};
interface ActivityProps {
  run?: FactoryCommandRun;
  projectId?: string;
  runs?: FactoryCommandRun[];
  showRaw?: boolean;
  previewLimit?: number;
  inDialog?: boolean;
  children?: ReactNode;
}

const emptyRuns: FactoryCommandRun[] = [];

export default function FactoryExecutionActivity({
  run,
  projectId,
  runs = emptyRuns,
  showRaw = true,
  previewLimit = 6,
  inDialog = false,
  children,
}: ActivityProps) {
  const [all, setAll] = useState(false);
  const [file, setFile] = useState<{ file: string; content: string }>();
  const [loading, setLoading] = useState('');
  const { showToast } = useToast();
  const activity = useMemo(() => run && factoryOperations(run, runs), [run, runs]);
  async function preview(path: string) {
    if (!projectId) return;
    setLoading(path);
    try {
      setFile(await window.yibiao!.factory.projectReadFile({ id: projectId, file: path }));
    } catch (error) {
      showToast(String(error), 'error');
    } finally {
      setLoading('');
    }
  }
  if (!run || !activity) return null;
  const { items, last } = activity;
  const active = ['running', 'stopping'].includes(run.status);
  const latest =
    active && last
      ? label(last.action, last.phase === 'started')
      : run.status === 'failed'
        ? factoryExecutionFailureLabel(run.error, run.recovery)
        : statusLabels[run.status] || '执行中';
  const raw = showRaw && (
    <DeferredDetails
      className="factory-execution-raw"
      summary={
        <>
          <ChevronRightIcon aria-hidden="true" />
          原始执行日志
        </>
      }
    >
      <pre>{run.output || '暂无日志'}</pre>
    </DeferredDetails>
  );
  const skills = <FactorySkillEvidencePanel trace={run} onPreview={projectId ? (path) => void preview(path) : undefined} />;

  const renderOperation = ({ event, command }: FactoryOperation) => {
    if (command)
      return (
        <li className="factory-execution-operation">
          <details className="factory-tool-receipt factory-command-result" key={command.id}>
            <summary data-active={run.status === 'running' && command.status === 'running'}>
              <CodeIcon />
              <span className="factory-tool-label">
                {['running', 'stopping'].includes(command.status) ? '正在运行' : '已运行'}
              </span>
              <span className="factory-tool-target">
                {command.kind === 'coding' ? command.command : 'npm run ' + command.script}
              </span>
            </summary>
            <div className="factory-tool-receipt-body">
              <small>Shell</small>
              <pre>
                {command.kind === 'coding'
                  ? command.command
                  : '$ npm run ' + command.script + '\n实际脚本：' + command.command}
              </pre>
              <pre>
                {command.output ||
                  command.error ||
                  (['running', 'stopping'].includes(command.status) ? '等待输出…' : '无输出')}
              </pre>
              <footer>
                <time>{new Date(command.finishedAt || command.startedAt).toLocaleTimeString('zh-CN')}</time>
                <span>
                  {statusLabels[command.status]} · 退出码 {command.exitCode ?? '暂无'}
                </span>
              </footer>
            </div>
          </details>
        </li>
      );
    if (!event) return null;
    if (event.action === 'execution-continue' && event.content)
      return (
        <li className="factory-execution-note">
          <MarkdownRenderer allowRawHtml={false}>{event.content}</MarkdownRenderer>
        </li>
      );
    const child = runs.find((item) => item.id === event.commandRunId),
      working = active && (child ? ['running', 'stopping'].includes(child.status) : event.phase === 'started');
    const failed = !event.deferredCheck && (event.success === false || child?.status === 'failed'),
      finished = event.phase === 'completed';
    const classified =
      event.action === 'write'
        ? '修改未保存'
        : factoryExecutionFailureLabel(
            event.error || event.output || child?.error || child?.output,
            event.action === 'recovery-analysis' ? run.recovery : undefined,
          );
    const missingFile = event.action === 'read' && (
      event.failureCode === 'ENOENT' || /ENOENT|no such file|未找到对应文件或目录|未找到文件，请核对/i.test(event.error || '')
    );
    const failureLabel =
      missingFile
        ? '读取时文件不存在'
        : event.action === 'run' && classified === '操作未完成'
          ? '检查未通过'
          : classified;
    const status = event.deferredCheck
      ? '交付前执行'
      : working
        ? '执行中'
        : failed
          ? failureLabel
          : child
            ? statusLabels[child.status]
            : finished
              ? '成功'
              : '已中断';
    const detail =
      event.action === 'command'
        ? event.command || 'Shell命令'
        : event.action === 'run'
          ? 'npm run ' + event.script
          : event.path ||
            factorySkillDisplayName(event.skillName) ||
            [event.server, event.tool].filter(Boolean).join(' / ');
    const diagnostic = ['strategy-change', 'recovery-analysis'].includes(event.action);
    const shortDetail =
      event.action === 'read' ? detail.replace(/^(?:\.\/)?\.factory-skills\/[a-f\d-]+-v\d+\//i, '技能附件 · ') : detail;
    const operationLabel =
      event.skillLoadMode === 'preload'
        ? '执行前载入技能'
        : event.skillLoadMode === 'reuse'
          ? '复用已加载技能'
          : event.reused
            ? '复用检查结果'
            : label(event.action, working);
    const invocation =
      event.action === 'command'
        ? '$ ' + event.command
        : event.action === 'run'
          ? '$ npm run ' + event.script + (event.command ? '\n实际脚本：' + event.command : '')
          : diagnostic
            ? label(event.action, working)
            : event.action + ' ' + (detail || '');
    const output = child
      ? child.output
      : event.skillLoadMode === 'preload'
        ? '已将技能规范附入本轮模型指令。'
        : event.skillLoadMode === 'reuse'
          ? '此版本的技能已加载，本次直接复用。'
          : event.output;
    const showReceipt = event.action !== 'write' || failed || !event.fileChanges?.length;
    return (
      <li className="factory-execution-operation" data-state={working ? 'running' : failed ? 'failed' : 'done'}>
        {showReceipt && (
          <details className="factory-tool-receipt">
            <summary title={detail} data-active={run.status === 'running' && (working || event === items.at(-1)?.event)}>
              <span className="factory-tool-icon" aria-hidden="true">
                {['run', 'command'].includes(event.action) ? (
                  <CodeIcon />
                ) : event.action === 'list' ? (
                  <MagnifyingGlassIcon />
                ) : (
                  <FileTextIcon />
                )}
              </span>
              <span className="factory-tool-label">
                {event.deferredCheck ? '检查已延后' : failed ? failureLabel : operationLabel}
              </span>
              <span className="factory-tool-target">{shortDetail}</span>
            </summary>
            <div className="factory-tool-receipt-body">
              <small>
                {diagnostic
                  ? '执行诊断'
                  : ['run', 'command'].includes(event.action)
                    ? 'Shell'
                    : event.action === 'mcp'
                      ? '工具调用'
                      : '文件工具'}
              </small>
              <pre className="factory-tool-invocation" data-active={working && run.status === 'running'}>
                {invocation}
              </pre>
              {failed && (
                <p className="factory-field-hint">
                  {missingFile
                    ? '当时未找到该文件，可在后续操作中查看是否已新建，或核对路径。'
                    : '此操作没有成功完成，详情见实际输出。'}
                </p>
              )}
              <pre className="factory-tool-output">
                {output !== undefined
                  ? output || event.error || '无输出'
                  : event.error || (working ? '等待输出…' : finished ? '此历史操作没有保存输出快照。' : '操作未执行完。')}
              </pre>
              {event.truncated && !child && <small>操作时内容节选；完整当前文件可从下方打开。</small>}
              {projectId && event.path && ['read', 'write'].includes(event.action) && (
                <span className="factory-execution-path">
                  <button disabled={Boolean(loading)} onClick={() => void preview(event.path!)}>
                    {loading === event.path ? '正在读取…' : '查看当前文件 · ' + event.path}
                  </button>
                </span>
              )}
              <footer>
                <time>{event.at ? new Date(event.at).toLocaleTimeString('zh-CN') : ''}</time>
                <span data-status={status}>
                  {status === '成功' ? '✓ ' : ''}
                  {status}
                  {event.exitCode !== undefined
                    ? ' · 退出码 ' + event.exitCode
                    : child?.exitCode !== undefined
                      ? ' · 退出码 ' + child.exitCode
                      : ''}
                </span>
              </footer>
            </div>
          </details>
        )}
        {event.fileChanges?.map((change) => <FactoryExecutionFileChange key={change.file} {...change} />)}
      </li>
    );
  };

  const renderItem = (item: FactoryOperation) => (
    <Fragment key={item.key}>
      {item.note && (
        <li className="factory-execution-note">
          <MarkdownRenderer allowRawHtml={false}>{item.note}</MarkdownRenderer>
        </li>
      )}
      {renderOperation(item)}
    </Fragment>
  );
  const fullList = (
    <FactoryOperationList key={run.id} items={items} renderItem={renderItem}>
      {inDialog && (active || run.status === 'failed') && (
        <p className="factory-field-hint" role="status">
          {latest}
        </p>
      )}
      {children}
      {run.eventsTruncated && <p className="factory-field-hint">当前显示最近的执行记录，任务结束后可查看完整记录。</p>}
      {skills}
      {raw}
    </FactoryOperationList>
  );

  return (
    <>
      {inDialog ? (
        fullList
      ) : (
        <>
          {skills}
          <details className="factory-execution-activity" open>
            <summary>
              文件与命令 · 执行记录{items.length ? ' · ' + items.length + ' 项操作' : ''}
              <span className="factory-execution-latest" data-active={run.status === 'running'}>
                {run.status === 'passed' ? '本轮成功' : latest}
              </span>
            </summary>
            <div className="factory-execution-body">
              {items.length > previewLimit && (
                <button type="button" className="factory-tools-expand" aria-haspopup="dialog" onClick={() => setAll(true)}>
                  查看全部操作
                </button>
              )}
              <ol>{items.slice(-previewLimit).map(renderItem)}</ol>
              {!items.length && <p>等待执行器提供操作记录。</p>}
              {raw}
            </div>
          </details>
          <AppDialog
            open={all}
            onOpenChange={setAll}
            title="操作记录"
            description={latest}
            cardClassName="factory-page factory-req-dialog factory-operation-dialog"
          >
            {fullList}
          </AppDialog>
        </>
      )}
      {file && <FactoryCodePreview {...file} onClose={() => setFile(undefined)} />}
    </>
  );
}
