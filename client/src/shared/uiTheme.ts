export type UiTheme = 'classic' | 'aurora' | 'dark';
export type UiThemePreference = UiTheme | 'system';

export const UI_THEME_STORAGE_KEY = 'yudubid-ui-theme';
export const UI_THEME_CHANGE_EVENT = 'yudubid-ui-theme-change';

export function normalizeUiThemePreference(value: string | null): UiThemePreference {
  return ['classic', 'aurora', 'dark', 'system'].includes(value || '') ? value as UiThemePreference : 'classic';
}

export function resolveUiTheme(preference: UiThemePreference): UiTheme {
  if (preference !== 'system') return preference;
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'classic';
}

function applyPalette(resolved: UiTheme) {
  document.documentElement.dataset.uiTheme = resolved;
  document.documentElement.style.colorScheme = resolved === 'dark' ? 'dark' : 'light';
}

let nativeSource: 'dark' | 'light' | 'system' | undefined;

export function applyUiThemePreference(preference: UiThemePreference) {
  const modern = document.documentElement.dataset.uiAppearance === 'modern';
  document.documentElement.dataset.uiThemePreference = preference;
  applyPalette(modern ? 'dark' : resolveUiTheme(preference));

  const bridge = window.yibiao;
  if (bridge?.platform !== 'win32' || !bridge.setWindowTheme) return;
  // Electron 的强制深浅色也会影响 matchMedia。跟随系统时必须先解除强制设置。
  const source = modern || preference === 'dark' ? 'dark' : preference === 'system' ? 'system' : 'light';
  if (nativeSource === source) return;
  nativeSource = source;
  void bridge.setWindowTheme(source).then(dark => {
    if (source === 'system' && nativeSource === source) applyPalette(dark ? 'dark' : 'classic');
  }).catch(error => {
    if (nativeSource === source) nativeSource = undefined;
    console.warn('同步 Windows 标题栏主题失败', error);
  });
}

export function getStoredUiThemePreference(): UiThemePreference {
  if (typeof window === 'undefined') return 'classic';
  return normalizeUiThemePreference(window.localStorage.getItem(UI_THEME_STORAGE_KEY));
}

export function setStoredUiThemePreference(preference: UiThemePreference) {
  window.localStorage.setItem(UI_THEME_STORAGE_KEY, preference);
  applyUiThemePreference(preference);
  window.dispatchEvent(new CustomEvent<UiThemePreference>(UI_THEME_CHANGE_EVENT, { detail: preference }));
}
