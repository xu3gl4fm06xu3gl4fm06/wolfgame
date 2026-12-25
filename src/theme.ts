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
  { id: 'silver-moon', name: '冷月銀藍', mode: 'light', swatches: ['#e8f1f8', '#ffffff', '#2b76b8'] },
  { id: 'stamp', name: '黑白紅印章', mode: 'light', swatches: ['#f2ecdf', '#fffdf8', '#d43a2a'] },
  { id: 'lavender', name: '紫霧粉霞', mode: 'light', swatches: ['#f0e8f7', '#ffffff', '#7b4fa6'] },
  { id: 'milk-tea', name: '奶茶紙面', mode: 'light', swatches: ['#f5ecdc', '#fffaf0', '#a86428'] },
];

export const DEFAULT_THEME = 'ink-moon';

/**
 * V42 季節限定主題開關：'christmas' 時全站強制聖誕主題、主題選擇 UI 隱藏，
 * 使用者原本存的主題不刪（localStorage 不覆寫）；季節結束把這裡改回 null，
 * 舊 8 主題、舊 BGM、舊 logo 立即恢復，一鍵切回。
 */
export const SEASONAL_THEME: 'christmas' | null = 'christmas';

export const CHRISTMAS_THEME: ThemeDef = {
  id: 'christmas', name: '聖誕限定', mode: 'dark', swatches: ['#0a2418', '#17402a', '#d43a2a'],
};

export function isChristmasSeason(): boolean {
  return SEASONAL_THEME === 'christmas';
}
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
  // 季節限定：不管選哪個主題都強制聖誕色票，且不覆寫使用者原本的選擇。
  if (isChristmasSeason()) {
    document.documentElement.dataset.theme = CHRISTMAS_THEME.id;
    document.documentElement.style.colorScheme = CHRISTMAS_THEME.mode;
    const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
    if (meta) meta.content = CHRISTMAS_THEME.mode;
    return CHRISTMAS_THEME;
  }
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
