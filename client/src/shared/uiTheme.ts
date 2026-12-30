import { shouldReduceMotion } from './motionPreference';

export type UiTheme = 'classic' | 'aurora' | 'dark';
export type UiThemePreference = UiTheme | 'system';
export type ModernThemePreference = 'light' | 'dark' | 'system';

export const UI_THEME_STORAGE_KEY = 'yudubid-ui-theme';
export const UI_THEME_CHANGE_EVENT = 'yudubid-ui-theme-change';
export const MODERN_THEME_STORAGE_KEY = 'yudubid-modern-theme';
const WINDOWS_SYSTEM_PREVIEW_KEY = 'yudubid-windows-system-preview';

export function normalizeUiThemePreference(value: string | null): UiThemePreference {
  return ['classic', 'aurora', 'dark', 'system'].includes(value || '') ? value as UiThemePreference : 'classic';
}

export function getStoredUiThemePreference(): UiThemePreference {
  if (typeof window === 'undefined') return 'classic';
  return normalizeUiThemePreference(window.localStorage.getItem(UI_THEME_STORAGE_KEY));
}

export function getStoredModernThemePreference(): ModernThemePreference {
  const value = typeof window !== 'undefined' && window.localStorage.getItem(MODERN_THEME_STORAGE_KEY);
  return value === 'light' || value === 'system' ? value : 'dark';
}

let restoreTransitionsFrame: number | undefined;

function applyPalette(resolved: UiTheme | 'light') {
  const root = document.documentElement;
  // 文字和背景要在同一帧换色。等新配色绘制完成后再恢复普通的悬停、聚焦过渡。
  if (root.dataset.uiAppearance === 'modern' && root.dataset.uiTheme !== resolved) {
    root.dataset.switchingTheme = 'true';
    if (restoreTransitionsFrame !== undefined) cancelAnimationFrame(restoreTransitionsFrame);
    restoreTransitionsFrame = requestAnimationFrame(() => {
      restoreTransitionsFrame = requestAnimationFrame(() => {
        delete root.dataset.switchingTheme;
        restoreTransitionsFrame = undefined;
      });
    });
  }
  root.dataset.uiTheme = resolved;
  root.style.colorScheme = resolved === 'dark' ? 'dark' : 'light';
}

function syncSystemPalette(dark: boolean, systemConfirmed = false) {
  const { dataset } = document.documentElement;
  const followsSystem = dataset.uiThemePreference === 'system';
  const windows = window.yibiao?.platform === 'win32';
  const palette = dark ? 'dark' : 'light';
  // Windows 的固定标题栏配色会覆盖 matchMedia。守矩重启后仍用上次确认的系统色预览启象。
  if (windows && !followsSystem) {
    if (!dataset.uiSystemTheme) {
      const saved = window.localStorage.getItem(WINDOWS_SYSTEM_PREVIEW_KEY);
      dataset.uiSystemTheme = saved === 'light' || saved === 'dark' ? saved : palette;
    }
    return;
  }
  dataset.uiSystemTheme = palette;
  if (windows && systemConfirmed) window.localStorage.setItem(WINDOWS_SYSTEM_PREVIEW_KEY, palette);
  if (followsSystem) applyPalette(dark ? 'dark' : dataset.uiAppearance === 'modern' ? 'light' : 'classic');
}

// 跟随系统的监听独立于菜单组件，欢迎页及界面模式切换时也能生效。
export function watchSystemTheme() {
  const media = window.matchMedia('(prefers-color-scheme: dark)');
  const sync = () => syncSystemPalette(media.matches, true);
  media.addEventListener('change', sync);
  syncSystemPalette(media.matches);
  return () => media.removeEventListener('change', sync);
}

let nativeSource: ModernThemePreference | undefined;

export function applyStoredUiTheme() {
  const modern = document.documentElement.dataset.uiAppearance === 'modern';
  const preference = modern ? getStoredModernThemePreference() : getStoredUiThemePreference();
  document.documentElement.dataset.uiThemePreference = preference;
  if (preference === 'system') syncSystemPalette(window.matchMedia('(prefers-color-scheme: dark)').matches);
  else applyPalette(preference);

  const bridge = window.yibiao;
  if (bridge?.platform !== 'win32' || !bridge.setWindowTheme) return;
  // Electron 的强制深浅色也会影响 matchMedia。跟随系统时必须先解除强制设置。
  const source = preference === 'dark' || preference === 'system' ? preference : 'light';
  if (nativeSource === source) return;
  nativeSource = source;
  void bridge.setWindowTheme(source).then(dark => {
    if (source === 'system' && nativeSource === source) syncSystemPalette(dark, true);
  }).catch(error => {
    if (nativeSource === source) nativeSource = undefined;
    console.warn('同步 Windows 标题栏主题失败', error);
  });
}

export function setStoredUiThemePreference(preference: UiThemePreference) {
  window.localStorage.setItem(UI_THEME_STORAGE_KEY, preference);
  applyStoredUiTheme();
  window.dispatchEvent(new CustomEvent<UiThemePreference>(UI_THEME_CHANGE_EVENT, { detail: preference }));
}

let themeTransition: ViewTransition | undefined;

export function toggleModernTheme() {
  // 快速连点时上一帧可能仍在截图，按最新选择切换。
  const saved = getStoredModernThemePreference();
  const current = saved === 'system' ? document.documentElement.dataset.uiTheme : saved;
  setStoredModernThemePreference(current === 'light' ? 'dark' : 'light');
}

export function setStoredModernThemePreference(preference: ModernThemePreference) {
  window.localStorage.setItem(MODERN_THEME_STORAGE_KEY, preference);
  const root = document.documentElement;
  if (themeTransition || root.dataset.uiAppearance !== 'modern' || preference === 'system' ||
      preference === root.dataset.uiTheme || shouldReduceMotion() || !document.startViewTransition) {
    themeTransition?.skipTransition();
    applyStoredUiTheme();
    return;
  }

  // 只保留旧配色的整页快照，底下的新页面在动效期间仍可点击。
  const transition = document.startViewTransition({
    types: ['modern-theme'],
    update: () => {
      root.dataset.revealingTheme = 'true';
      applyStoredUiTheme();
    },
  });
  themeTransition = transition;
  // 窗口隐藏、尺寸变化或连点会跳过截图，浏览器仍会执行更新回调。
  void transition.ready.catch(() => {});
  void transition.finished.finally(() => {
    delete root.dataset.revealingTheme;
    themeTransition = undefined;
  });
}
