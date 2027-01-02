import { type ReactNode, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import type { CodeGenerationAnalysis, CodeGenerationFile, CodeGenerationState } from '../types';

interface SourceFileWorkspaceProps {
  analysis: CodeGenerationAnalysis;
  selectedPaths: string[];
  sortMode: CodeGenerationState['sortMode'];
  disabled?: boolean;
  onChange: (selectedPaths: string[], sortMode?: CodeGenerationState['sortMode']) => void;
}

interface DirectoryNode {
  name: string;
  path: string;
  directories: DirectoryNode[];
  files: CodeGenerationFile[];
}

interface DirectoryAccumulator {
  name: string;
  path: string;
  directories: Map<string, DirectoryAccumulator>;
  files: CodeGenerationFile[];
}

const comparePath = new Intl.Collator('zh-CN').compare;

function buildTree(files: CodeGenerationFile[]): DirectoryNode {
  const root: DirectoryAccumulator = { name: '项目根目录', path: '', directories: new Map(), files: [] };
  for (const file of files) {
    const segments = file.path.split('/');
    let current = root;
    segments.slice(0, -1).forEach((segment) => {
      const nextPath = current.path ? `${current.path}/${segment}` : segment;
      if (!current.directories.has(segment)) {
        current.directories.set(segment, { name: segment, path: nextPath, directories: new Map(), files: [] });
      }
      current = current.directories.get(segment)!;
    });
    current.files.push(file);
  }

  const finalize = (node: DirectoryAccumulator): DirectoryNode => ({
    name: node.name,
    path: node.path,
    directories: Array.from(node.directories.values()).sort((a, b) => comparePath(a.name, b.name)).map(finalize),
    files: [...node.files].sort((a, b) => comparePath(a.path, b.path)),
  });
  return finalize(root);
}

function directoryFiles(node: DirectoryNode): CodeGenerationFile[] {
  return [...node.files, ...node.directories.flatMap(directoryFiles)];
}

function filterTree(node: DirectoryNode, query: string): DirectoryNode | null {
  if (!query) return node;
  const normalized = query.toLowerCase();
  const directories = node.directories.map((child) => filterTree(child, query)).filter(Boolean) as DirectoryNode[];
  const files = node.files.filter((file) => `${file.path} ${file.category} ${file.extension}`.toLowerCase().includes(normalized));
  if (!directories.length && !files.length && !node.path.toLowerCase().includes(normalized)) return null;
  return { ...node, directories, files };
}

function TriStateCheckbox({ checked, mixed, label, disabled, onChange }: {
  checked: boolean;
  mixed: boolean;
  label: string;
  disabled?: boolean;
  onChange: () => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = mixed;
  }, [mixed]);
  return <input ref={ref} type="checkbox" checked={checked} aria-label={label} disabled={disabled} onChange={onChange} />;
}

type SourceRow = { depth: number } & ({ dir: DirectoryNode; files: CodeGenerationFile[] } | { file: CodeGenerationFile });

function flattenTree(root: DirectoryNode | null, expanded: Set<string>, searching: boolean) {
  const rows: SourceRow[] = [];
  function visit(node: DirectoryNode, depth: number) {
    for (const dir of node.directories) {
      rows.push({ depth, dir, files: directoryFiles(dir) });
      if (searching || expanded.has(dir.path)) visit(dir, depth + 1);
    }
    for (const file of node.files) rows.push({ depth, file });
  }
  if (root) visit(root, 0);
  return rows;
}

