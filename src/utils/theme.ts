/**
 * 首页主题偏好：白天 / 黑夜 / 自动（跟随系统）。
 * 三个模式共用一个按钮循环切换，偏好保存在浏览器本地；自动模式实时监听 prefers-color-scheme。
 */
export type ThemePreference = 'auto' | 'light' | 'dark';
export type EffectiveTheme = 'light' | 'dark';

export const THEME_STORAGE_KEY = 'iconshub_theme_preference_v1';
/** 单按钮点击循环：默认自动 → 白天 → 黑夜 → 自动。 */
export const THEME_CYCLE: readonly ThemePreference[] = Object.freeze(['auto', 'light', 'dark']);
export const THEME_LABEL: Record<ThemePreference, string> = Object.freeze({ auto: '自动', light: '白天', dark: '黑夜' });

export function isThemePreference(value: unknown): value is ThemePreference {
  return value === 'auto' || value === 'light' || value === 'dark';
}

export function nextThemePreference(current: ThemePreference): ThemePreference {
  const index = THEME_CYCLE.indexOf(current);
  return THEME_CYCLE[(index + 1) % THEME_CYCLE.length];
}

export function resolveEffectiveTheme(preference: ThemePreference, prefersDark: boolean): EffectiveTheme {
  if (preference === 'dark') return 'dark';
  if (preference === 'light') return 'light';
  return prefersDark ? 'dark' : 'light';
}

export function readStoredThemePreference(storage?: Pick<Storage, 'getItem'> | null): ThemePreference {
  try {
    const target = storage === undefined ? window.localStorage : storage;
    const saved = target ? target.getItem(THEME_STORAGE_KEY) : null;
    return isThemePreference(saved) ? saved : 'auto';
  } catch {
    return 'auto';
  }
}

export function writeStoredThemePreference(preference: ThemePreference, storage?: Pick<Storage, 'setItem'> | null): void {
  try {
    const target = storage === undefined ? window.localStorage : storage;
    if (target) target.setItem(THEME_STORAGE_KEY, preference);
  } catch {
    /* 隐私模式或存储禁用时仅保留当前会话内的主题选择 */
  }
}
