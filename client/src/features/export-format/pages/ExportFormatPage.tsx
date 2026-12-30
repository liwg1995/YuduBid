import { contentArea, restoreTableDefaults, tableGeometry } from '../../../shared/utils/templateTable.mjs';
import { isCurrentWordExportEvent, requireWordExportSuccess } from '../../../shared/utils/wordExportFeedback';
import type { TableLength } from '../../../shared/types/exportFormat';
import { BufferedNumberInput } from '../../../shared/ui/BufferedNumberInput';
import * as Dialog from '@radix-ui/react-dialog';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { AppSwitch, FloatingToolbar, useAppDialog, useToast } from '../../../shared/ui';
import { getStoredUiAppearance } from '../../../shared/uiAppearance';
import { registerNavigationBlocker } from '../../../shared/navigationBlocker';
import { handleTabListKeyDown } from '../../../shared/utils/keyboardTabs';
import TaskProgressSummary from '../../../shared/ui/TaskProgressSummary';
import DockedActionBar from '../../../shared/ui/DockedActionBar';
import type { FloatingToolbarGroup } from '../../../shared/ui';
import type {
  BodyTextStyleConfig,
  CoverStyleConfig,
  ExportFormatConfig,
  HeadingBorderConfig,
  HeadingNumberingFormat,
  HeadingStyleConfig,
  ImageStyleConfig,
  LineSpacingMode,
  LineSpacingUnit,
  ListStyle,
  OrderedListStyle,
  ParagraphSpacingUnit,
  PageSetupConfig,
  PaperSize,
  TableCellStyleConfig,
  TableStyleConfig,
} from '../../../shared/types/exportFormat';
import {
  ALIGNMENT_OPTIONS,
  ALIGNMENT_TO_CSS,
  DEFAULT_EXPORT_FORMAT,
  FONT_OPTIONS,
  FONT_TO_CSS,
  HEADING_LEVEL_LABELS,
  HEADING_NUMBERING_FORMAT_OPTIONS,
  LINE_SPACING_MODE_OPTIONS,
  LIST_STYLE_OPTIONS,
  ORDERED_LIST_STYLE_OPTIONS,
  PARAGRAPH_SPACING_UNIT_OPTIONS,
  PAPER_DIMENSIONS,
  PAPER_SIZES,
  SIZE_OPTIONS,
  SIZE_TO_PT,
} from '../../../shared/types/exportFormat';
import { buildExportFormatCssVars } from '../../../shared/utils/exportFormatCss';
import { formatOutlineNumber, formatOutlineTitle } from '../../../shared/utils/outlineNumbering';
import type { OutlineItem, WordExportProgressEvent } from '../../../shared/types';
import {
  EXPORT_LAYOUT_PRESETS,
  EXPORT_THEME_PRESETS,
  applyExportLayoutPreset,
  applyExportThemePreset,
} from '../exportFormatPresets';
import './modernExportTemplate.css';
import './templateEditorDesign.css';

const templateNameRequiredMessage = '请填写模板名称后再保存。';

type TemplateTab = 'quick' | 'layout' | 'cover' | 'heading' | 'body' | 'table' | 'image';
type TableCellStyleKey = 'header_row' | 'first_column' | 'body_cell';

interface ExportFormatPageProps {
  mode?: 'create' | 'edit';
  templateId?: string | null;
  onBack?: () => void;
}

const templateTabs: Array<{ id: TemplateTab; label: string }> = [
  { id: 'quick', label: '快捷设置' },
  { id: 'layout', label: '布局设置' },
  { id: 'cover', label: '封皮' },
  { id: 'heading', label: '标题样式' },
  { id: 'body', label: '正文样式' },
  { id: 'table', label: '表格样式' },
  { id: 'image', label: '图片设置' },
];

const modernTabDescriptions: Record<TemplateTab, string> = {
  quick: '模板名称与推荐配置',
  layout: '纸张、页边距与页码',
  cover: '封面信息与样式',
  heading: '层级标题与编号',
  body: '段落、字体与列表',
  table: '表格边框与单元格',
  image: '图片尺寸与题注',
};

interface ExportProgressState {
  open: boolean;
  running: boolean;
  progress: number;
  message: string;
  warnings: string[];
  mermaidCount: number;
  filePath?: string;
  error?: string;
}

const initialExportProgress: ExportProgressState = {
  open: false,
  running: false,
  progress: 0,
  message: '',
  warnings: [],
  mermaidCount: 0,
};

interface PreviewViewportSize {
  width: number;
  height: number;
}

interface PreviewBlock {
  id: string;
  content: ReactNode;
  startsNewPage?: boolean;
  fallbackHeight: number;
}

interface PreviewPaginationMetrics {
  bodyHeight: number;
  blockHeights: Record<string, number>;
}

const CSS_MM_TO_PX = 96 / 25.4;

function getPreviewPaperSize(config: ExportFormatConfig) {
  const dims = PAPER_DIMENSIONS[config.page.paper_size as PaperSize] || PAPER_DIMENSIONS.a4;
  const landscape = config.page.orientation === 'landscape';

  return {
    widthPx: (landscape ? dims.height : dims.width) * CSS_MM_TO_PX,
    heightPx: (landscape ? dims.width : dims.height) * CSS_MM_TO_PX,
  };
}

function arePreviewBlockHeightsEqual(left: Record<string, number>, right: Record<string, number>) {
  const leftKeys = Object.keys(left);
  const rightKeys = Object.keys(right);
  return leftKeys.length === rightKeys.length && leftKeys.every((key) => left[key] === right[key]);
}

function collectLeafItems(items: OutlineItem[]): OutlineItem[] {
  return items.flatMap((item) => item.children?.length ? collectLeafItems(item.children) : [item]);
}

