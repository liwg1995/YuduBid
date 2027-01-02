import { memo, useDeferredValue, useMemo, useState } from 'react';
import { ChevronRightIcon, FileIcon } from '@radix-ui/react-icons';
import type { FactoryProjectFiles } from '../../shared/types/factoryProjects';

export default memo(function FactoryProjectFilesPanel({ directory, files, current, busy, onFolder, onFile }: {
  directory: string;
  files?: FactoryProjectFiles;
  current?: string;
  busy: boolean;
  onFolder: (value: string) => void;
  onFile: (value: string) => void;
}) {
  const [search, setSearch] = useState('');
  const query = useDeferredValue(search.trim().toLowerCase());
  const visible = useMemo(() => files?.items.filter(item => item.name.toLowerCase().includes(query)) || [], [files, query]);
  return <aside className="factory-panel factory-project-files">
    <div className="factory-preview-header">
      <h2>项目文件</h2>
      {directory && <button disabled={busy} onClick={() => onFolder(directory.split('/').slice(0, -1).join('/'))}>上级目录</button>}
    </div>
    <small title={directory}>{directory || '项目根目录'}</small>
    <input type="search" aria-label="查找当前目录" placeholder="查找当前目录" value={search} onChange={event => setSearch(event.target.value)} />
    <div className="factory-project-file-list">
      {visible.map(item => <button key={item.path} title={item.path} disabled={busy} aria-current={current === item.path ? 'true' : undefined}
        onClick={() => item.directory ? onFolder(item.path) : onFile(item.path)}>
        {item.directory ? <ChevronRightIcon /> : <FileIcon />}<span>{item.directory ? item.name + '/' : item.name}</span>
      </button>)}
      {!visible.length && <p className="factory-field-hint">{query ? '没有匹配的文件' : '当前目录没有可查看的文件'}</p>}
      {files?.truncated && <p>本目录只展示前 500 项。</p>}
    </div>
    <p className="factory-field-hint">已隐藏依赖、构建目录、环境密钥及符号链接。</p>
  </aside>;
})
