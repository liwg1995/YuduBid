import { AppDialog, useToast } from '../../../shared/ui';
import TaskProgressSummary from '../../../shared/ui/TaskProgressSummary';

export interface ExpansionExportProgress {
  status: 'running' | 'success' | 'error';
  percent: number;
  message: string;
  filePath?: string;
  warnings?: string[];
}

export default function ExpansionWordExportProgress({ progress, onClose }: {
  progress: ExpansionExportProgress;
  onClose: () => void;
}) {
  const { showToast } = useToast();
  const running = progress.status === 'running';
  const failed = progress.status === 'error';
  const filePath = progress.filePath;
  const showFile = async (filePath: string) => {
    try {
      await window.yibiao?.export.showExportFile(filePath);
    } catch (error) {
      showToast(error instanceof Error ? error.message : '无法打开导出文件所在文件夹', 'error');
    }
  };

  return <AppDialog open preventClose={running} onOpenChange={open => { if (!open && !running) onClose(); }}
    title={running ? '正在导出 Word' : failed ? 'Word 导出失败' : 'Word 导出完成'}
    description={<span className="expansion-word-export-message" role={failed ? 'alert' : 'status'}>{progress.message}</span>}
    cardClassName="expansion-word-export-dialog"
    actions={running ? undefined : <button type="button" className="secondary-action" onClick={onClose}>关闭</button>}>
    <div className="expansion-word-export-body">
      <TaskProgressSummary label="导出进度" percent={progress.percent}
        status={running ? 'active' : failed ? 'exception' : 'normal'} showInterruptedProgress />
      {filePath && <div className="expansion-word-export-location">
        <span>导出路径</span>
        <button type="button" className="expansion-word-export-path" title="打开文件所在文件夹"
          onClick={() => void showFile(filePath)}>
          {filePath}
        </button>
    </div>}
    {Boolean(progress.warnings?.length) && <ul className="expansion-word-export-warnings">
      {progress.warnings?.map((warning, index) => <li key={index}>{warning}</li>)}
    </ul>}
    </div>
  </AppDialog>;
}