function countMermaidDiagrams(content: string) {
  const mermaidBlocks = (String(content || '').match(/```mermaid[\s\S]*?```/gi) || []).length;
  const mermaidInkImages = (String(content || '').match(/https:\/\/mermaid\.ink\/img\//gi) || []).length;
  return mermaidBlocks + mermaidInkImages;
}

function countOutlineMermaidDiagrams(items: OutlineItem[]) {
  return collectLeafItems(items).reduce((sum, item) => sum + countMermaidDiagrams(item.content || ''), 0);
}

function hasGeneratedContent(items: OutlineItem[]) {
  return collectLeafItems(items).some((item) => String(item.content || '').trim());
}

function mergeFontOptions(...groups: Array<readonly string[]>): string[] {
  const seen = new Set<string>();
  const merged: string[] = [];

  groups.forEach((group) => {
    group.forEach((font) => {
      const name = String(font || '').trim();
      if (!name || seen.has(name)) return;
      seen.add(name);
      merged.push(name);
    });
  });

  return merged;
}

function collectConfigFonts(config: ExportFormatConfig): string[] {
  return [
    config.page.header_font,
    config.page.footer_font,
    ...config.headings.map((heading) => heading.font),
    config.body_text.font,
    config.table.header_row.font,
    config.table.first_column.font,
    config.table.body_cell.font,
    config.image.caption_font,
  ].filter(Boolean);
}

interface FontPickerProps {
  value: string;
  options: string[];
  onChange: (value: string) => void;
}

function FontPicker({ value, options, onChange }: FontPickerProps) {
  const [open, setOpen] = useState(false);
  const [searchDirty, setSearchDirty] = useState(false);
  const filteredOptions = useMemo(() => {
    const query = value.trim().toLowerCase();
    if (!searchDirty || !query) return options;
    return options.filter((font) => font.toLowerCase().includes(query));
  }, [options, searchDirty, value]);

  const pickFont = (font: string) => {
    onChange(font);
    setSearchDirty(false);
    setOpen(false);
  };

  return (
    <div className="font-picker" onBlur={(event) => {
      const nextFocus = event.relatedTarget;
      if (!(nextFocus instanceof Node) || !event.currentTarget.contains(nextFocus)) {
        setOpen(false);
        setSearchDirty(false);
      }
    }}>
      <input
        className="font-picker-input"
        type="text"
        value={value}
        onFocus={() => {
          setOpen(true);
          setSearchDirty(false);
        }}
        onChange={(event) => {
          onChange(event.target.value);
          setOpen(true);
          setSearchDirty(true);
        }}
        placeholder="输入或选择字体"
        spellCheck={false}
        role="combobox"
        aria-expanded={open}
      />
      {open && (
        <div className="font-picker-menu" role="listbox">
          <div className="font-picker-summary">
            {searchDirty ? `匹配 ${filteredOptions.length} 个字体` : `共 ${options.length} 个字体，输入可搜索`}
          </div>
          {filteredOptions.length > 0 ? filteredOptions.map((font) => (
            <button
              key={font}
              type="button"
              className={`font-picker-option${font === value ? ' is-selected' : ''}`}
              onMouseDown={(event) => {
                event.preventDefault();
                pickFont(font);
              }}
              role="option"
              aria-selected={font === value}
            >
              {font}
            </button>
          )) : <div className="font-picker-empty">没有匹配字体</div>}
        </div>
      )}
    </div>
  );
}

function headingNumberExample(index: number, heading: HeadingStyleConfig): string {
  const sampleIds = ['1', '1.1', '1.1.1', '1.1.1.1', '1.1.1.1.1', '1.1.1.1.1.1', '1.1.1.1.1.1.1', '1.1.1.1.1.1.1.1', '1.1.1.1.1.1.1.1.1'];
  return formatOutlineNumber(sampleIds[index] || '1', heading);
}

interface MeasurementInputProps {
  label: string;
  value: number;
  unit: ParagraphSpacingUnit;
  onChange: (value: number, unit: ParagraphSpacingUnit) => void;
}

function MeasurementInput({ label, value, unit, onChange }: MeasurementInputProps) {
  const automatic = unit === 'auto';
  return (
    <div className="export-measurement-control">
      <BufferedNumberInput
        type="number"
        min={0}
        max={1000}
        step={0.1}
        value={automatic ? 0 : value}
        disabled={automatic}
        aria-label={`${label}数值`}
        onChange={(event) => onChange(Number(event.target.value), unit)}
      />
      <select value={unit} aria-label={`${label}单位`} onChange={(event) => onChange(value, event.target.value as ParagraphSpacingUnit)}>
        {PARAGRAPH_SPACING_UNIT_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
    </div>
  );
}

function TableMeasure({ label, length, onChange }: {
  label: string;
  length: TableLength;
  onChange: (value: TableLength) => void;
}) {
  return (
    <div className="export-measurement-control">
      <BufferedNumberInput type="number" min={0} step={0.1} value={length.value} aria-label={label}
        onChange={event => onChange({ ...length, value: Math.max(0, Number(event.target.value)) })} />
      <select aria-label={label + '单位'} value={length.unit}
        onChange={event => onChange({ ...length, unit: event.target.value as TableLength['unit'] })}>
        <option value="cm">厘米</option><option value="pt">磅</option><option value="in">英寸</option>
        <option value="mm">毫米</option><option value="%">百分比</option>
      </select>
    </div>
  );
}

interface LineSpacingControlProps {
  value: number;
  mode: LineSpacingMode;
  unit: LineSpacingUnit;
  onChange: (value: number, mode: LineSpacingMode, unit: LineSpacingUnit) => void;
}

function lineSpacingModeDefaults(mode: LineSpacingMode, currentValue: number): { value: number; unit: LineSpacingUnit } {
  if (mode === 'single') return { value: 1, unit: 'multiple' };
  if (mode === 'one-and-half') return { value: 1.5, unit: 'multiple' };
  if (mode === 'double') return { value: 2, unit: 'multiple' };
  if (mode === 'multiple') return { value: currentValue > 0 && currentValue <= 10 ? currentValue : 1, unit: 'multiple' };
  return { value: 28, unit: 'pt' };
}

function LineSpacingControl({ value, mode, unit, onChange }: LineSpacingControlProps) {
  const lockedPreset = mode === 'single' || mode === 'one-and-half' || mode === 'double';
  const multiple = mode === 'multiple' || lockedPreset;
  return (
    <div className="export-line-spacing-control">
      <select
        value={mode}
        aria-label="行距类型"
        onChange={(event) => {
          const nextMode = event.target.value as LineSpacingMode;
          const defaults = lineSpacingModeDefaults(nextMode, value);
          onChange(defaults.value, nextMode, defaults.unit);
        }}
      >
        {LINE_SPACING_MODE_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
      <div className="export-measurement-control">
        <BufferedNumberInput
          type="number"
          min={0.1}
          max={1000}
          step={0.1}
          value={value}
          disabled={lockedPreset}
          aria-label="行距设置值"
          onChange={(event) => onChange(Number(event.target.value), mode, unit)}
        />
        <select
          value={multiple ? 'multiple' : unit}
          disabled={multiple}
          aria-label="行距单位"
          onChange={(event) => onChange(value, mode, event.target.value as LineSpacingUnit)}
        >
          {multiple ? <option value="multiple">倍</option> : (
            <>
              <option value="pt">磅</option>
              <option value="in">英寸</option>
              <option value="cm">厘米</option>
              <option value="mm">毫米</option>
            </>
          )}
        </select>
      </div>
    </div>
  );
}

function headingPreviewTitle(config: ExportFormatConfig, level: number, id: string, title: string) {
  const heading = config.headings[level - 1];
  return formatOutlineTitle(id, title, heading);
}

function createDefaultTemplateName(date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  const hour = String(date.getHours()).padStart(2, '0');
  const minute = String(date.getMinutes()).padStart(2, '0');
  const second = String(date.getSeconds()).padStart(2, '0');

  return `yudubid-${year}-${month}-${day}-${hour}${minute}${second}`;
}

function createDefaultExportFormat(): ExportFormatConfig {
  return {
    template_name: DEFAULT_EXPORT_FORMAT.template_name,
    auto_numbering_enabled: DEFAULT_EXPORT_FORMAT.auto_numbering_enabled,
    page: { ...DEFAULT_EXPORT_FORMAT.page },
    cover: { ...DEFAULT_EXPORT_FORMAT.cover },
    heading_level1_page_break_before: DEFAULT_EXPORT_FORMAT.heading_level1_page_break_before,
    heading_border: { ...DEFAULT_EXPORT_FORMAT.heading_border, level_cell_colors: [...DEFAULT_EXPORT_FORMAT.heading_border.level_cell_colors] },
    headings: DEFAULT_EXPORT_FORMAT.headings.map((heading) => ({ ...heading })),
    body_text: { ...DEFAULT_EXPORT_FORMAT.body_text },
    table: structuredClone(DEFAULT_EXPORT_FORMAT.table),
    image: { ...DEFAULT_EXPORT_FORMAT.image },
  };
}

function createNewTemplateExportFormat(): ExportFormatConfig {
  return {
    ...createDefaultExportFormat(),
    template_name: createDefaultTemplateName(),
  };
}

export function withExportFormatDefaults(source: ExportFormatConfig): ExportFormatConfig {
  const defaults = createDefaultExportFormat();
  return {
    ...defaults,
    ...source,
    page: { ...defaults.page, ...source.page },
    cover: { ...defaults.cover, ...source.cover },
    heading_border: {
      ...defaults.heading_border,
      ...source.heading_border,
      level_cell_colors: defaults.heading_border.level_cell_colors.map((color, index) => source.heading_border?.level_cell_colors?.[index] || color),
    },
    headings: defaults.headings.map((heading, index) => ({ ...heading, ...(source.headings?.[index] || {}) })),
    body_text: { ...defaults.body_text, ...source.body_text },
    table: {
      ...defaults.table,
      ...source.table,
      first_column_enabled: source.table?.first_column_enabled ?? (!!source.table?.first_column &&
        Object.entries(source.table.first_column).some(([key,value]) => value !== source.table.body_cell?.[key as keyof TableCellStyleConfig])),
      header_row: { ...defaults.table.header_row, ...source.table?.header_row },
      first_column: { ...defaults.table.first_column, ...source.table?.first_column },
      body_cell: { ...defaults.table.body_cell, ...source.table?.body_cell },
    },
    image: { ...defaults.image, ...source.image },
  };
}

function ExportFormatPage({ mode = 'create', templateId = null, onBack }: ExportFormatPageProps) {
  const { showToast } = useToast();
  const { confirm } = useAppDialog();
  const [activeTab, setActiveTab] = useState<TemplateTab>('quick');
  const [config, setConfig] = useState<ExportFormatConfig>(
    () => mode === 'create' ? createNewTemplateExportFormat() : createDefaultExportFormat(),
  );
  const [savedConfig, setSavedConfig] = useState<ExportFormatConfig | null>(null);
  const [baselineConfig, setBaselineConfig] = useState<ExportFormatConfig | null>(null);
  const [currentTemplateId, setCurrentTemplateId] = useState<string | null>(templateId);
  const [selectedLayoutPresetId, setSelectedLayoutPresetId] = useState('');
  const [selectedThemePresetId, setSelectedThemePresetId] = useState('');
  const [expandedHeadings, setExpandedHeadings] = useState<Set<number>>(new Set([0, 1]));
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [loadRevision, setLoadRevision] = useState(0);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [saveError, setSaveError] = useState('');
  const [smallView, setSmallView] = useState<'settings' | 'preview'>('settings');
  const [focusName, setFocusName] = useState(false);
  const templateNameRef = useRef<HTMLInputElement | null>(null);
  const fullscreenTrigger = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => { if (focusName) { templateNameRef.current?.focus(); setFocusName(false); } }, [focusName, activeTab]);
  const [exportProgress, setExportProgress] = useState<ExportProgressState>(initialExportProgress);
  const [previewFullscreenOpen, setPreviewFullscreenOpen] = useState(false);
  const [systemFonts, setSystemFonts] = useState<string[]>([]);

  useEffect(() => {
    let cancelled = false;
    window.yibiao?.systemFonts.list()
      .then((fonts) => { if (!cancelled && Array.isArray(fonts)) setSystemFonts(fonts); })
      .catch((error) => console.warn('[export-format] 系统字体读取失败', error));
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoaded(false);
      setLoadError('');
      try {
        if (mode === 'edit') {
          if (!templateId) {
            throw new Error('缺少要编辑的模板');
          }
          const template = await window.yibiao?.bidTemplates.get(templateId);
          if (!template) {
            throw new Error('模板不存在或已被删除');
          }
          if (cancelled) return;
          const nextConfig = withExportFormatDefaults(template.config);
          setCurrentTemplateId(template.template_id);
          setConfig(nextConfig);
          setSavedConfig(nextConfig);
          setBaselineConfig(nextConfig);
          setSelectedLayoutPresetId('');
          setSelectedThemePresetId('');
          return;
        }

        const defaultConfig = createNewTemplateExportFormat();
        if (cancelled) return;
        setCurrentTemplateId(null);
        setConfig(defaultConfig);
        setSavedConfig(null);
        setBaselineConfig(defaultConfig);
        setSelectedLayoutPresetId('');
        setSelectedThemePresetId('');
      } catch (error) {
        if (cancelled) return;
        const message = error instanceof Error ? error.message : '未知错误';
        setLoadError(message);
        showToast(`加载模板失败：${message}`, 'error');
      } finally {
        if (!cancelled) setLoaded(true);
      }
    })();
    return () => { cancelled = true; };
  }, [mode, showToast, templateId, loadRevision]);

  const isDirty = useMemo(() => !savedConfig || JSON.stringify(config) !== JSON.stringify(savedConfig), [config, savedConfig]);
  useEffect(() => { if (!isDirty && !saving) setSaveError(''); }, [isDirty, saving]);
  const hasUnsavedChanges = Boolean(loaded && baselineConfig && JSON.stringify(config) !== JSON.stringify(baselineConfig));
  const confirmLeave = useCallback(async () => {
    if (savingRef.current) { showToast('正在保存模板，请稍候再离开', 'info'); return false; }
    return !hasUnsavedChanges || await confirm({ title: '模板修改尚未保存', description: '离开后，当前模板尚未保存的排版修改会丢失。', confirmLabel: '放弃修改并继续' });
  }, [hasUnsavedChanges, confirm, showToast]);
  useEffect(() => {
    if (!hasUnsavedChanges && !saving) return undefined;
    return registerNavigationBlocker((destination) => destination === 'bid-template-management' && !savingRef.current ? Promise.resolve(true) : confirmLeave());
  }, [hasUnsavedChanges, saving, confirmLeave]);
  const returnToTemplates = () => { void confirmLeave().then((allowed) => { if (allowed) onBack?.(); }); };
  const previewStyle = useMemo<CSSProperties>(() => buildExportFormatCssVars(config), [config]);
  const fontOptions = useMemo(() => mergeFontOptions(FONT_OPTIONS, collectConfigFonts(config), systemFonts), [config, systemFonts]);

  const updateTemplate = useCallback((updates: Partial<ExportFormatConfig>) => {
    if (updates.template_name?.trim()) setSaveError((current) => current === templateNameRequiredMessage ? '' : current);
    setConfig((prev) => ({ ...prev, ...updates }));
  }, []);

  const updatePage = useCallback((updates: Partial<PageSetupConfig>) => {
    setConfig((prev) => ({ ...prev, page: { ...prev.page, ...updates } }));
  }, []);

  const updateCover = useCallback((updates: Partial<CoverStyleConfig>) => {
    setConfig((prev) => ({ ...prev, cover: { ...prev.cover, ...updates } }));
  }, []);

  const handleSelectCoverLogo = useCallback(async () => {
    try {
      const result = await window.yibiao?.bidTemplates.selectCoverLogo();
      if (!result || result.canceled || !result.path) return;
      updateCover({ logo_path: result.path });
    } catch (error) {
      showToast(`选择封面 Logo 失败：${error instanceof Error ? error.message : '未知错误'}`, 'error');
    }
  }, [showToast, updateCover]);

  const updateHeading = useCallback((index: number, updates: Partial<HeadingStyleConfig>) => {
    setConfig((prev) => ({
      ...prev,
      headings: prev.headings.map((heading, headingIndex) => headingIndex === index ? { ...heading, ...updates } : heading),
    }));
  }, []);

  const updateHeadingBorder = useCallback((updates: Partial<HeadingBorderConfig>) => {
    setConfig((prev) => {
      const next = {
        ...prev,
        heading_border: { ...prev.heading_border, ...updates },
      };

      if (typeof updates.enabled === 'boolean' && selectedThemePresetId) {
        return applyExportThemePreset(next, selectedThemePresetId);
      }

      return next;
    });
  }, [selectedThemePresetId]);

  const updateHeadingBorderCellColor = useCallback((index: number, value: string) => {
    setConfig((prev) => {
      const levelCellColors = DEFAULT_EXPORT_FORMAT.heading_border.level_cell_colors.map((color, colorIndex) => prev.heading_border.level_cell_colors[colorIndex] || color);
      levelCellColors[index] = value;
      return {
        ...prev,
        heading_border: { ...prev.heading_border, level_cell_colors: levelCellColors },
      };
    });
  }, []);

  const updateBodyText = useCallback((updates: Partial<BodyTextStyleConfig>) => {
    setConfig((prev) => ({ ...prev, body_text: { ...prev.body_text, ...updates } }));
  }, []);

  const updateTable = useCallback((updates: Partial<TableStyleConfig>) => {
    setConfig((prev) => ({ ...prev, table: { ...prev.table, ...updates } }));
  }, []);

  const updateTableCell = useCallback((cellKey: TableCellStyleKey, updates: Partial<TableCellStyleConfig>) => {
    setConfig((prev) => ({
      ...prev,
      table: {
        ...prev.table,
        [cellKey]: { ...prev.table[cellKey], ...updates },
      },
    }));
  }, []);

  const updateImage = useCallback((updates: Partial<ImageStyleConfig>) => {
    setConfig((prev) => ({ ...prev, image: { ...prev.image, ...updates } }));
  }, []);

  const handleSave = useCallback(async () => {
    if (savingRef.current || !loaded || loadError) return;
    const templateName = config.template_name.trim();
    if (!templateName) {
      setSaveError(templateNameRequiredMessage);
      setSmallView('settings'); setActiveTab('layout'); setFocusName(true);
      showToast('请先填写模板名称', 'info');
      return;
    }

    savingRef.current = true; setSaving(true); setSaveError('');
    try {
      const nextConfig = templateName === config.template_name ? config : { ...config, template_name: templateName };
      const template = currentTemplateId
        ? await window.yibiao?.bidTemplates.update(currentTemplateId, nextConfig)
        : await window.yibiao?.bidTemplates.create(nextConfig);
      if (!template) {
        throw new Error('模板保存失败');
      }
      setCurrentTemplateId(template.template_id);
      setConfig(template.config);
      setSavedConfig(template.config);
      setBaselineConfig(template.config);
      showToast(currentTemplateId ? '模板已保存' : '模板已创建', 'success');
    } catch (error) {
      const message = error instanceof Error ? error.message : '未知错误';
      setSaveError(message);
      showToast(`保存失败：${message}`, 'error');
    } finally { savingRef.current = false; setSaving(false); }
  }, [config, currentTemplateId, showToast, loaded, loadError]);

  const handleResetDefault = useCallback(async () => {
    const preset = selectedLayoutPresetId || selectedThemePresetId;
    if (!await confirm({
      title: preset ? '恢复当前预设样式？' : '重置模板样式？',
      description: '本次调整的样式将被替换，保存后才会更新模板。',
      confirmLabel: preset ? '恢复预设' : '重置默认',
    })) return;
    if (selectedLayoutPresetId || selectedThemePresetId) {
      setConfig((prev) => {
        const withLayout = selectedLayoutPresetId ? applyExportLayoutPreset(prev, selectedLayoutPresetId) : prev;
        return selectedThemePresetId ? applyExportThemePreset(withLayout, selectedThemePresetId) : withLayout;
      });
      showToast('已恢复当前预设样式，保存后生效', 'info');
      return;
    }

    setConfig((prev) => {
      if (mode === 'create') {
        return createNewTemplateExportFormat();
      }

      return { ...createDefaultExportFormat(), template_name: prev.template_name };
    });
    showToast('已恢复默认模版设置，保存后生效', 'info');
  }, [confirm, mode, selectedLayoutPresetId, selectedThemePresetId, showToast]);

  const handleApplyLayoutPreset = useCallback((presetId: string) => {
    if (!presetId) return;
    const preset = EXPORT_LAYOUT_PRESETS.find((item) => item.id === presetId);
    setSelectedLayoutPresetId(presetId);
    setConfig((prev) => {
      const withLayout = applyExportLayoutPreset(prev, presetId);
      return selectedThemePresetId ? applyExportThemePreset(withLayout, selectedThemePresetId) : withLayout;
    });
    showToast(`已应用版面预设：${preset?.label || '未命名预设'}，保存后生效`, 'success');
  }, [selectedThemePresetId, showToast]);

  const handleApplyThemePreset = useCallback((presetId: string) => {
    if (!presetId) return;
    const preset = EXPORT_THEME_PRESETS.find((item) => item.id === presetId);
    setSelectedThemePresetId(presetId);
    setConfig((prev) => applyExportThemePreset(prev, presetId));
    showToast(`已应用主题预设：${preset?.label || '未命名预设'}，保存后生效`, 'success');
  }, [showToast]);

  const handleExportTest = useCallback(async () => {
    let unsubscribe: (() => void) | undefined;

    try {
      const technicalPlan = await window.yibiao?.technicalPlan.loadState();
      const outlineData = technicalPlan?.outlineData;
      const outline = outlineData?.outline || [];
      if (!hasGeneratedContent(outline)) {
        showToast('无已完成标书', 'info');
        return;
      }

      const requestId = `template-export-test-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const mermaidCount = countOutlineMermaidDiagrams(outline);
      setExportProgress({
        open: true,
        running: true,
        progress: 2,
        message: mermaidCount
          ? `检测到 ${mermaidCount} 张 Mermaid 图，导出时会转换为 Word 图片，可能需要稍等。`
          : '正在使用当前模板导出测试 Word。',
        warnings: [],
        mermaidCount,
      });

      unsubscribe = window.yibiao?.export.onWordExportProgress((event: WordExportProgressEvent) => {
        if (!isCurrentWordExportEvent(event, requestId)) {
          return;
        }

        setExportProgress((prev) => ({
          ...prev,
          open: true,
          running: event.phase === 'running',
          progress: event.progress,
          message: event.message,
          warnings: event.warnings || prev.warnings,
          error: event.phase === 'error' ? event.message : undefined,
        }));
      });

      const result = await window.yibiao?.export.exportWord({
        requestId,
        documentScope: 'bid',
        exportMode: 'custom-template',
        templatePreview: true,
        project_name: outlineData?.project_name,
        outline,
        exportFormat: config,
      });
      if (result?.canceled) {
        setExportProgress(initialExportProgress);
        showToast('已取消导出', 'info');
        return;
      }
      requireWordExportSuccess(result);

      setExportProgress((prev) => ({
        ...prev,
        open: true,
        running: false,
        progress: 100,
        message: result?.message || 'Word 已导出，请打开文档核对版式。',
        warnings: result?.warnings || prev.warnings,
        filePath: result?.path,
      }));
      showToast(result?.message || 'Word 已导出', result?.warnings?.length ? 'info' : 'success');
    } catch (error) {
      const message = error instanceof Error ? error.message : '导出测试失败';
      setExportProgress((prev) => ({
        ...prev,
        open: true,
        running: false,
        message,
        error: message,
      }));
      showToast(message, 'error');
    } finally {
      unsubscribe?.();
    }
  }, [config, showToast]);

  const handleOpenExportedFile = useCallback(async () => {
    if (!exportProgress.filePath) return;

    try {
      await window.yibiao?.export.showExportFile(exportProgress.filePath);
    } catch (error) {
      const message = error instanceof Error ? error.message : '打开文件失败';
      showToast(message, 'error');
    }
  }, [exportProgress.filePath, showToast]);

  const toggleHeading = useCallback((index: number) => {
    setExpandedHeadings((prev) => {
      const next = new Set(prev);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
  }, []);

  const resetToolbarGroup: FloatingToolbarGroup = {
    id: 'template-reset',
    actions: [
      { id: 'reset-default', label: selectedLayoutPresetId || selectedThemePresetId ? '恢复预设' : '重置默认', variant: 'danger', disabled: saving, tooltip: selectedLayoutPresetId || selectedThemePresetId ? '恢复当前预设样式，保存后生效' : '恢复默认模版设置，保存后生效', onClick: handleResetDefault },
    ],
  };
  const exportTestToolbarGroup: FloatingToolbarGroup = {
    id: 'template-export-test',
    actions: [
      { id: 'export-test', label: '导出测试', variant: 'secondary', disabled: exportProgress.running || saving, onClick: () => { void handleExportTest(); } },
    ],
  };
  const previewToolbarGroup: FloatingToolbarGroup = {
    id: 'template-preview',
    actions: [
      { id: 'fullscreen-preview', label: '全屏预览', variant: 'secondary', tooltip: '放大右侧模板预览', onClick: () => { fullscreenTrigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null; setPreviewFullscreenOpen(true); } },
    ],
  };
  const saveToolbarGroups: FloatingToolbarGroup[] = isDirty
    ? [
        {
          id: 'template-save-state',
          actions: [
            { id: 'save-indicator', label: '未保存', variant: 'ghost', disabled: true, onClick: () => {} },
          ],
        },
        {
          id: 'template-save',
          actions: [
            { id: 'save', label: saving ? '正在保存…' : '保存配置', variant: 'primary', disabled: saving || exportProgress.running, onClick: handleSave },
          ],
        },
      ]
    : [
        {
          id: 'template-saved',
          actions: [
            { id: 'saved-indicator', label: '已保存', variant: 'ghost', disabled: true, onClick: () => {} },
          ],
        },
      ];
  const navigationToolbarGroup: FloatingToolbarGroup | null = onBack
    ? {
        id: 'template-navigation',
        actions: [
          { id: 'back', label: '返回模板', variant: 'secondary', disabled: saving, onClick: returnToTemplates },
        ],
      }
    : null;
  const toolbarGroups: FloatingToolbarGroup[] = [
    ...(navigationToolbarGroup ? [navigationToolbarGroup] : []),
    previewToolbarGroup,
    resetToolbarGroup,
    exportTestToolbarGroup,
    ...saveToolbarGroups,
  ];

  const renderQuickSettings = () => (
    <>
      <div className="settings-list">
        <label className="settings-row">
          <div className="settings-row-copy">
            <strong>版面预设</strong>
            <span>快捷设置所有版面包括纸张、边距、标题、正文等</span>
          </div>
          <select value={selectedLayoutPresetId} onChange={(event) => handleApplyLayoutPreset(event.target.value)}>
            <option value="" disabled>选择版面预设</option>
            {EXPORT_LAYOUT_PRESETS.map((preset) => <option key={preset.id} value={preset.id}>{preset.label}</option>)}
          </select>
        </label>
        <label className="settings-row">
          <div className="settings-row-copy">
            <strong>主题预设</strong>
            <span>未开启章节页框时只应用表格颜色；开启章节页框后同步应用标题、页框、页眉页脚和表格颜色。</span>
          </div>
          <select value={selectedThemePresetId} onChange={(event) => handleApplyThemePreset(event.target.value)}>
            <option value="" disabled>选择主题预设</option>
            {EXPORT_THEME_PRESETS.map((preset) => <option key={preset.id} value={preset.id}>{preset.label}</option>)}
          </select>
        </label>
        {mode === 'create' ? (
          <label className="settings-row export-template-name-row">
            <div className="settings-row-copy"><strong>模板名称</strong><span>保存后显示在模板目录中，可按项目或用途命名。</span></div>
            <input ref={templateNameRef} type="text" value={config.template_name} onChange={(event) => updateTemplate({ template_name: event.target.value })} placeholder="请输入模板名称" aria-label="模板名称" aria-invalid={Boolean(saveError && !config.template_name.trim())} spellCheck={false} />
          </label>
        ) : null}
      </div>
      <div className="export-format-preset-panel">
        <div className="export-format-preset-panel-head">
          <strong>主题色展示</strong>
          <span>主题只覆盖颜色；章节页框关闭时仅表格使用主题色。</span>
        </div>
        <div className="export-format-preset-list is-theme is-static">
          {EXPORT_THEME_PRESETS.map((preset) => (
            <div key={preset.id} className="export-format-preset-card export-format-theme-card is-static">
              <strong>{preset.label}</strong>
              <span className="export-format-preset-hint">{preset.description}</span>
              <div className="export-format-theme-swatches" aria-hidden="true">
                {preset.swatches.map((color) => <span key={color} style={{ background: color }} />)}
              </div>
            </div>
          ))}
        </div>
      </div>
    </>
  );

  const renderLayoutSettings = () => (
    <>
      <div className="settings-list">
        <label className="settings-row">
          <div className="settings-row-copy"><strong>模板名称</strong></div>
          <input ref={templateNameRef} aria-label="模板名称" aria-invalid={Boolean(saveError && !config.template_name.trim())} type="text" value={config.template_name} onChange={(event) => updateTemplate({ template_name: event.target.value })} />
        </label>
        <label className="settings-row">
          <div className="settings-row-copy"><strong>纸张</strong></div>
          <select value={config.page.paper_size} onChange={(event) => updatePage({ paper_size: event.target.value as PaperSize })}>
            {PAPER_SIZES.map((paper) => <option key={paper.value} value={paper.value}>{paper.label} - {paper.detail}</option>)}
          </select>
        </label>
        <label className="settings-row">
          <div className="settings-row-copy"><strong>方向</strong></div>
          <select value={config.page.orientation} onChange={(event) => updatePage({ orientation: event.target.value as 'portrait' | 'landscape' })}>
            <option value="portrait">纵向</option>
            <option value="landscape">横向</option>
          </select>
        </label>
        <label className="settings-row">
          <div className="settings-row-copy"><strong>双栏排版</strong><span>适用于 A3 横版图文模板。</span></div>
          <AppSwitch checked={Boolean(config.page.two_column)} onCheckedChange={(checked) => updatePage({ two_column: checked })} />
        </label>
        <div className="settings-row">
          <div className="settings-row-copy"><strong>页边距</strong><span>上 / 右 / 下 / 左（厘米）</span></div>
          <div className="export-format-margin-grid">
            <BufferedNumberInput type="number" min={0} max={10} step={0.1} aria-label="上页边距（厘米）" value={config.page.margin_top_cm} onChange={(event) => updatePage({ margin_top_cm: Number(event.target.value) })} placeholder="上" />
            <BufferedNumberInput type="number" min={0} max={10} step={0.1} aria-label="右页边距（厘米）" value={config.page.margin_right_cm} onChange={(event) => updatePage({ margin_right_cm: Number(event.target.value) })} placeholder="右" />
            <BufferedNumberInput type="number" min={0} max={10} step={0.1} aria-label="下页边距（厘米）" value={config.page.margin_bottom_cm} onChange={(event) => updatePage({ margin_bottom_cm: Number(event.target.value) })} placeholder="下" />
            <BufferedNumberInput type="number" min={0} max={10} step={0.1} aria-label="左页边距（厘米）" value={config.page.margin_left_cm} onChange={(event) => updatePage({ margin_left_cm: Number(event.target.value) })} placeholder="左" />
          </div>
        </div>
        <label className="settings-row">
          <div className="settings-row-copy"><strong>页眉</strong></div>
          <AppSwitch checked={config.page.header_enabled} onCheckedChange={(checked) => updatePage({ header_enabled: checked })} />
        </label>
        {(config.page.header_enabled || config.page.footer_enabled) && <>
          <label className="settings-row"><div className="settings-row-copy"><strong>页眉页脚装饰</strong></div><select value={config.page.header_footer_style || 'plain'} onChange={(event) => updatePage({ header_footer_style: event.target.value as 'plain' | 'band' | 'frame' })}><option value="plain">简洁</option><option value="band">色带</option><option value="frame">边框</option></select></label>
          {config.page.header_footer_style !== 'plain' && <>
            <label className="settings-row"><div className="settings-row-copy"><strong>装饰底色</strong></div><input type="color" value={config.page.chrome_bar_color || '#e8eef5'} onChange={(event) => updatePage({ chrome_bar_color: event.target.value })} /></label>
            <label className="settings-row"><div className="settings-row-copy"><strong>装饰强调色</strong></div><input type="color" value={config.page.chrome_accent_color || '#536176'} onChange={(event) => updatePage({ chrome_accent_color: event.target.value })} /></label>
          </>}
        </>}
        {config.page.header_enabled && (
          <>
            <label className="settings-row">
              <div className="settings-row-copy"><strong>页眉文本</strong></div>
              <input type="text" value={config.page.header_text} onChange={(event) => updatePage({ header_text: event.target.value })} />
            </label>
            <label className="settings-row">
              <div className="settings-row-copy"><strong>页眉字体</strong></div>
              <FontPicker value={config.page.header_font} options={fontOptions} onChange={(font) => updatePage({ header_font: font })} />
            </label>
            <label className="settings-row">
              <div className="settings-row-copy"><strong>页眉字号</strong></div>
              <select value={config.page.header_size} onChange={(event) => updatePage({ header_size: event.target.value })}>
                {SIZE_OPTIONS.map((size) => <option key={size} value={size}>{size}</option>)}
              </select>
            </label>
            <label className="settings-row">
              <div className="settings-row-copy"><strong>页眉对齐方式</strong></div>
              <select value={config.page.header_alignment} onChange={(event) => updatePage({ header_alignment: event.target.value })}>
                {ALIGNMENT_OPTIONS.map((alignment) => <option key={alignment} value={alignment}>{alignment}</option>)}
              </select>
            </label>
            <label className="settings-row">
              <div className="settings-row-copy"><strong>页眉颜色</strong></div>
              <input type="color" value={config.page.header_color} onChange={(event) => updatePage({ header_color: event.target.value })} />
            </label>
          </>
        )}
        <label className="settings-row">
          <div className="settings-row-copy"><strong>页脚</strong></div>
          <AppSwitch checked={config.page.footer_enabled} onCheckedChange={(checked) => updatePage({ footer_enabled: checked })} />
        </label>
        {config.page.footer_enabled && (
          <>
            <label className="settings-row">
              <div className="settings-row-copy"><strong>页脚文本</strong></div>
              <input type="text" value={config.page.footer_text} onChange={(event) => updatePage({ footer_text: event.target.value })} />
            </label>
            <label className="settings-row">
              <div className="settings-row-copy"><strong>页脚字体</strong></div>
              <FontPicker value={config.page.footer_font} options={fontOptions} onChange={(font) => updatePage({ footer_font: font })} />
            </label>
            <label className="settings-row">
              <div className="settings-row-copy"><strong>页脚字号</strong></div>
              <select value={config.page.footer_size} onChange={(event) => updatePage({ footer_size: event.target.value })}>
                {SIZE_OPTIONS.map((size) => <option key={size} value={size}>{size}</option>)}
              </select>
            </label>
            <label className="settings-row">
              <div className="settings-row-copy"><strong>页脚对齐方式</strong></div>
              <select value={config.page.footer_alignment} onChange={(event) => updatePage({ footer_alignment: event.target.value })}>
                {ALIGNMENT_OPTIONS.map((alignment) => <option key={alignment} value={alignment}>{alignment}</option>)}
              </select>
            </label>
            <label className="settings-row">
              <div className="settings-row-copy"><strong>页脚颜色</strong></div>
              <input type="color" value={config.page.footer_color} onChange={(event) => updatePage({ footer_color: event.target.value })} />
            </label>
          </>
        )}
        {(config.page.footer_enabled || config.page.page_number_enabled) && (
          <label className="settings-row">
            <div className="settings-row-copy"><strong>距底边距离</strong><span>页脚或页码距页面底边，单位：厘米</span></div>
            <BufferedNumberInput type="number" min={0} max={5} step={0.1} value={config.page.footer_distance_cm} onChange={(event) => updatePage({ footer_distance_cm: Number(event.target.value) })} />
          </label>
        )}
        <label className="settings-row">
          <div className="settings-row-copy"><strong>页码</strong><span>是否启用页码显示</span></div>
          <AppSwitch checked={config.page.page_number_enabled} onCheckedChange={(checked) => updatePage({ page_number_enabled: checked })} />
        </label>
        {config.page.page_number_enabled && (
          <>
            <label className="settings-row">
              <div className="settings-row-copy"><strong>页码格式</strong><span>使用 {'{page}'} 表示当前页码</span></div>
              <input type="text" value={config.page.page_number_format} onChange={(event) => updatePage({ page_number_format: event.target.value })} />
            </label>
            <label className="settings-row">
              <div className="settings-row-copy"><strong>页码起始值</strong></div>
              <BufferedNumberInput type="number" min={1} max={9999} step={1} value={config.page.page_number_start} onChange={(event) => updatePage({ page_number_start: Number(event.target.value) })} />
            </label>
          </>
        )}
      </div>
    </>
  );

  const renderHeadingSettings = () => (
    <>
      <div className="settings-list">
        <label className="settings-row">
          <div className="settings-row-copy"><strong>自动生成标题编号</strong><span>开启后将标题 1～标题 9 接入 Word 多级列表，章节调整时编号自动更新；关闭后仍保留静态编号，后续编号需在 Word 中手动调整。</span></div>
          <AppSwitch checked={config.auto_numbering_enabled} onCheckedChange={(checked) => updateTemplate({ auto_numbering_enabled: checked })} />
        </label>
        <label className="settings-row">
          <div className="settings-row-copy"><strong>一级标题另起页</strong></div>
          <AppSwitch checked={config.heading_level1_page_break_before} onCheckedChange={(checked) => updateTemplate({ heading_level1_page_break_before: checked })} />
        </label>
        <label className="settings-row">
          <div className="settings-row-copy"><strong>章节页框</strong><span>会导致导航窗格失效</span></div>
          <AppSwitch checked={config.heading_border.enabled} onCheckedChange={(checked) => updateHeadingBorder({ enabled: checked })} />
        </label>
        {config.heading_border.enabled && (
          <>
            <label className="settings-row">
              <div className="settings-row-copy"><strong>最小标题居左</strong><span>最小标题不显示序号，固定在内容左侧</span></div>
              <AppSwitch checked={config.heading_border.min_heading_left_enabled} onCheckedChange={(checked) => updateHeadingBorder({ min_heading_left_enabled: checked })} />
            </label>
            <label className="settings-row">
              <div className="settings-row-copy"><strong>页框颜色</strong></div>
              <input type="color" value={config.heading_border.border_color} onChange={(event) => updateHeadingBorder({ border_color: event.target.value })} />
            </label>
            <div className="export-format-heading-cell-colors">
              <div className="export-format-heading-cell-colors-title">
                <strong>标题单元格颜色</strong>
                <span>仅作用于章节页框内对应级别标题所在的表格单元格。</span>
              </div>
              <div className="export-format-heading-cell-color-grid">
                {HEADING_LEVEL_LABELS.map((label, index) => (
                  <label key={label}>
                    <span>{label}</span>
                    <input
                      type="color"
                      value={config.heading_border.level_cell_colors[index] || DEFAULT_EXPORT_FORMAT.heading_border.level_cell_colors[index]}
                      onChange={(event) => updateHeadingBorderCellColor(index, event.target.value)}
                    />
                  </label>
                ))}
              </div>
            </div>
          </>
        )}
      </div>
      <details className="export-format-heading-note">
        <summary className="export-format-heading-note-summary">
          <span className="export-format-heading-note-title">
            <strong>自定义编号说明</strong>
            <span>选择“自定义”后，可用 <code>{'{zh}'}</code>、<code>{'{num}'}</code>、<code>{'{tail2}'}</code> 等占位符组合标题编号。</span>
          </span>
          <span className="export-format-heading-note-toggle">
            <span className="is-closed">展开用法</span>
            <span className="is-open">收起说明</span>
            <span className="export-format-heading-note-chevron">▸</span>
          </span>
        </summary>
        <div className="export-format-heading-note-detail">
          <div className="export-format-heading-note-block">
            <span className="export-format-heading-note-label">怎么填写</span>
            <p>在每个标题卡片中，把“编号格式”设为“自定义”，再在“自定义格式”输入下面这些模板。</p>
          </div>
          <div className="export-format-heading-note-block">
            <span className="export-format-heading-note-label">占位符</span>
            <div className="export-format-heading-token-grid">
              <span><code>{'{zh}'}</code><small>当前级中文数字，如 一、二</small></span>
              <span><code>{'{num}'}</code><small>当前级数字，如 1、2</small></span>
              <span><code>{'{full}'}</code><small>完整编号，如 1.2.3</small></span>
              <span><code>{'{tail}'}</code><small>保留旧规则，三级起局部编号</small></span>
              <span><code>{'{tail1}'}</code><small>从一级开始，等同完整编号</small></span>
              <span><code>{'{tail2}'}</code><small>从二级开始，到当前级结束</small></span>
              <span><code>{'{tail3}'}</code><small>从三级开始，到当前级结束</small></span>
              <span><code>{'{tail4}'}</code><small>从四级开始，到当前级结束</small></span>
              <span><code>{'{tail5}'}</code><small>从五级开始，到当前级结束</small></span>
              <span><code>{'{tail6}'}</code><small>从六级开始，到当前级结束</small></span>
              <span><code>{'{tail7}'}</code><small>从七级开始，到当前级结束</small></span>
              <span><code>{'{tail8}'}</code><small>从八级开始，到当前级结束</small></span>
              <span><code>{'{tail9}'}</code><small>从九级开始，只保留九级编号</small></span>
              <span><code>{'{circled}'}</code><small>当前级圆圈数字，如 ①、②</small></span>
              <span><code>{'{alpha}'}</code><small>当前级小写字母，如 a、b</small></span>
              <span><code>{'{ROMAN}'}</code><small>当前级大写罗马数字，如 I、II</small></span>
            </div>
          </div>
          <div className="export-format-heading-note-block">
            <span className="export-format-heading-note-label">常见配置示例</span>
            <div className="export-format-heading-example-list">
              <span><code>（{'{zh}'}）</code><small>一级标题显示 （一）</small></span>
              <span><code>第{'{zh}'}章</code><small>一级标题显示 第一章</small></span>
              <span><code>{'{tail2}'}.</code><small>二级标题显示 1.</small></span>
              <span><code>{'{tail2}'}</code><small>三级标题显示 1.1，四级标题显示 1.1.1</small></span>
              <span><code>{'{tail3}'}</code><small>三级标题显示 1，四级标题显示 1.1</small></span>
              <span><code>{'{tail6}'}</code><small>六级标题只显示当前六级数字</small></span>
              <span><code>{'{tail9}'}</code><small>九级标题只显示当前九级数字</small></span>
              <span><code>{'{num}'}、</code><small>当前级显示 1、</small></span>
              <span><code>（{'{num}'}）</code><small>当前级显示 （1）</small></span>
              <span><code>{'{circled}'}</code><small>当前级显示 ①</small></span>
              <span><code>{'{ALPHA}'}.</code><small>当前级显示 A.</small></span>
              <span><code>{'{roman}'}.</code><small>当前级显示 i.</small></span>
            </div>
          </div>
        </div>
      </details>
      <div className="export-format-heading-list">
        {config.headings.map((heading, index) => {
          const isExpanded = expandedHeadings.has(index);
          const numExample = headingNumberExample(index, heading);
          return (
            <div key={index} className={`export-format-heading-card${isExpanded ? ' is-expanded' : ''}`}>
              <button type="button" className="export-format-heading-header" onClick={() => toggleHeading(index)}>
                <span className="export-format-heading-label">{HEADING_LEVEL_LABELS[index]}</span>
                <span className="export-format-heading-example">{numExample || '自定义编号'}</span>
                <span className={`export-format-heading-chevron${isExpanded ? ' is-open' : ''}`}>▸</span>
              </button>
              {isExpanded && (
                <div className="export-format-heading-body">
                  <div className="export-format-heading-grid">
                    <label>
                      <span>编号格式</span>
                      <select value={heading.numbering_format} onChange={(event) => updateHeading(index, { numbering_format: event.target.value as HeadingNumberingFormat })}>
                        {HEADING_NUMBERING_FORMAT_OPTIONS.map((numberingFormat) => <option key={numberingFormat.value} value={numberingFormat.value}>{numberingFormat.label}</option>)}
                      </select>
                    </label>
                    {heading.numbering_format === 'custom' && (
                      <label>
                        <span>自定义格式</span>
                        <input
                          type="text"
                          value={heading.numbering_template}
                          placeholder="例如：第{zh}章、{tail2}、（{num}）"
                          onChange={(event) => updateHeading(index, { numbering_template: event.target.value })}
                        />
                      </label>
                    )}
                    <label>
                      <span>字体</span>
                      <FontPicker value={heading.font} options={fontOptions} onChange={(font) => updateHeading(index, { font })} />
                    </label>
                    <label>
                      <span>字号</span>
                      <select value={heading.size} onChange={(event) => updateHeading(index, { size: event.target.value })}>
                        {SIZE_OPTIONS.map((size) => <option key={size} value={size}>{size}</option>)}
                      </select>
                    </label>
                    <label>
                      <span>对齐</span>
                      <select value={heading.alignment} onChange={(event) => updateHeading(index, { alignment: event.target.value })}>
                        {ALIGNMENT_OPTIONS.map((alignment) => <option key={alignment} value={alignment}>{alignment}</option>)}
                      </select>
                    </label>
                    <label className="export-format-heading-switch">
                      <span>加粗</span>
                      <AppSwitch checked={heading.bold} onCheckedChange={(checked) => updateHeading(index, { bold: checked })} />
                    </label>
                    <label>
                      <span>文字颜色</span>
                      <input type="color" value={heading.text_color} onChange={(event) => updateHeading(index, { text_color: event.target.value })} />
                    </label>
                    <div className="export-format-control-field">
                      <span>段前</span>
                      <MeasurementInput label="段前" value={heading.spacing_before_pt} unit={heading.spacing_before_unit} onChange={(value, unit) => updateHeading(index, { spacing_before_pt: value, spacing_before_unit: unit })} />
                    </div>
                    <div className="export-format-control-field">
                      <span>段后</span>
                      <MeasurementInput label="段后" value={heading.spacing_after_pt} unit={heading.spacing_after_unit} onChange={(value, unit) => updateHeading(index, { spacing_after_pt: value, spacing_after_unit: unit })} />
                    </div>
                    <div className="export-format-control-field is-wide">
                      <span>行距</span>
                      <LineSpacingControl value={heading.line_spacing} mode={heading.line_spacing_mode} unit={heading.line_spacing_unit} onChange={(value, mode, unit) => updateHeading(index, { line_spacing: value, line_spacing_mode: mode, line_spacing_unit: unit })} />
                    </div>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </>
  );

  const renderBodySettings = () => (
    <>
      <div className="settings-list">
        <label className="settings-row">
          <div className="settings-row-copy"><strong>字体</strong><span>支持输入搜索系统字体，常用字体已置顶。</span></div>
          <FontPicker value={config.body_text.font} options={fontOptions} onChange={(font) => updateBodyText({ font })} />
        </label>
        <label className="settings-row">
          <div className="settings-row-copy"><strong>字号</strong></div>
          <select value={config.body_text.size} onChange={(event) => updateBodyText({ size: event.target.value })}>
            {SIZE_OPTIONS.map((size) => <option key={size} value={size}>{size}</option>)}
          </select>
        </label>
        <label className="settings-row">
          <div className="settings-row-copy"><strong>对齐</strong></div>
          <select value={config.body_text.alignment} onChange={(event) => updateBodyText({ alignment: event.target.value })}>
            {ALIGNMENT_OPTIONS.map((alignment) => <option key={alignment} value={alignment}>{alignment}</option>)}
          </select>
        </label>
        <div className="settings-row">
          <div className="settings-row-copy"><strong>段前</strong><span>数值可按磅、英寸、厘米、毫米或行设置。</span></div>
          <MeasurementInput label="正文段前" value={config.body_text.spacing_before_pt} unit={config.body_text.spacing_before_unit} onChange={(value, unit) => updateBodyText({ spacing_before_pt: value, spacing_before_unit: unit })} />
        </div>
        <div className="settings-row">
          <div className="settings-row-copy"><strong>段后</strong><span>选择“自动”时由导出排版程序处理。</span></div>
          <MeasurementInput label="正文段后" value={config.body_text.spacing_after_pt} unit={config.body_text.spacing_after_unit} onChange={(value, unit) => updateBodyText({ spacing_after_pt: value, spacing_after_unit: unit })} />
        </div>
        <label className="settings-row">
          <div className="settings-row-copy"><strong>首行缩进（字符）</strong></div>
          <BufferedNumberInput type="number" min={0} max={10} step={0.5} value={config.body_text.first_line_indent_chars} onChange={(event) => updateBodyText({ first_line_indent_chars: Number(event.target.value) })} />
        </label>
        <div className="settings-row">
          <div className="settings-row-copy"><strong>行距</strong><span>最小值和固定值默认 28 磅，多倍行距自动使用“倍”。</span></div>
          <LineSpacingControl value={config.body_text.line_spacing_multiple} mode={config.body_text.line_spacing_mode} unit={config.body_text.line_spacing_unit} onChange={(value, mode, unit) => updateBodyText({ line_spacing_multiple: value, line_spacing_mode: mode, line_spacing_unit: unit })} />
        </div>
        <label className="settings-row">
          <div className="settings-row-copy"><strong>无序列表符号</strong><span>Markdown “- 内容”的无序列表</span></div>
          <div className="export-bullet-library" role="radiogroup" aria-label="无序列表符号">
            {LIST_STYLE_OPTIONS.map((style) => {
              const selected = config.body_text.list_style === style.value;
              return (
                <button
                  type="button"
                  className={`export-bullet-option${selected ? ' is-active' : ''}`}
                  key={style.value}
                  role="radio"
                  aria-checked={selected}
                  title={style.label}
                  onClick={() => updateBodyText({ list_style: style.value as ListStyle })}
                >
                  <span style={{ fontFamily: style.font_family }}>{style.icon}</span>
                </button>
              );
            })}
          </div>
        </label>
        <label className="settings-row">
          <div className="settings-row-copy"><strong>有序列表序号</strong><span>Markdown “1. 内容”的有序列表</span></div>
          <select value={config.body_text.ordered_list_style} onChange={(event) => updateBodyText({ ordered_list_style: event.target.value as OrderedListStyle })}>
            {ORDERED_LIST_STYLE_OPTIONS.map((style) => <option key={style.value} value={style.value}>{style.label}</option>)}
          </select>
        </label>
        <label className="settings-row">
          <div className="settings-row-copy"><strong>列表缩进（字符）</strong></div>
          <BufferedNumberInput type="number" min={0} max={10} step={0.5} value={config.body_text.list_indent_chars} onChange={(event) => updateBodyText({ list_indent_chars: Number(event.target.value) })} />
        </label>
      </div>
    </>
  );

  const renderTableCellSettings = (title: string, cellKey: TableCellStyleKey) => {
    const cell = config.table[cellKey];
    return (
      <div className="export-template-subsection">
        <strong>{title}</strong>
        <div className="export-format-heading-grid export-template-table-cell-grid">
          <label>
            <span>字体</span>
            <FontPicker value={cell.font} options={fontOptions} onChange={(font) => updateTableCell(cellKey, { font })} />
          </label>
          <label>
            <span>字号</span>
            <select value={cell.size} onChange={(event) => updateTableCell(cellKey, { size: event.target.value })}>
              {SIZE_OPTIONS.map((size) => <option key={size} value={size}>{size}</option>)}
            </select>
          </label>
          <label>
            <span>对齐方式</span>
            <select value={cell.alignment} onChange={(event) => updateTableCell(cellKey, { alignment: event.target.value })}>
              {ALIGNMENT_OPTIONS.map((alignment) => <option key={alignment} value={alignment}>{alignment}</option>)}
            </select>
          </label>
          <label>
            <span>文字颜色</span>
            <input type="color" value={cell.text_color} onChange={(event) => updateTableCell(cellKey, { text_color: event.target.value })} />
          </label>
          <label>
            <span>背景色</span>
            <input type="color" disabled={cellKey === 'header_row' && !config.table.header_fill} value={cell.background_color} onChange={(event) => updateTableCell(cellKey, { background_color: event.target.value })} />
          </label>
        </div>
      </div>
    );
  };

  const renderTableSettings = () => (
    <>
      <div className="settings-row">
        <div className="settings-row-copy">
          <strong>表格默认格式</strong>
          <span>仅还原表格及表题格式，保留其他模板设置。</span>
        </div>
        <button type="button" className="secondary-action" disabled={saving} onClick={() => {
          setConfig(restoreTableDefaults);
          showToast('已还原表格默认设置，保存后生效', 'success');
        }}>还原默认设置</button>
      </div>
      <div className="settings-list">
        <label className="settings-row">
          <div className="settings-row-copy"><strong>外框宽度（磅）</strong><span>设为 0 时隐藏外框。</span></div>
          <BufferedNumberInput type="number" min={0} max={10} step={0.5} value={config.table.border_width} onChange={(event) => updateTable({ border_width: Number(event.target.value) })} />
        </label>
        <label className="settings-row">
          <div className="settings-row-copy"><strong>内部网格宽度（磅）</strong><span>设为 0 时隐藏内部网格。</span></div>
          <BufferedNumberInput type="number" min={0} max={10} step={0.25} value={config.table.inner_border_width} onChange={event => updateTable({ inner_border_width: Number(event.target.value) })} />
        </label>
        <label className="settings-row">
          <div className="settings-row-copy"><strong>线框颜色</strong></div>
          <input type="color" value={config.table.border_color} onChange={(event) => updateTable({ border_color: event.target.value })} />
        </label>
        <label className="settings-row">
          <div className="settings-row-copy"><strong>单元格左右内边距（磅）</strong></div>
          <BufferedNumberInput type="number" min={0} max={50} step={0.1} value={config.table.cell_padding_pt} onChange={(event) => updateTable({ cell_padding_pt: Number(event.target.value) })} />
        </label>
        <div className="settings-row">
          <div className="settings-row-copy"><strong>单元格上下内边距（磅）</strong></div>
          <BufferedNumberInput aria-label="单元格上下内边距（磅）" type="number" min={0} max={50} step={0.1} value={config.table.cell_vertical_padding_pt} onChange={event => updateTable({ cell_vertical_padding_pt: Number(event.target.value) })} />
        </div>
        <div className="settings-row">
          <div className="settings-row-copy"><strong>表头底色</strong><span>关闭后首行无填充，保留已选颜色。</span></div>
          <AppSwitch aria-label="表头底色" checked={config.table.header_fill} onCheckedChange={header_fill => updateTable({ header_fill })} />
        </div>
        <label className="settings-row">
          <div className="settings-row-copy"><strong>表格对齐</strong></div>
          <select value={config.table.alignment} onChange={event => updateTable({ alignment: event.target.value })}>
            {['左对齐','居中对齐','右对齐'].map(item => <option key={item}>{item}</option>)}
          </select>
        </label>
        <label className="settings-row">
          <div className="settings-row-copy"><strong>单元格垂直对齐</strong></div>
          <select value={config.table.vertical_alignment} onChange={event => updateTable({ vertical_alignment: event.target.value as TableStyleConfig['vertical_alignment'] })}>
            <option value="top">靠上</option><option value="center">居中</option><option value="bottom">靠下</option>
          </select>
        </label>
        <div className="settings-row">
          <div className="settings-row-copy"><strong>行高</strong><span>0 为自动，最高为正文区高度，百分比按此换算。固定值过小会截断文字。</span></div>
          <div className="export-line-spacing-control">
            <select aria-label="行高规则" value={config.table.row_rule} onChange={event => updateTable({ row_rule: event.target.value as TableStyleConfig['row_rule'] })}>
              <option value="atLeast">最小值</option><option value="exact">固定值</option>
            </select>
            <TableMeasure label="行高" length={config.table.row_height} onChange={row_height => updateTable({ row_height })} />
          </div>
        </div>
        <div className="settings-row">
          <div className="settings-row-copy"><strong>允许跨页断行</strong><span>开启后，8 行及以上的表格仍优先保持普通行完整，长内容可跨页。</span></div>
          <AppSwitch aria-label="允许跨页断行" checked={config.table.allow_row_split} onCheckedChange={allow_row_split => updateTable({ allow_row_split })} />
        </div>
        <div className="settings-row">
          <div className="settings-row-copy"><strong>跨页重复表头</strong><span>在每页顶部重复首行。</span></div>
          <AppSwitch aria-label="跨页重复表头" checked={config.table.repeat_header} onCheckedChange={repeat_header => updateTable({ repeat_header })} />
        </div>
        <div className="settings-row">
          <div className="settings-row-copy"><strong>表格铺满正文区</strong><span>双栏时使用单栏宽度。关闭可自定义表宽。</span></div>
          <AppSwitch aria-label="表格铺满正文区" checked={config.table.full_width} onCheckedChange={full_width => updateTable({ full_width })} />
        </div>
        {!config.table.full_width && <div className="settings-row">
          <div className="settings-row-copy"><strong>表格宽度</strong><span>0 为自动，最大为正文区宽度。</span></div>
          <TableMeasure label="表格宽度" length={config.table.table_width} onChange={table_width => updateTable({ table_width })} />
        </div>}
        {!config.table.full_width && !config.table.table_width.value && <div className="settings-row">
          <div className="settings-row-copy"><strong>默认单元格宽度</strong><span>自动表宽时用于未指定列。0 为自动，百分比相对正文区。</span></div>
          <TableMeasure label="默认单元格宽度" length={config.table.cell_width} onChange={cell_width => updateTable({ cell_width })} />
        </div>}
        <div className="settings-row">
          <div className="settings-row-copy"><strong>逐列设置宽度</strong>
            <span>百分比按表宽计算，自动表宽时按正文区计算。未指定的列使用默认宽度或平分余量。超出可用宽度时按比例调整。</span>
          </div>
          <div className="export-column-actions">
            <button className="secondary-action" type="button" onClick={() => updateTable({ column_widths: [...config.table.column_widths, { value: 0, unit: '%' }] })}>添加列宽</button>
            {!!config.table.column_widths.length && <button className="secondary-action" type="button" onClick={() => updateTable({ column_widths: config.table.column_widths.slice(0,-1) })}>移除末项</button>}
          </div>
        </div>
        {config.table.column_widths.map((length, index) => (
          <div className="settings-row" key={index}>
            <div className="settings-row-copy"><strong>第 {index + 1} 列</strong></div>
            <TableMeasure label={`第 ${index + 1} 列宽度`} length={length}
              onChange={next => updateTable({ column_widths: config.table.column_widths.map((item,i) => i === index ? next : item) })} />
          </div>
        ))}
      </div>
      <div className="export-template-subsection">
        <div className="export-template-subsection-head">
          <strong>表格题注</strong>
          <span>题注在表格上方生成，与图片题注分别配置。</span>
        </div>
        <div className="settings-list">
          <label className="settings-row">
            <div className="settings-row-copy"><strong>生成表格题注</strong><span>导出时自动生成“表 1 ……”等连续题注。</span></div>
            <AppSwitch checked={config.table.caption_enabled} onCheckedChange={(checked) => updateTable({ caption_enabled: checked })} />
          </label>
          {config.table.caption_enabled ? (
            <>
              <label className="settings-row">
                <div className="settings-row-copy"><strong>表题字体</strong></div>
                <FontPicker value={config.table.caption_font} options={fontOptions} onChange={(font) => updateTable({ caption_font: font })} />
              </label>
              <label className="settings-row">
                <div className="settings-row-copy"><strong>表题字号</strong></div>
                <select value={config.table.caption_size} onChange={(event) => updateTable({ caption_size: event.target.value })}>
                  {SIZE_OPTIONS.map((size) => <option key={size} value={size}>{size}</option>)}
                </select>
              </label>
              <label className="settings-row">
                <div className="settings-row-copy"><strong>表题对齐方式</strong></div>
                <select value={config.table.caption_alignment} onChange={(event) => updateTable({ caption_alignment: event.target.value })}>
                  {ALIGNMENT_OPTIONS.map((alignment) => <option key={alignment} value={alignment}>{alignment}</option>)}
                </select>
              </label>
              <label className="settings-row">
                <div className="settings-row-copy"><strong>表题加粗</strong></div>
                <AppSwitch checked={config.table.caption_bold} onCheckedChange={(checked) => updateTable({ caption_bold: checked })} />
              </label>
              <label className="settings-row">
                <div className="settings-row-copy"><strong>表题斜体</strong></div>
                <AppSwitch checked={config.table.caption_italic} onCheckedChange={(checked) => updateTable({ caption_italic: checked })} />
              </label>
            </>
          ) : null}
        </div>
      </div>
      {renderTableCellSettings('表头（首行）', 'header_row')}
      {renderTableCellSettings('表格正文', 'body_cell')}
      <label className="settings-row">
        <div className="settings-row-copy">
          <strong>单独设置首列样式</strong>
          <small>关闭时首列沿用表格正文样式，表头保持不变。</small>
        </div>
        <AppSwitch aria-label="单独设置首列样式" checked={config.table.first_column_enabled}
          onCheckedChange={checked => updateTable({ first_column_enabled: checked })} />
      </label>
      {config.table.first_column_enabled && renderTableCellSettings('首列（不含表头）', 'first_column')}
    </>
  );

  const renderImageSettings = () => (
    <>
      <div className="settings-list">
        <label className="settings-row">
          <div className="settings-row-copy"><strong>图片最大宽度（%）</strong></div>
          <BufferedNumberInput type="number" min={10} max={100} step={1} value={config.image.max_width_percent} onChange={(event) => updateImage({ max_width_percent: Number(event.target.value) })} />
        </label>
        <label className="settings-row">
          <div className="settings-row-copy"><strong>图片对齐方式</strong></div>
          <select value={config.image.alignment} onChange={(event) => updateImage({ alignment: event.target.value })}>
            {ALIGNMENT_OPTIONS.map((alignment) => <option key={alignment} value={alignment}>{alignment}</option>)}
          </select>
        </label>
        <label className="settings-row">
          <div className="settings-row-copy"><strong>生成图片题注</strong><span>导出时自动生成“图 1 ……”等连续题注。</span></div>
          <AppSwitch checked={config.image.caption_enabled} onCheckedChange={(checked) => updateImage({ caption_enabled: checked })} />
        </label>
        <label className="settings-row">
          <div className="settings-row-copy"><strong>图题字体</strong></div>
          <FontPicker value={config.image.caption_font} options={fontOptions} onChange={(font) => updateImage({ caption_font: font })} />
        </label>
        <label className="settings-row">
          <div className="settings-row-copy"><strong>图题字号</strong></div>
          <select value={config.image.caption_size} onChange={(event) => updateImage({ caption_size: event.target.value })}>
            {SIZE_OPTIONS.map((size) => <option key={size} value={size}>{size}</option>)}
          </select>
        </label>
        <label className="settings-row">
          <div className="settings-row-copy"><strong>图题对齐方式</strong></div>
          <select value={config.image.caption_alignment} onChange={(event) => updateImage({ caption_alignment: event.target.value })}>
            {ALIGNMENT_OPTIONS.map((alignment) => <option key={alignment} value={alignment}>{alignment}</option>)}
          </select>
        </label>
        <label className="settings-row">
          <div className="settings-row-copy"><strong>图题加粗</strong></div>
          <AppSwitch checked={config.image.caption_bold} onCheckedChange={(checked) => updateImage({ caption_bold: checked })} />
        </label>
        <label className="settings-row">
          <div className="settings-row-copy"><strong>图题斜体</strong></div>
          <AppSwitch checked={config.image.caption_italic} onCheckedChange={(checked) => updateImage({ caption_italic: checked })} />
        </label>
      </div>
    </>
  );

  const renderCoverSettings = () => (
    <>
      <div className="settings-list">
        <label className="settings-row">
          <div className="settings-row-copy"><strong>启用独立封面</strong><span>导出时在正文前生成封面页，仅对招投标 Word 导出生效。</span></div>
          <AppSwitch checked={config.cover.enabled} onCheckedChange={(checked) => updateCover({ enabled: checked })} />
        </label>
        <div className="settings-row">
          <div className="settings-row-copy"><strong>Logo / 封面标识</strong><span>支持 PNG、JPG，文件会复制到本地模板资源目录。</span></div>
          <div className="export-cover-logo-actions">
            <button type="button" className="secondary-action" onClick={() => { void handleSelectCoverLogo(); }}>{config.cover.logo_path ? '更换 Logo' : '选择 Logo'}</button>
            {config.cover.logo_path ? <button type="button" className="ghost-action" onClick={() => updateCover({ logo_path: '' })}>移除</button> : null}
          </div>
        </div>
        <label className="settings-row">
          <div className="settings-row-copy"><strong>Logo 宽度</strong><span>导出宽度，范围 1～12 厘米。</span></div>
          <div className="number-unit-control"><BufferedNumberInput type="number" min="1" max="12" step="0.1" value={config.cover.logo_width_cm} onChange={(event) => updateCover({ logo_width_cm: Number(event.target.value) })} /><span>厘米</span></div>
        </label>
        <label className="settings-row">
          <div className="settings-row-copy"><strong>项目名称</strong><span>使用 {'{project_name}'} 可在导出时自动替换实际项目名。</span></div>
          <input value={config.cover.project_name} onChange={(event) => updateCover({ project_name: event.target.value })} />
        </label>
        <label className="settings-row">
          <div className="settings-row-copy"><strong>文档名称</strong></div>
          <input value={config.cover.document_title} onChange={(event) => updateCover({ document_title: event.target.value })} />
        </label>
        <label className="settings-row">
          <div className="settings-row-copy"><strong>招标人</strong><span>可直接填写“招标人：××单位”，留空则不显示。</span></div>
          <input value={config.cover.tenderer} onChange={(event) => updateCover({ tenderer: event.target.value })} />
        </label>
        <label className="settings-row">
          <div className="settings-row-copy"><strong>投标人</strong><span>可直接填写“投标人：××单位”，留空则不显示。</span></div>
          <input value={config.cover.bidder} onChange={(event) => updateCover({ bidder: event.target.value })} />
        </label>
        <label className="settings-row">
          <div className="settings-row-copy"><strong>编制日期</strong><span>使用 {'{date}'} 可在导出时自动填写当天日期。</span></div>
          <input value={config.cover.compilation_date} onChange={(event) => updateCover({ compilation_date: event.target.value })} />
        </label>
        <label className="settings-row">
          <div className="settings-row-copy"><strong>字体</strong></div>
          <FontPicker value={config.cover.font} options={fontOptions} onChange={(font) => updateCover({ font })} />
        </label>
        <label className="settings-row">
          <div className="settings-row-copy"><strong>项目名称字号</strong></div>
          <select value={config.cover.project_name_size} onChange={(event) => updateCover({ project_name_size: event.target.value })}>{SIZE_OPTIONS.map((size) => <option key={size} value={size}>{size}</option>)}</select>
        </label>
        <label className="settings-row">
          <div className="settings-row-copy"><strong>文档名称字号</strong></div>
          <select value={config.cover.document_title_size} onChange={(event) => updateCover({ document_title_size: event.target.value })}>{SIZE_OPTIONS.map((size) => <option key={size} value={size}>{size}</option>)}</select>
        </label>
        <label className="settings-row">
          <div className="settings-row-copy"><strong>落款字号</strong></div>
          <select value={config.cover.info_size} onChange={(event) => updateCover({ info_size: event.target.value })}>{SIZE_OPTIONS.map((size) => <option key={size} value={size}>{size}</option>)}</select>
        </label>
        <label className="settings-row">
          <div className="settings-row-copy"><strong>对齐方式</strong></div>
          <select value={config.cover.alignment} onChange={(event) => updateCover({ alignment: event.target.value })}>{ALIGNMENT_OPTIONS.map((alignment) => <option key={alignment} value={alignment}>{alignment}</option>)}</select>
        </label>
        <label className="settings-row">
          <div className="settings-row-copy"><strong>文字颜色</strong></div>
          <input type="color" value={config.cover.text_color} onChange={(event) => updateCover({ text_color: event.target.value })} />
        </label>
        <label className="settings-row">
          <div className="settings-row-copy"><strong>封面文字加粗</strong></div>
          <AppSwitch checked={config.cover.bold} onCheckedChange={(checked) => updateCover({ bold: checked })} />
        </label>
        <label className="settings-row">
          <div className="settings-row-copy"><strong>封面不显示页眉页脚</strong><span>开启后封面不显示页眉、页脚和页码，正文页码从设置值开始。</span></div>
          <AppSwitch checked={config.cover.hide_header_footer} onCheckedChange={(checked) => updateCover({ hide_header_footer: checked })} />
        </label>
      </div>
    </>
  );

  const renderActiveSettings = () => {
    if (activeTab === 'quick') return renderQuickSettings();
    if (activeTab === 'layout') return renderLayoutSettings();
    if (activeTab === 'heading') return renderHeadingSettings();
    if (activeTab === 'body') return renderBodySettings();
    if (activeTab === 'table') return renderTableSettings();
    if (activeTab === 'image') return renderImageSettings();
    if (activeTab === 'cover') return renderCoverSettings();
    return null;
  };

  if (!loaded) {
    return <div className="settings-page export-template-page"><div className="settings-page-scroll"><div className="export-format-loading" role="status">加载中...</div></div></div>;
  }

  if (loadError) {
    return (
      <div className="settings-page export-template-page">
        <div className="settings-page-scroll">
          <div className="export-template-error-state" role="alert">
            <strong>模板加载失败</strong>
            <span>{loadError}</span>
            <button type="button" className="primary-action" onClick={() => setLoadRevision((value) => value + 1)}>重新读取模板</button>
            {onBack ? <button type="button" className="secondary-action" onClick={returnToTemplates}>返回我的模板</button> : null}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className={`settings-page export-template-page${getStoredUiAppearance() === 'modern' ? ' modern-export-template-page' : ''}`}>
      {saveError && <div className="template-editor-error" role="alert"><strong>模板未保存</strong><span>{saveError}</span></div>}
      <div className="settings-page-scroll export-template-scroll">
        {getStoredUiAppearance() === 'modern' ? (
          <div className="modern-template-shell">
            <aside className="modern-template-navigation">
              <div className="modern-template-navigation-head">
                <strong>模板设计</strong>
                <small>调整样式并同步查看页面预览</small>
              </div>
              <nav role="tablist" aria-label="模板设置分类" onKeyDown={handleTabListKeyDown}>
                {templateTabs.map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    id={`modern-template-tab-${tab.id}`}
                    aria-controls="modern-template-panel"
                    aria-selected={activeTab === tab.id}
                    tabIndex={activeTab === tab.id ? 0 : -1}
                    className={activeTab === tab.id ? 'is-active' : ''}
                    disabled={saving}
                    onClick={() => { setActiveTab(tab.id); setSmallView('settings'); }}
                  >
                    <span><strong>{tab.label}</strong><small>{modernTabDescriptions[tab.id]}</small></span>
                  </button>
                ))}
              </nav>
            </aside>
            <div className="modern-template-main">
              <header className="modern-template-stage-head">
                <div><h2>{templateTabs.find((tab) => tab.id === activeTab)?.label}</h2><p>{modernTabDescriptions[activeTab]}</p></div>
                <small>{config.template_name.trim() || (mode === 'create' ? '新模板' : '当前模板')}</small>
              </header>
              <div className="template-editor-view-switch" role="group" aria-label="编辑器视图"><button type="button" aria-pressed={smallView === 'settings'} onClick={() => setSmallView('settings')}>参数设置</button><button type="button" aria-pressed={smallView === 'preview'} onClick={() => setSmallView('preview')}>排版预览</button></div>
              <div data-small-view={smallView} className="export-template-workspace modern-template-workspace" role="tabpanel" id="modern-template-panel" aria-labelledby={`modern-template-tab-${activeTab}`}>
                <section className="settings-page-section export-template-editor"><fieldset className="export-template-fields" disabled={saving} aria-label="模板参数">{renderActiveSettings()}</fieldset></section>
                <TemplatePreview config={config} previewStyle={previewStyle} showGuide />
              </div>
            </div>
          </div>
        ) : <><div className="settings-tab-shell" role="tablist" aria-label="模版设置分类">
          {templateTabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              className={`settings-tab ${activeTab === tab.id ? 'is-active' : ''}`}
              onClick={() => setActiveTab(tab.id)}
              role="tab"
              aria-selected={activeTab === tab.id}
            >
              {tab.label}
            </button>
          ))}
        </div>
        <div className="export-template-workspace">
          <section className="settings-page-section export-template-editor">
            <fieldset className="export-template-fields" disabled={saving} aria-label="模板参数">{renderActiveSettings()}</fieldset>
          </section>
          <TemplatePreview config={config} previewStyle={previewStyle} showGuide />
        </div></>}
      </div>
      <Dialog.Root
        open={exportProgress.open}
        onOpenChange={(open) => {
          if (!open && !exportProgress.running) {
            setExportProgress(initialExportProgress);
          }
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="content-regenerate-modal" />
          <Dialog.Content className="export-progress-card">
            <div className="content-regenerate-card-head">
              <span className="section-kicker">导出测试</span>
              <Dialog.Title>{exportProgress.running ? '正在导出测试' : exportProgress.error ? '导出失败' : '导出完成'}</Dialog.Title>
              <Dialog.Description>
                {exportProgress.mermaidCount > 0
                  ? `本次包含 ${exportProgress.mermaidCount} 张 Mermaid 图，导出时会在本地转换成 Word 图片。`
                  : '正在使用当前模板导出已生成的技术方案。'}
              </Dialog.Description>
            </div>
            <div className="export-progress-body">
              <TaskProgressSummary label="导出测试" percent={exportProgress.progress} status={exportProgress.error ? 'exception' : exportProgress.running ? 'active' : 'success'} />
              <p>{exportProgress.message || '正在处理导出任务，请稍候。'}</p>
              {exportProgress.warnings.length > 0 && (
                <div className="export-warning-list">
                  <strong>需要核对</strong>
                  {exportProgress.warnings.map((warning, index) => <small key={`${index}-${warning}`}>{warning}</small>)}
                </div>
              )}
            </div>
            {!exportProgress.running && (
              <div className="content-regenerate-actions">
                {!exportProgress.error && exportProgress.filePath && <button className="primary-action" type="button" onClick={() => { void handleOpenExportedFile(); }}>打开文件</button>}
                <Dialog.Close className={exportProgress.filePath && !exportProgress.error ? 'secondary-action' : 'primary-action'} type="button">知道了</Dialog.Close>
              </div>
            )}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
      <Dialog.Root open={previewFullscreenOpen} onOpenChange={setPreviewFullscreenOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="export-template-fullscreen-overlay" />
          <Dialog.Content className="export-template-fullscreen-dialog" onCloseAutoFocus={(event) => { if (fullscreenTrigger.current?.isConnected) { event.preventDefault(); fullscreenTrigger.current.focus(); } }}>
            <Dialog.Title className="export-template-fullscreen-title">全屏预览</Dialog.Title>
            <Dialog.Description className="export-template-fullscreen-description">当前模板的全屏排版预览。</Dialog.Description>
            <Dialog.Close className="export-template-fullscreen-close" type="button" onClick={() => setPreviewFullscreenOpen(false)}>退出全屏</Dialog.Close>
            <TemplatePreview config={config} previewStyle={previewStyle} showGuide />
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
      {getStoredUiAppearance() === 'modern'
        ? <DockedActionBar label="模板编辑操作" leading={[...(navigationToolbarGroup?.actions || []), ...previewToolbarGroup.actions, ...resetToolbarGroup.actions, ...exportTestToolbarGroup.actions]} trailing={isDirty ? saveToolbarGroups[1].actions : []} status={saving ? '正在保存…' : saveError ? '保存失败' : isDirty ? hasUnsavedChanges ? '修改尚未保存' : '新模板尚未创建' : '已保存'} />
        : <FloatingToolbar groups={toolbarGroups} label="模版设置保存工具条" />}
    </div>
  );
}

export function TemplatePreview({ config, previewStyle, showGuide = false }: { config: ExportFormatConfig; previewStyle: CSSProperties; showGuide?: boolean }) {
  const previewStageRef = useRef<HTMLDivElement | null>(null);
  const measureRef = useRef<HTMLDivElement | null>(null);
  const [viewportSize, setViewportSize] = useState<PreviewViewportSize>({ width: 0, height: 0 });
  const [paginationMetrics, setPaginationMetrics] = useState<PreviewPaginationMetrics>({ bodyHeight: 0, blockHeights: {} });
  const [coverLogoPreview, setCoverLogoPreview] = useState('');
  const paperSize = useMemo(() => getPreviewPaperSize(config), [config.page.orientation, config.page.paper_size]);
  const footerText = config.page.footer_enabled ? config.page.footer_text.trim() : '';
  const showFooterArea = Boolean(footerText) || config.page.page_number_enabled;
  const previewScale = useMemo(() => {
    const ratios = [1];
    if (viewportSize.width > 0 && paperSize.widthPx > 0) {
      ratios.push(viewportSize.width / paperSize.widthPx);
    }

    return Math.max(0.01, Math.min(...ratios));
  }, [paperSize.widthPx, viewportSize.width]);
  const scaleBoxStyle = useMemo<CSSProperties>(() => ({
    width: `${paperSize.widthPx * previewScale}px`,
  }), [paperSize.widthPx, previewScale]);
  const pageShellStyle = useMemo<CSSProperties>(() => ({
    width: `${paperSize.widthPx * previewScale}px`,
    height: `${paperSize.heightPx * previewScale}px`,
  }), [paperSize.heightPx, paperSize.widthPx, previewScale]);
  const paperStyle = useMemo<CSSProperties>(() => ({
    ...previewStyle,
    transform: `scale(${previewScale})`,
  }), [previewScale, previewStyle]);

  useEffect(() => {
    let cancelled = false;
    if (!config.cover.logo_path) {
      setCoverLogoPreview('');
      return () => { cancelled = true; };
    }
    window.yibiao?.bidTemplates.getCoverLogoPreview(config.cover.logo_path)
      .then((result) => { if (!cancelled) setCoverLogoPreview(result?.dataUrl || ''); })
      .catch(() => { if (!cancelled) setCoverLogoPreview(''); });
    return () => { cancelled = true; };
  }, [config.cover.logo_path]);

  const coverStyle = useMemo<CSSProperties>(() => ({
    fontFamily: FONT_TO_CSS[config.cover.font] || config.cover.font,
    color: config.cover.text_color,
    textAlign: ALIGNMENT_TO_CSS[config.cover.alignment] as CSSProperties['textAlign'],
    alignItems: config.cover.alignment === '居中对齐' ? 'center' : config.cover.alignment === '右对齐' ? 'flex-end' : 'flex-start',
    fontWeight: config.cover.bold ? 700 : 400,
  }), [config.cover]);

  const previewCoverText = useCallback((value: string) => String(value || '')
    .replaceAll('{project_name}', '项目名称（导出时自动替换）')
    .replaceAll('{date}', new Date().toLocaleDateString('zh-CN')), []);

  const renderPageHeader = () => (
    config.page.header_enabled ? (
      <div className={`export-template-page-header is-${config.page.header_footer_style || 'plain'}`} style={{ backgroundColor: config.page.header_footer_style === 'band' ? config.page.chrome_bar_color : undefined, borderColor: config.page.header_footer_style === 'frame' ? config.page.chrome_accent_color : undefined }}>
        {config.page.header_text.trim() || '\u00a0'}
      </div>
    ) : null
  );

  const renderPageFooter = (pageIndex: number) => {
    if (!showFooterArea) return null;
    const pageNo = Math.max(1, Number(config.page.page_number_start) || 1) + pageIndex;
    const pageNumberText = String(config.page.page_number_format || '第{page}页').replace('{page}', String(pageNo));

    return (
      <div className={`export-template-page-footer is-${config.page.footer_enabled ? config.page.header_footer_style || 'plain' : 'plain'}`} style={{ ...(config.page.footer_enabled ? {} : { textAlign: 'center' }), backgroundColor: config.page.footer_enabled && config.page.header_footer_style === 'band' ? config.page.chrome_accent_color : undefined, borderColor: config.page.header_footer_style === 'frame' ? config.page.chrome_accent_color : undefined }}>
        {footerText && <span>{footerText}</span>}
        {config.page.page_number_enabled && <span>{pageNumberText}</span>}
      </div>
    );
  };

  useEffect(() => {
    const node = previewStageRef.current;
    if (!node) return;

    const updateSize = (rect: DOMRectReadOnly) => {
      const nextSize = {
        width: Math.max(0, Math.floor(rect.width)),
        height: Math.max(0, Math.floor(rect.height)),
      };
      setViewportSize((prev) => (
        prev.width === nextSize.width && prev.height === nextSize.height ? prev : nextSize
      ));
    };

    updateSize(node.getBoundingClientRect());
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (entry) updateSize(entry.contentRect);
    });
    observer.observe(node);

    return () => observer.disconnect();
  }, []);

  const renderPreviewHeadingRow = (level: 1 | 2 | 3 | 4 | 5 | 6, id: string, title: string) => {
    const HeadingTag = `h${level}` as 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6';
    return (
      <div className={`export-template-chapter-heading-row is-level-${level}`}>
        <HeadingTag>{headingPreviewTitle(config, level, id, title)}</HeadingTag>
      </div>
    );
  };

  const renderPreviewContentRow = (content: ReactNode) => (
    <div className="export-template-chapter-content-row">{content}</div>
  );

  const renderPreviewLeafRow = (level: 1 | 2 | 3 | 4 | 5 | 6, id: string, title: string, content: ReactNode) => {
    if (!config.heading_border.min_heading_left_enabled) {
      return (
        <>
          {renderPreviewHeadingRow(level, id, title)}
          {renderPreviewContentRow(content)}
        </>
      );
    }

    const HeadingTag = `h${level}` as 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6';
    return (
      <div className={`export-template-chapter-leaf-row is-level-${level}`}>
        <div className="export-template-chapter-leaf-title">
          <HeadingTag>{title}</HeadingTag>
        </div>
        <div className="export-template-chapter-leaf-content">{content}</div>
      </div>
    );
  };

  const previewBlocks = useMemo<PreviewBlock[]>(() => {
    const area = contentArea(config.page, PAPER_DIMENSIONS[config.page.paper_size as PaperSize] || PAPER_DIMENSIONS.a4);
    const grid = tableGeometry(config.table, area, 3);
    const serviceTable = (
      <figure className="export-template-table-figure">
        {config.table.caption_enabled ? <figcaption>表 1 项目实施阶段</figcaption> : null}
        <table style={{
          width: grid.width ? `${100 * grid.width / area.width}%` : 'auto',
          tableLayout: grid.width ? 'fixed' : 'auto',
          marginLeft: config.table.alignment === '左对齐' ? 0 : 'auto',
          marginRight: config.table.alignment === '右对齐' ? 0 : 'auto',
          '--ef-row-height': grid.row ? `${grid.row / 20}pt` : 'auto',
          '--ef-cell-align': config.table.vertical_alignment === 'center' ? 'middle' : config.table.vertical_alignment,
        } as CSSProperties}>
          {!!grid.width && <colgroup>{grid.columns.map((width,i) => <col key={i} style={{ width: `${100 * width / grid.width}%` }} />)}</colgroup>}
          <thead>
            <tr>
              <th>阶段</th>
              <th>内容</th>
              <th>输出</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>准备</td>
              <td>资料梳理与计划确认</td>
              <td>实施计划</td>
            </tr>
            <tr>
              <td>执行</td>
              <td>方案落地与质量检查</td>
              <td>交付成果</td>
            </tr>
          </tbody>
        </table>
      </figure>
    );
    const processFigure = (
      <figure className="export-template-image-figure">
        <div className="export-template-image-placeholder">图片预览</div>
        {config.image.caption_enabled ? <figcaption>图 1 项目实施流程示意</figcaption> : null}
      </figure>
    );

    if (config.heading_border.enabled) {
      const frameBlock = (id: string, content: ReactNode, fallbackHeight: number, startsNewPage = false): PreviewBlock => ({
        id,
        fallbackHeight,
        startsNewPage,
        content: <section className="export-template-chapter-frame is-fragment">{content}</section>,
      });

      return [
        frameBlock('frame-1-h1', renderPreviewHeadingRow(1, '1', '项目实施方案'), 58),
        frameBlock('frame-1-intro', renderPreviewContentRow(<p>本节展示模板设置在导出文档中的基础排版效果，包括页面边距、正文样式、标题层级和表格展示。</p>), 74),
        frameBlock('frame-1-h2', renderPreviewHeadingRow(2, '1.1', '总体目标'), 46),
        frameBlock('frame-1-goal', renderPreviewContentRow(<p>围绕项目建设目标，结合招标文件要求，形成可执行、可检查、可交付的技术实施方案。</p>), 74),
        frameBlock('frame-1-h3', renderPreviewHeadingRow(3, '1.1.1', '实施安排'), 42),
        frameBlock('frame-1-plan', renderPreviewContentRow(<p>项目团队将按阶段推进需求确认、方案设计、系统实施、联调测试和验收交付等工作。</p>), 74),
        frameBlock('frame-1-h4', renderPreviewHeadingRow(4, '1.1.1.1', '需求确认'), 38),
        frameBlock('frame-1-confirm', renderPreviewContentRow(<p>明确业务边界、交付范围和关键验收指标，形成统一的实施依据。</p>), 74),
        frameBlock('frame-1-h5', renderPreviewHeadingRow(5, '1.1.1.1.1', '资料收集'), 34),
        frameBlock('frame-1-collect', renderPreviewContentRow(<p>整理招标文件、现状资料和接口清单，支撑后续方案细化。</p>), 74),
        frameBlock('frame-1-leaf-1', renderPreviewLeafRow(6, '1.1.1.1.1.1', '记录归档', <>
                <p>对确认过程、会议纪要和问题闭环结果进行留痕归档。</p>
                <ul>
                  <li>建立项目启动、过程检查和验收交付的闭环机制。</li>
                  <li>按周同步风险、进度和资源需求，确保实施节奏可控。</li>
                </ul>
                <ol>
                  <li>完成资料接收和范围确认。</li>
                  <li>完成过程复核和成果归档。</li>
                </ol>
                {processFigure}
              </>), 250),
        frameBlock('frame-1-leaf-2', renderPreviewLeafRow(6, '1.1.1.1.1.2', '过程复核', <p>对关键节点的确认材料、实施记录和交付清单进行复核，确保过程资料完整一致。</p>), 82),
        frameBlock('frame-1-leaf-3', renderPreviewLeafRow(6, '1.1.1.1.1.3', '资料归档', <p>按项目阶段整理归档目录、会议纪要、问题闭环记录和验收支撑材料。</p>), 82),
        frameBlock('frame-2-h1', renderPreviewHeadingRow(1, '2', '运维保障方案'), 58, config.heading_level1_page_break_before),
        frameBlock('frame-2-intro', renderPreviewContentRow(<p>本章展示第二个一级目录，用于预览一级标题另起页、页眉页脚延续和章节页框跨页排版效果。</p>), 74),
        frameBlock('frame-2-leaf-1', renderPreviewLeafRow(2, '2.1', '监控中心值守', <p>值守团队按照 7×24 小时轮班机制开展监控、告警确认、事件记录和问题派单。</p>), 82),
        frameBlock('frame-2-leaf-2', renderPreviewLeafRow(2, '2.2', '故障响应机制', <><p>发现系统异常后，按照分级响应流程定位影响范围，组织软件、网络和硬件人员协同处理。</p>{serviceTable}</>), 210),
        frameBlock('frame-2-leaf-3', renderPreviewLeafRow(2, '2.3', '巡检维护计划', <p>定期检查系统运行状态、设备资源和关键链路，形成巡检记录和问题整改清单。</p>), 82),
        frameBlock('frame-2-leaf-4', renderPreviewLeafRow(2, '2.4', '质量保障措施', <p>通过交付检查、过程复盘和服务评价，持续优化运维质量和响应效率。</p>), 82),
      ];
    }

    return [
      { id: 'h1-1', fallbackHeight: 64, content: <h1>{headingPreviewTitle(config, 1, '1', '项目实施方案')}</h1> },
      { id: 'p-1', fallbackHeight: 64, content: <p>本节展示模板设置在导出文档中的基础排版效果，包括页面边距、正文样式、标题层级和表格展示。</p> },
      { id: 'h2-1', fallbackHeight: 46, content: <h2>{headingPreviewTitle(config, 2, '1.1', '总体目标')}</h2> },
      { id: 'p-2', fallbackHeight: 64, content: <p>围绕项目建设目标，结合招标文件要求，形成可执行、可检查、可交付的技术实施方案。</p> },
      { id: 'h3-1', fallbackHeight: 40, content: <h3>{headingPreviewTitle(config, 3, '1.1.1', '实施安排')}</h3> },
      { id: 'p-3', fallbackHeight: 64, content: <p>项目团队将按阶段推进需求确认、方案设计、系统实施、联调测试和验收交付等工作。</p> },
      { id: 'h4-1', fallbackHeight: 36, content: <h4>{headingPreviewTitle(config, 4, '1.1.1.1', '需求确认')}</h4> },
      { id: 'p-4', fallbackHeight: 64, content: <p>明确业务边界、交付范围和关键验收指标，形成统一的实施依据。</p> },
      { id: 'h5-1', fallbackHeight: 32, content: <h5>{headingPreviewTitle(config, 5, '1.1.1.1.1', '资料收集')}</h5> },
      { id: 'p-5', fallbackHeight: 64, content: <p>整理招标文件、现状资料和接口清单，支撑后续方案细化。</p> },
      { id: 'h6-1', fallbackHeight: 30, content: <h6>{headingPreviewTitle(config, 6, '1.1.1.1.1.1', '记录归档')}</h6> },
      { id: 'h6-2', fallbackHeight: 30, content: <h6>{headingPreviewTitle(config, 6, '1.1.1.1.1.2', '过程复核')}</h6> },
      { id: 'p-5-2', fallbackHeight: 54, content: <p>对关键节点的确认材料、实施记录和交付清单进行复核，确保过程资料完整一致。</p> },
      { id: 'h6-3', fallbackHeight: 30, content: <h6>{headingPreviewTitle(config, 6, '1.1.1.1.1.3', '资料归档')}</h6> },
      { id: 'p-5-3', fallbackHeight: 54, content: <p>按项目阶段整理归档目录、会议纪要、问题闭环记录和验收支撑材料。</p> },
      { id: 'list-1', fallbackHeight: 110, content: <ul><li>建立项目启动、过程检查和验收交付的闭环机制。</li><li>按周同步风险、进度和资源需求，确保实施节奏可控。</li><li>保留关键过程记录，便于后续审查和复盘。</li></ul> },
      { id: 'ordered-list-1', fallbackHeight: 82, content: <ol><li>完成资料接收和范围确认。</li><li>完成过程复核和成果归档。</li><li>完成验收支撑材料提交。</li></ol> },
      { id: 'figure-1', fallbackHeight: 150, content: processFigure },
      { id: 'table-1', fallbackHeight: 130, content: serviceTable },
      { id: 'h1-2', startsNewPage: config.heading_level1_page_break_before, fallbackHeight: 64, content: <h1>{headingPreviewTitle(config, 1, '2', '运维保障方案')}</h1> },
      { id: 'p-6', fallbackHeight: 82, content: <p>本章展示第二个一级目录，用于预览一级标题另起页、页眉页脚延续和多页排版效果。</p> },
      { id: 'h2-2', fallbackHeight: 46, content: <h2>{headingPreviewTitle(config, 2, '2.1', '监控中心值守')}</h2> },
      { id: 'p-7', fallbackHeight: 90, content: <p>值守团队按照 7×24 小时轮班机制开展监控、告警确认、事件记录和问题派单，确保关键系统异常能够及时发现、及时响应、及时闭环。</p> },
      { id: 'h2-3', fallbackHeight: 46, content: <h2>{headingPreviewTitle(config, 2, '2.2', '故障响应机制')}</h2> },
      { id: 'p-8', fallbackHeight: 90, content: <p>发现系统异常后，按照分级响应流程定位影响范围，组织软件、网络和硬件人员协同处理，并保留处理过程记录。</p> },
      { id: 'h2-4', fallbackHeight: 46, content: <h2>{headingPreviewTitle(config, 2, '2.3', '巡检维护计划')}</h2> },
      { id: 'p-9', fallbackHeight: 72, content: <p>定期检查系统运行状态、设备资源和关键链路，形成巡检记录和问题整改清单。</p> },
      { id: 'h2-5', fallbackHeight: 46, content: <h2>{headingPreviewTitle(config, 2, '2.4', '质量保障措施')}</h2> },
      { id: 'p-10', fallbackHeight: 72, content: <p>通过交付检查、过程复盘和服务评价，持续优化运维质量和响应效率。</p> },
      { id: 'table-2', fallbackHeight: 130, content: serviceTable },
    ];
  }, [config]);

  useEffect(() => {
    const node = measureRef.current;
    if (!node) return;

    let frameId = 0;
    const measure = () => {
      const body = node.querySelector<HTMLElement>('[data-preview-measure-body="true"]');
      if (!body) return;

      const blockHeights: Record<string, number> = {};
      node.querySelectorAll<HTMLElement>('[data-preview-block-id]').forEach((block) => {
        const blockId = block.dataset.previewBlockId;
        if (blockId) blockHeights[blockId] = Math.ceil(block.getBoundingClientRect().height);
      });

      const bodyHeight = Math.floor(body.getBoundingClientRect().height);
      setPaginationMetrics((prev) => (
        prev.bodyHeight === bodyHeight && arePreviewBlockHeightsEqual(prev.blockHeights, blockHeights)
          ? prev
          : { bodyHeight, blockHeights }
      ));
    };
    const scheduleMeasure = () => {
      cancelAnimationFrame(frameId);
      frameId = requestAnimationFrame(measure);
    };

    scheduleMeasure();
    const observer = new ResizeObserver(scheduleMeasure);
    observer.observe(node);
    node.querySelectorAll<HTMLElement>('[data-preview-block-id]').forEach((block) => observer.observe(block));

    return () => {
      cancelAnimationFrame(frameId);
      observer.disconnect();
    };
  }, [previewBlocks, previewStyle, showFooterArea]);

  const previewPages = useMemo(() => {
    const bodyHeight = paginationMetrics.bodyHeight || Math.max(240, Math.round(paperSize.heightPx * 0.68));
    const pages: PreviewBlock[][] = [[]];
    let usedHeight = 0;

    previewBlocks.forEach((block) => {
      const measuredHeight = paginationMetrics.blockHeights[block.id] || block.fallbackHeight;
      const blockHeight = Math.max(1, Math.ceil(measuredHeight));
      const currentPage = pages[pages.length - 1];
      const shouldStartNewPage = (block.startsNewPage && currentPage.length > 0)
        || (currentPage.length > 0 && usedHeight + blockHeight > bodyHeight);

      if (shouldStartNewPage) {
        pages.push([]);
        usedHeight = 0;
      }

      pages[pages.length - 1].push(block);
      usedHeight += Math.min(blockHeight, bodyHeight);
    });

    return pages.filter((page) => page.length > 0);
  }, [paginationMetrics.blockHeights, paginationMetrics.bodyHeight, paperSize.heightPx, previewBlocks]);

  const renderPreviewBlock = (block: PreviewBlock, measure = false) => (
    <div key={block.id} className="export-template-preview-block" data-preview-block-id={measure ? block.id : undefined}>
      {block.content}
    </div>
  );

  return (
    <aside className="settings-page-section export-template-preview-panel" aria-label="模板预览">
      {showGuide && <div className="template-preview-guide"><strong>排版预览</strong><span>使用示例内容展示样式，最终效果请以导出的 Word 为准。</span></div>}
      <div className="export-template-preview-scroll" ref={previewStageRef}>
        <div className="export-template-preview-scale-box" style={scaleBoxStyle}>
          <div className="export-template-preview-page-stack">
            {config.cover.enabled ? (
              <div className="export-template-preview-page-shell" style={pageShellStyle}>
                <div className="export-format-paper export-format-preview-content export-template-preview-paper" style={paperStyle}>
                  {!config.cover.hide_header_footer ? renderPageHeader() : null}
                  <div className="export-template-cover-page" style={coverStyle}>
                    {coverLogoPreview ? <img className="export-template-cover-logo" src={coverLogoPreview} alt="封面 Logo" style={{ width: `${config.cover.logo_width_cm}cm` }} /> : null}
                    <div className="export-template-cover-project" style={{ fontSize: `${SIZE_TO_PT[config.cover.project_name_size] || 22}pt` }}>{previewCoverText(config.cover.project_name)}</div>
                    <div className="export-template-cover-title" style={{ fontSize: `${SIZE_TO_PT[config.cover.document_title_size] || 42}pt` }}>{previewCoverText(config.cover.document_title)}</div>
                    <div className="export-template-cover-info" style={{ fontSize: `${SIZE_TO_PT[config.cover.info_size] || 14}pt` }}>
                      {config.cover.tenderer ? <div>{previewCoverText(config.cover.tenderer)}</div> : null}
                      {config.cover.bidder ? <div>{previewCoverText(config.cover.bidder)}</div> : null}
                      {config.cover.compilation_date ? <div>{previewCoverText(config.cover.compilation_date)}</div> : null}
                    </div>
                  </div>
                  {!config.cover.hide_header_footer ? renderPageFooter(0) : null}
                </div>
              </div>
            ) : null}
            {previewPages.map((page, pageIndex) => (
              <div key={pageIndex} className="export-template-preview-page-shell" style={pageShellStyle}>
                <div className="export-format-paper export-format-preview-content export-template-preview-paper" style={paperStyle}>
                  {renderPageHeader()}
                  <div className={`export-template-page-body${config.page.two_column ? ' is-two-column' : ''}`}>
                    {page.map((block) => renderPreviewBlock(block))}
                  </div>
                  {renderPageFooter(pageIndex + (config.cover.enabled && !config.cover.hide_header_footer ? 1 : 0))}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
      <div className="export-template-preview-measure" ref={measureRef} aria-hidden="true">
        <div className="export-format-paper export-format-preview-content export-template-preview-paper" style={previewStyle}>
          {renderPageHeader()}
          <div className={`export-template-page-body${config.page.two_column ? ' is-two-column' : ''}`} data-preview-measure-body="true">
            {previewBlocks.map((block) => renderPreviewBlock(block, true))}
          </div>
          {renderPageFooter(0)}
        </div>
      </div>
    </aside>
  );
}

export default ExportFormatPage;
