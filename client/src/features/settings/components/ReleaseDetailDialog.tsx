import { useMemo, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import {
  ArchiveIcon, CalendarIcon, CheckCircledIcon, Cross2Icon, DesktopIcon, DownloadIcon, ExclamationTriangleIcon,
  ExternalLinkIcon, ReloadIcon, UpdateIcon,
} from '@radix-ui/react-icons';
import type { LatestReleaseInfo } from '../../../shared/types';
import { useCollectionPage } from '../../../shared/ui/CollectionPagination';
import UpdateEmblem from '../../../shared/ui/UpdateEmblem';
import { compareReleaseVersions } from '../../../shared/utils/releaseVersion.mjs';
import type { ReleaseDownloadState, ReleaseHistoryItem } from '../types';
import ReleaseNotes from './ReleaseNotes';
import { ReleaseSource } from './UpdateChannel';
import './releaseDetail.css';

interface ReleaseDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  currentVersion: string;
  latest: LatestReleaseInfo;
  history: ReleaseHistoryItem[];
  historyLoading: boolean;
  historyError: boolean;
  download: ReleaseDownloadState;
  packageSize: number;
  canDownload: boolean;
  checking: boolean;
  onRefresh: () => void;
  onBrowserDownload: () => void;
  onDownload: () => void;
  onCancel: () => void;
  onInstall: () => void;
  onShowFile: () => void;
}

function versionLabel(value: string) {
  return value ? 'v' + value.trim().replace(/^v/i, '') : '…';
}

function releaseDate(value: string) {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toLocaleDateString('zh-CN', { dateStyle: 'long' }) : '';
}

function formatBytes(value?: number): string {
  const bytes = Number(value || 0);
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let size = bytes;
  let unitIndex = 0;
  while (size >= 1024 && unitIndex < units.length - 1) {
    size /= 1024;
    unitIndex += 1;
  }
  return `${size >= 10 || unitIndex === 0 ? size.toFixed(0) : size.toFixed(1)} ${units[unitIndex]}`;
}

function DownloadProgress({ state }: { state: ReleaseDownloadState }) {
  const known = state.total > 0;
  const percent = Math.floor(state.percent);
  const title = state.transferred > 0 && percent < 100 ? '正在下载 ' + versionLabel(state.version) : state.message;
  return (
    <div className="release-download-progress is-downloading">
      <div className="release-progress-label">
        <strong>{title}</strong>
        {known && <b>{percent}%</b>}
      </div>
      <div className="release-progress-track" role="progressbar" aria-label="安装包下载进度"
        aria-valuemin={0} aria-valuemax={100} aria-valuenow={known ? percent : undefined}>
        <span style={known ? { width: state.percent + '%' } : undefined} />
      </div>
      <div className="release-progress-label">
        <span className="release-progress-bytes">
          {known ? `${formatBytes(state.transferred)} / ${formatBytes(state.total)}` : `已下载 ${formatBytes(state.transferred)}`}
        </span>
        {state.bytesPerSecond > 0 && <span className="release-progress-speed">{formatBytes(state.bytesPerSecond)}/s</span>}
      </div>
    </div>
  );
}

function ReleaseFooter({ latest, currentVersion, canDownload, packageSize, download, checking,
  onRefresh, onBrowserDownload, onDownload, onCancel, onInstall, onShowFile }: ReleaseDialogProps) {
  const { status } = download;
  const active = status === 'downloading';
  const installing = status === 'installing';
  const ready = status === 'downloaded' || installing;
  const error = status === 'error';
  const platform = window.yibiao?.platform || latest.platform;
  const linux = platform === 'linux';
  const dmg = platform === 'darwin' && /\.dmg$/i.test(download.fileName);
  const size = download.total || packageSize;
  const file = ready ? download.fileName : latest.download_name;
  const version = versionLabel(latest.version);
  const current = currentVersion && compareReleaseVersions(latest.version, currentVersion) <= 0;
  const unavailable = latest.syncPending ? latest.syncMessage || '更新渠道正在同步，请稍后刷新。'
    : !currentVersion ? '正在读取当前版本…' : current ? '当前已是最新版本' : '当前系统的安装包尚未发布，请稍后刷新。';
  const primaryLabel = installing ? '启动中…' : ready ? (linux ? '打开安装包' : '立即安装')
    : error ? '重新下载' : '下载更新';
  const PrimaryIcon = ready ? UpdateIcon : error ? ReloadIcon : DownloadIcon;
  return (
    <footer className="release-footer">
      <div className="release-transfer">
        {!canDownload ? (
          <div className="release-detail-build-state" role="status">
            <UpdateIcon aria-hidden="true" />{unavailable}
          </div>
        ) : active ? (
          <DownloadProgress state={download} />
        ) : error ? (
          <div className="release-failure" role="alert">
            <ExclamationTriangleIcon aria-hidden="true" />
            <div><strong>下载失败</strong><p>{download.message}</p></div>
          </div>
        ) : (
          <div className={`release-package${ready ? ' is-ready' : ''}`}>
            {ready ? <CheckCircledIcon aria-hidden="true" /> : <ArchiveIcon aria-hidden="true" />}
            <div>
              <strong>{installing ? download.message : ready ? '安装包已准备好' : '适用于当前设备'}</strong>
              <span className="release-package-name" title={download.filePath || file}>{file || `安装包 ${version}`}</span>
            </div>
            {ready ? (
              <button type="button" onClick={onShowFile}>打开安装包位置<ExternalLinkIcon aria-hidden="true" /></button>
            ) : size > 0 && <b className="release-package-size">{formatBytes(size)}</b>}
          </div>
        )}
        {ready && dmg && <p>请先保存工作。点击“立即安装”后应用将退出，请将镜像中的应用拖入“应用程序”。</p>}
        {ready && linux && <p>请先保存工作。打开安装包后退出应用，再在系统安装器中确认升级。也可打开安装包位置手动安装。</p>}
      </div>
      <div className="release-detail-actions">
        {active ? (
          <>
            <Dialog.Close type="button" className="release-link">关闭窗口</Dialog.Close>
            <button type="button" className="secondary-action" onClick={onCancel} disabled={download.percent >= 100}>
              <Cross2Icon aria-hidden="true" />取消下载
            </button>
          </>
        ) : (
          <>
            <button type="button" className="release-link" onClick={onRefresh} disabled={checking || installing}>
              <ReloadIcon className={checking ? 'is-spinning' : ''} aria-hidden="true" />{checking ? '刷新中…' : '刷新状态'}
            </button>
            {canDownload && <button type="button" className="release-link" onClick={onBrowserDownload}
              disabled={checking || installing} title={`在浏览器中下载 ${version}`}>
              <ExternalLinkIcon aria-hidden="true" />浏览器下载
            </button>}
            <Dialog.Close type="button" className="secondary-action">{installing ? '关闭' : '稍后再说'}</Dialog.Close>
            {canDownload && <button type="button" className="primary-action" disabled={checking || installing}
              onClick={ready ? onInstall : onDownload}>
              <PrimaryIcon className={installing ? 'is-spinning' : ''} aria-hidden="true" />{primaryLabel}
              {!ready && <span>{version}</span>}
            </button>}
          </>
        )}
      </div>
    </footer>
  );
}

