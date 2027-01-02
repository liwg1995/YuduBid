import { ConfigProvider, theme } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { useMemo, type ReactNode } from 'react';
import type { ThemeConfig } from 'antd';
import useResolvedUiPalette from './useResolvedUiPalette';

// 同一页面的搜索框、表格和分页共享配色，避免每次挂载都强制计算整页样式。
let lastTheme: { palette: string; config: ThemeConfig } | undefined;
function enterpriseTheme(palette: string): ThemeConfig {
  const css = getComputedStyle(document.documentElement);
  const color = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;
  // 五套配色分别共享变量作用域，切换主题时重新读取颜色。
  const cssVar = { key: `yb-enterprise-${palette}` };
  if (palette !== 'modern') {
    const surface = color('--yb-surface', '#ffffff');
    const modernLight = palette === 'modern-light';
    const control = color(modernLight ? '--yb-bg' : '--yb-control-bg', surface);
    const primary = color('--yb-primary', '#2174fd');
    return { cssVar, algorithm: palette === 'dark' ? theme.darkAlgorithm : theme.defaultAlgorithm, token: {
      colorPrimary: primary, colorLink: primary,
      ...(modernLight && {
        colorTextDisabled: color('--yb-text-muted', '#58667e'),
        colorLinkHover: color('--yb-primary-hover', '#5140b5'),
        colorLinkActive: color('--yb-primary-deep', '#48369e'),
        colorIcon: color('--yb-text', '#202638'),
        colorIconHover: color('--yb-primary-deep', '#48369e'),
        colorError: color('--yb-danger', '#b12543'),
        colorSuccess: color('--yb-success', '#076b52'),
        colorWarning: color('--day-warning', '#895008'),
        colorInfo: color('--day-info', '#205ca8'),
      }),
      colorBgContainer: surface, colorBgElevated: surface, colorText: color('--yb-text', '#172033'),
      colorTextSecondary: color('--yb-text-soft', '#606266'), colorTextPlaceholder: color('--yb-text-muted', '#909399'),
      colorBorder: color('--yb-control-border', '#dcdfe6'), colorBorderSecondary: color('--yb-border-soft', '#e8edf6'),
      fontSize:14, lineHeight:22/14, borderRadius:8, controlHeight:32,
    }, components: {
      Table: {
        headerBg: control, headerSortActiveBg: control, headerSortHoverBg: control, bodySortBg: surface, rowHoverBg: control,
        cellPaddingBlockMD: 12, cellPaddingInlineMD: 12,
        ...(modernLight && {
          colorText: color('--day-reading', '#30394d'),
          headerColor: color('--yb-text', '#202638'),
        }),
      },
      Progress: { defaultColor: primary, remainingColor: color('--yb-border', '#dcdfe6') },
      ...(modernLight && {
        Button: { colorPrimaryHover: color('--yb-primary-hover', '#5140b5') },
        Form: { labelColor: color('--day-label', '#354158') },
        Descriptions: { labelColor: color('--day-label', '#354158'), contentColor: color('--day-reading', '#30394d') },
        Tree: { indentSize: 12, titleHeight: 32, nodeSelectedBg: color('--day-selected', '#edeaff'), nodeHoverBg: control },
      }),
    } };
  }
  const primary = color('--yb-primary', '#ada1ff');
  const surface = color('--yb-surface', '#161f30');
  const control = color('--yb-control-bg', '#1a2638');
  const text = color('--yb-text', '#f0f4ff');
  const label = color('--modern-label', '#d0dbee');
  const hover = color('--modern-hover', '#26354c');
  const divider = color('--yb-border-soft', '#263247');
  return { cssVar, algorithm: theme.darkAlgorithm, token: {
    colorPrimary: primary, colorLink: color('--modern-link', '#c7bcff'), colorLinkHover: '#ded6ff',
    colorBgContainer: surface, colorBgElevated: control, colorText: text,
    colorIcon: text, colorIconHover: primary,
    colorTextSecondary: color('--yb-text-soft', '#bdcbe0'), colorTextPlaceholder: color('--yb-text-muted', '#aabbd2'), colorTextDisabled: '#94a3bb',
    colorBorder: color('--yb-control-border', '#3e4d65'), colorBorderSecondary: divider,
    fontSize: 14, lineHeight: 22 / 14, borderRadius: 8, controlHeight: 32,
  }, components: {
    // 筛选菜单的确认按钮使用实色，危险项悬停时切换到浅红底、深色字。
    Button: { colorPrimary: color('--yb-button-primary-bg', '#7165ce'), colorPrimaryHover: color('--yb-button-primary-hover-bg', '#665ac0') },
    Dropdown: { colorError: color('--yb-button-danger-text', '#ffa39e'), colorTextLightSolid: color('--yb-bg', '#0c1220') },
    Table: {
      headerBg: control, headerSortActiveBg: control, headerSortHoverBg: hover, bodySortBg: surface, rowHoverBg: hover,
      colorText: color('--modern-reading', '#dce5f5'), headerColor: text, cellPaddingBlockMD: 12, cellPaddingInlineMD: 12,
    },
    Form: { labelColor: label },
    Descriptions: { labelColor: label, contentColor: color('--modern-reading', '#dce5f5') },
    Progress: { defaultColor: primary, remainingColor: color('--yb-border', '#303a4d') },
    Tree: { indentSize: 12, titleHeight: 32, nodeSelectedBg: color('--modern-selected', '#343955'), nodeHoverBg: hover },
  } };
}

export default function EnterpriseUiProvider({ children }: { children: ReactNode }) {
  const palette = useResolvedUiPalette();
  const config = useMemo(() => {
    if (lastTheme?.palette !== palette) lastTheme = { palette, config: enterpriseTheme(palette) };
    return lastTheme.config;
  }, [palette]);
  return <ConfigProvider locale={zhCN} theme={config}>{children}</ConfigProvider>;
}
