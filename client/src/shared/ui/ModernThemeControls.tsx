import { setStoredModernThemePreference, toggleModernTheme, type ModernThemePreference } from '../uiTheme';
import useResolvedUiPalette, { useModernThemePreference } from './useResolvedUiPalette';
import './modernThemeControls.css';

const labels = { light: '日间', dark: '夜间', system: '跟随系统' } as const;

function ThemeIcon({ mode }: { mode: ModernThemePreference }) {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {mode === 'light' && <><circle cx="12" cy="12" r="4" /><path d="M12 2v2m0 16v2M2 12h2m16 0h2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4m0-14.2-1.4 1.4M6.3 17.7l-1.4 1.4" /></>}
      {mode === 'dark' && <path d="M20.8 14A9 9 0 0 1 10 3.2 9 9 0 1 0 20.8 14Z" />}
      {mode === 'system' && <><rect x="3" y="4" width="18" height="13" rx="2" /><path d="M12 17v3m-4 0h8" /></>}
    </svg>
  );
}

export function ModernThemeToggle() {
  const next = useResolvedUiPalette() === 'modern-light' ? 'dark' : 'light';
  const label = '切换到' + labels[next] + '模式';
  return (
    <button type="button" className="modern-theme-toggle" aria-label={label} title={label}
      onClick={toggleModernTheme}>
      <ThemeIcon mode={next} />
    </button>
  );
}

export function ModernThemeOptions() {
  const selected = useModernThemePreference();
  return (
    <div className="appearance-theme-setting modern-theme-setting">
      <div>
        <strong>启象颜色主题</strong>
        <span>仅影响启象界面，也可在右上角切换日间和夜间模式。</span>
      </div>
      <div className="modern-theme-options" role="radiogroup" aria-label="启象颜色主题">
        {(['light', 'dark', 'system'] as const).map(mode => (
          <label key={mode}>
            <input type="radio" name="modern-theme" value={mode} checked={selected === mode}
              onChange={() => setStoredModernThemePreference(mode)} />
            <span><ThemeIcon mode={mode} />{labels[mode]}</span>
          </label>
        ))}
      </div>
    </div>
  );
}