// Bulk selection and searches can produce thousands of rows in either column.
// Keep the native scroll range and mount only nearby rows.
function FileRows<T>({ rows, height, className, label, render, empty }: {
  rows: T[]; height: number; className: string; label: string; render: (row: T, index: number) => ReactNode; empty: string;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(16);
  const [top, setTop] = useState(0);
  useEffect(() => {
    const element = host.current!;
    const observer = new ResizeObserver(() => setVisible(Math.ceil(element.clientHeight / height)));
    observer.observe(element);
    return () => observer.disconnect();
  }, [height]);
  const start = Math.max(0, Math.min(top, rows.length - visible) - 6);
  const portion = rows.slice(start, start + visible + 12);
  return <div className={className} role="region" aria-label={label} tabIndex={0} ref={host}
    onScroll={event => setTop(Math.floor(event.currentTarget.scrollTop / height))}>
    {rows.length ? <div style={{ height: rows.length * height, flex: 'none', paddingTop: start * height, boxSizing: 'border-box' }}>
      {portion.map((item, index) => render(item, start + index))}
    </div> : <div className="code-source-empty">{empty}</div>}
  </div>;
}

export function SourceFileWorkspace({ analysis, selectedPaths, sortMode, disabled, onChange }: SourceFileWorkspaceProps) {
  const [query, setQuery] = useState('');
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const selected = useMemo(() => new Set(selectedPaths), [selectedPaths]);
  const byPath = useMemo(() => new Map(analysis.candidates.map((file) => [file.path, file])), [analysis.candidates]);
  const selectedFiles = useMemo(() => selectedPaths.map((filePath) => byPath.get(filePath)).filter(Boolean) as CodeGenerationFile[], [byPath, selectedPaths]);
  const tree = useMemo(() => buildTree(analysis.candidates), [analysis.candidates]);
  const [expanded, setExpanded] = useState(() => new Set(tree.directories.length === 1 && !tree.files.length ? [tree.directories[0].path] : []));
  const search = useDeferredValue(query.trim());
  const visibleTree = useMemo(() => filterTree(tree, search), [search, tree]);
  const rows = useMemo(() => flattenTree(visibleTree, expanded, Boolean(search)), [visibleTree, expanded, search]);
  const matches = useMemo(() => search ? (visibleTree ? directoryFiles(visibleTree) : []) : analysis.candidates, [search, visibleTree, analysis.candidates]);
  const bulkDisabled = disabled || !matches.length || search !== query.trim();
  const extensionStats = useMemo(() => {
    const stats = new Map<string, { extension: string; totalFiles: number; totalLines: number; selectedFiles: number; selectedLines: number; paths: string[] }>();
    analysis.candidates.forEach((file) => {
      const current = stats.get(file.extension) || { extension: file.extension, totalFiles: 0, totalLines: 0, selectedFiles: 0, selectedLines: 0, paths: [] };
      current.totalFiles += 1;
      current.totalLines += file.line_count;
      current.paths.push(file.path);
      if (selected.has(file.path)) {
        current.selectedFiles += 1;
        current.selectedLines += file.line_count;
      }
      stats.set(file.extension, current);
    });
    return Array.from(stats.values()).sort((a, b) => b.totalLines - a.totalLines || a.extension.localeCompare(b.extension));
  }, [analysis.candidates, selected]);

  const update = (next: Iterable<string>, nextSortMode = sortMode) => onChange(Array.from(new Set(next)), nextSortMode);
  const changeMatching = (action: 'select' | 'remove' | 'toggle') => {
    const next = new Set(selectedPaths);
    for (const file of matches) {
      if (action === 'remove' || (action === 'toggle' && selected.has(file.path))) next.delete(file.path);
      else next.add(file.path);
    }
    update(next);
  };
  const toggleFile = (filePath: string) => {
    const next = new Set(selectedPaths);
    if (next.has(filePath)) next.delete(filePath);
    else next.add(filePath);
    update(next);
  };
  const toggleDirectory = (node: DirectoryNode) => {
    const paths = directoryFiles(node).map((file) => file.path);
    const next = new Set(selectedPaths);
    const allSelected = paths.every((filePath) => next.has(filePath));
    paths.forEach((filePath) => allSelected ? next.delete(filePath) : next.add(filePath));
    update(next);
  };
  const toggleExpanded = (directoryPath: string) => {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(directoryPath)) next.delete(directoryPath);
      else next.add(directoryPath);
      return next;
    });
  };
  const moveFile = (from: number, to: number) => {
    if (to < 0 || to >= selectedPaths.length || from === to) return;
    const next = [...selectedPaths];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    update(next, 'manual');
  };

  return (
    <div className="code-source-workspace">
      <section className="code-source-composition" aria-label="源码类型构成">
        <div className="code-source-composition-head">
          <div><strong>文件类型</strong><span>点击后缀可整类纳入或排除</span></div>
          <span>已选 {selectedFiles.length.toLocaleString()} 个文件，{selectedFiles.reduce((sum, file) => sum + file.line_count, 0).toLocaleString()} 行</span>
        </div>
        <div className="code-source-extension-list">
          {extensionStats.map((item) => {
            const allSelected = item.selectedFiles === item.totalFiles;
            return (
              <button
                type="button"
                className={item.selectedFiles ? 'is-selected' : ''}
                aria-pressed={allSelected || (item.selectedFiles ? 'mixed' : false)}
                title={`${item.selectedLines.toLocaleString()} / ${item.totalLines.toLocaleString()} 行`}
                disabled={disabled}
                onClick={() => {
                  const next = new Set(selectedPaths);
                  item.paths.forEach((filePath) => allSelected ? next.delete(filePath) : next.add(filePath));
                  update(next);
                }}
                key={item.extension}
              >
                <strong>{item.extension || '无后缀'}</strong>
                <span>{item.selectedFiles}/{item.totalFiles} 文件</span>
                <small>{item.selectedLines.toLocaleString()}/{item.totalLines.toLocaleString()} 行</small>
              </button>
            );
          })}
        </div>
      </section>

      <div className="code-source-columns">
        <section className="code-source-tree-panel">
          <div className="code-source-panel-head">
            <div><strong>项目目录</strong></div>
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索路径、类型或后缀" aria-label="搜索源码文件" />
          </div>
          <div className="code-source-bulk-actions">
            <button type="button" disabled={bulkDisabled} onClick={() => changeMatching('select')}>{search ? '全选匹配' : '全选'}</button>
            <button type="button" disabled={bulkDisabled || !selectedPaths.length} onClick={() => changeMatching('remove')}>{search ? '移除匹配' : '清空'}</button>
            <button type="button" disabled={bulkDisabled} onClick={() => changeMatching('toggle')}>{search ? '反选匹配' : '反选'}</button>
            <span>{search !== query.trim() ? '搜索中…' : `${search ? '匹配' : '共'} ${matches.length.toLocaleString()} 个文件`}</span>
          </div>
          <FileRows key={search} className="code-source-tree" rows={rows} label="项目源码目录树" height={34} empty="没有匹配的源码文件"
            render={row => {
              const style = { height: 34, marginLeft: Math.min(row.depth, 6) * 12 };
              if ('file' in row) {
                const { file } = row;
                return (
                  <label style={style} className="code-source-tree-row is-file" key={file.path} title={file.path}>
                    <span className="code-source-tree-spacer" />
                    <input type="checkbox" aria-label={file.path} checked={selected.has(file.path)} disabled={disabled} onChange={() => toggleFile(file.path)} />
                    <span className="code-source-language">{file.extension.replace('.', '').toUpperCase()}</span>
                    <strong>{file.path.split('/').pop()}</strong>
                    <small>{file.line_count} 行</small>
                  </label>
                );
              }
              const { dir, files } = row;
              const count = files.reduce((n, file) => n + Number(selected.has(file.path)), 0);
              const open = Boolean(search) || expanded.has(dir.path);
              return <div className="code-source-tree-row is-directory" style={style} key={dir.path}>
                <button type="button" className="code-source-tree-disclosure" onClick={() => toggleExpanded(dir.path)}
                  disabled={Boolean(search)} aria-expanded={open} aria-label={`${open ? '折叠' : '展开'}目录 ${dir.path}`}>{open ? '⌄' : '›'}</button>
                <TriStateCheckbox checked={count > 0 && count === files.length} mixed={count > 0 && count < files.length}
                  label={`选择目录 ${dir.path}`} disabled={disabled} onChange={() => toggleDirectory(dir)} />
                <button type="button" className="code-source-tree-name" title={dir.path} disabled={Boolean(search)} onClick={() => toggleExpanded(dir.path)}>{dir.name}</button>
                <span>{count}/{files.length}</span>
              </div>;
            }} />
        </section>
        <section className="code-source-order-panel">
          <div className="code-source-panel-head">
            <div><strong>已选文件</strong></div>
            <div className="code-source-sort" role="group" aria-label="源码排序方式">
              {([['smart', '入口优先'], ['path', '路径排序'], ['manual', '手动排序']] as Array<[CodeGenerationState['sortMode'], string]>).map(([value, label]) => (
                <button type="button" aria-pressed={sortMode === value} className={sortMode === value ? 'is-active' : ''} disabled={disabled} onClick={() => update(selectedPaths, value)} key={value}>{label}</button>
              ))}
            </div>
          </div>
          <FileRows className="code-source-order-list" rows={selectedFiles} height={62} label="已选文件顺序" empty="请先勾选源码文件"
            render={(file, index) => (
              <div
                className="code-source-order-row" style={{ height: 58, marginBottom: 4, boxSizing: 'border-box' }}
                draggable={!disabled}
                onDragStart={() => setDragIndex(index)} onDragEnd={() => setDragIndex(null)}
                onDragOver={(event) => event.preventDefault()}
                onDrop={() => { if (dragIndex !== null) moveFile(dragIndex, index); setDragIndex(null); }}
                key={file.path}
              >
                <span className="code-source-order-index">{index + 1}</span>
                <div>
                  <strong title={file.path}>{file.path}</strong>
                  <small>{file.category}，{file.line_count} 行{index === 0 ? '，首页起点' : index === selectedFiles.length - 1 ? '，末页终点' : ''}</small>
                </div>
                <div className="code-source-order-actions">
                  <button type="button" aria-label={`上移 ${file.path}`} disabled={disabled || index === 0} onClick={() => moveFile(index, index - 1)}>↑</button>
                  <button type="button" aria-label={`下移 ${file.path}`} disabled={disabled || index === selectedFiles.length - 1} onClick={() => moveFile(index, index + 1)}>↓</button>
                  <button type="button" aria-label={`移除 ${file.path}`} disabled={disabled} onClick={() => toggleFile(file.path)}>移除</button>
                </div>
              </div>
            )} />
        </section>
      </div>
    </div>
  );
}