function ReleaseHistory({ history, latest, currentVersion, historyLoading, historyError }: ReleaseDialogProps) {
  const [selection, setSelection] = useState(latest.version);
  const versions = useMemo(() => {
    const entries = new Map<string, ReleaseHistoryItem>([[latest.version, latest]]);
    for (const item of history) {
      if (compareReleaseVersions(item.version, currentVersion) > 0 && compareReleaseVersions(item.version, latest.version) < 0) {
        entries.set(item.version, item);
      }
    }
    return [...entries.values()].sort((a, b) => compareReleaseVersions(b.version, a.version));
  }, [currentVersion, latest, history]);
  const index = Math.max(0, versions.findIndex(entry => entry.version === selection));
  const selected = versions[index];
  const page = useCollectionPage(versions, {
    label: '版本记录', compact: true, pageSize: 5,
    selection: { index, onSelect: position => setSelection(versions[position].version) },
  });
  return (
    <>
      {historyLoading && <div className="release-history-message" role="status">正在读取版本记录…</div>}
      {historyError && <div className="release-history-message" role="status">历史记录暂不可用，仍可查看最新版。</div>}
      {versions.length > 1 && (
        <div className="release-history">
          <div className="release-version-route" role="group" aria-label="选择版本查看更新说明">
            {page.items.map(entry => (
              <button type="button" key={entry.version} aria-pressed={selected.version === entry.version}
                title={releaseDate(entry.published_at)} onClick={() => setSelection(entry.version)}>
                {versionLabel(entry.version)}{entry.version === latest.version && <small>最新</small>}
              </button>
            ))}
          </div>
          {page.pagination}
        </div>
      )}
      <ReleaseNotes key={selected.version} release={selected}
        historyDate={selected.version === latest.version ? '' : releaseDate(selected.published_at)} />
    </>
  );
}

export default function ReleaseDetailDialog(props: ReleaseDialogProps) {
  const { latest, currentVersion, download } = props;
  const date = releaseDate(latest.published_at);
  const system = latest.platform || window.yibiao?.platform;
  const architecture = latest.arch === 'arm64' ? 'ARM64' : latest.arch;
  const device = [system === 'darwin' ? 'macOS' : system === 'win32' ? 'Windows' : system === 'linux' ? 'Linux' : '', architecture].filter(Boolean).join(' ');
  return (
    <Dialog.Root open={props.open} onOpenChange={props.onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="content-regenerate-modal release-backdrop" />
        <Dialog.Content className="release-detail-card release-dialog">
          <header className="release-banner">
            <UpdateEmblem />
            <div className="release-banner-info">
              <Dialog.Title>版本更新 <strong>{versionLabel(latest.version)}</strong></Dialog.Title>
              <Dialog.Description>
                <span className="release-meta-current">当前版本 <b>{versionLabel(currentVersion)}</b></span>
                {date && <span className="release-meta-date"><CalendarIcon aria-hidden="true" />{date}</span>}
                {device && <span className="release-meta-device"><DesktopIcon aria-hidden="true" />{device}</span>}
                <ReleaseSource className="release-meta-source" releaseSource={latest.source} downloadSource={download.source} />
              </Dialog.Description>
            </div>
            <Dialog.Close className="release-detail-close" type="button" aria-label="关闭更新详情">
              <Cross2Icon aria-hidden="true" />
            </Dialog.Close>
          </header>
          <ReleaseHistory {...props} />
          <ReleaseFooter {...props} />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
