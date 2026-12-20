// V9 多主題：深色模式 / 淺色模式各四種，CSS 變數驅動（styles.css 的 [data-theme] 區塊）。
// 選擇存 localStorage，重新整理保留；預設深色「墨藍月夜」。
export type ThemeMode = 'dark' | 'light';

export interface ThemeDef {
  id: string;
  name: string;
  mode: ThemeMode;
  /** 色票卡三色塊：底色 / 面板色 / 主色（與 styles.css 對應主題同步） */
  swatches: [string, string, string];
}

export const THEMES: ThemeDef[] = [
  { id: 'ink-moon', name: '墨藍月夜', mode: 'dark', swatches: ['#08131f', '#182f47', '#63aee8'] },
  { id: 'black-red', name: '黑紅夜幕', mode: 'dark', swatches: ['#0b0a09', '#1e1a17', '#d43a2a'] },
  { id: 'violet-fog', name: '深紫夜霧', mode: 'dark', swatches: ['#150d24', '#2a1e40', '#f0a35e'] },
  { id: 'forest-hunt', name: '森夜獵場', mode: 'dark', swatches: ['#0c1710', '#1a2f21', '#d9b84a'] },
  { id: 'silver-moon', name: '冷月銀藍', mode: 'light', swatches: ['#e8f1f8', '#ffffff', '#2f7fc4'] },
  { id: 'stamp', name: '黑白紅印章', mode: 'light', swatches: ['#f2ecdf', '#fffdf8', '#d43a2a'] },
  { id: 'lavender', name: '紫霧粉霞', mode: 'light', swatches: ['#f0e8f7', '#ffffff', '#7b4fa6'] },
  { id: 'milk-tea', name: '奶茶紙面', mode: 'light', swatches: ['#f5ecdc', '#fffaf0', '#a86428'] },
];

export const DEFAULT_THEME = 'ink-moon';
export const THEME_STORAGE_KEY = 'wolfgame-theme';

export function themeById(id: string | null | undefined): ThemeDef {
  return THEMES.find((t) => t.id === id) ?? THEMES.find((t) => t.id === DEFAULT_THEME)!;
}

export function storedThemeId(): string {
  try {
    return themeById(window.localStorage.getItem(THEME_STORAGE_KEY)).id;
  } catch {
    return DEFAULT_THEME;
  }
}

/** 套用到 <html data-theme> 並記住選擇；不碰遊戲狀態。 */
export function applyTheme(id: string): ThemeDef {
  const theme = themeById(id);
  document.documentElement.dataset.theme = theme.id;
  document.documentElement.style.colorScheme = theme.mode;
  // 同步 meta color-scheme：只寫 dark 會讓手機瀏覽器對淺色主題套 auto-dark 強制變暗。
  const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
  if (meta) meta.content = theme.mode;
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, theme.id);
  } catch {
    /* localStorage 不可用時僅保留本次選擇 */
  }
  return theme;
}
