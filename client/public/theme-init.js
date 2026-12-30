// 在首屏样式与 React 加载前设置窗口底色。主题偏好和系统变更由 shared/uiTheme.ts 接管。
(() => {
  const root = document.documentElement;
  try {
    const modern = localStorage.getItem('yudubid-ui-appearance') !== 'classic';
    const preference = localStorage.getItem(modern ? 'yudubid-modern-theme' : 'yudubid-ui-theme');
    const dark = preference === 'system' ? matchMedia('(prefers-color-scheme: dark)').matches
      : modern ? preference !== 'light' : preference === 'dark';
    root.dataset.uiAppearance = modern ? 'modern' : 'classic';
    root.dataset.uiTheme = dark ? 'dark' : modern ? 'light' : preference === 'aurora' ? 'aurora' : 'classic';
    root.style.colorScheme = dark ? 'dark' : 'light';
  } catch {
    root.dataset.uiTheme = 'dark';
  }
})();
