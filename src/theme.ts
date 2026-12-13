// V9 多主題：深色模式 / 淺色模式各四種，CSS 變數驅動（styles.css 的 [data-theme] 區塊）。
// 選擇存 localStorage，重新整理保留；預設深色「墨藍月夜」。
export type ThemeMode = 'dark' | 'light';

export interface ThemeDef {
  id: string;
  name: string;
  mode: ThemeMode;
  /** 色票卡五色塊：底色 / 面板色 / 主色 / 輔色 / 強調色（與 styles.css 對應主題同步） */
  swatches: [string, string, string, string, string];
}

export const THEMES: ThemeDef[] = [
  { id: 'ink-moon', name: '墨藍月夜', mode: 'dark', swatches: ['#08131f', '#182f47', '#63aee8', '#9b7ff2', '#ff7a59'] },
  { id: 'black-red', name: '黑紅暴牙', mode: 'dark', swatches: ['#0b0a09', '#1e1a17', '#d43a2a', '#2ec4b6', '#f2c14e'] },
  { id: 'violet-fog', name: '深紫夜霧', mode: 'dark', swatches: ['#150d24', '#2a1e40', '#f0a35e', '#38c6d9', '#ff7a9e'] },
  { id: 'forest-hunt', name: '森夜獵場', mode: 'dark', swatches: ['#0c1710', '#1a2f21', '#d9b84a', '#ff7a59', '#38c6d9'] },
  { id: 'silver-moon', name: '冷月銀藍', mode: 'light', swatches: ['#dbe7f2', '#eef4fa', '#63aee8', '#7b5fc7', '#e85d3d'] },
  { id: 'stamp', name: '黑白紅印章', mode: 'light', swatches: ['#e8e2d4', '#f7f3ea', '#d43a2a', '#1d7a8c', '#e07b39'] },
  { id: 'lavender', name: '紫霧粉霞', mode: 'light', swatches: ['#e6d9ef', '#f6eff9', '#f0a35e', '#1499b8', '#e85d7a'] },
  { id: 'milk-tea', name: '奶茶紙面', mode: 'light', swatches: ['#e9dcc8', '#fbf4e6', '#a86428', '#5f8266', '#c23b5e'] },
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
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, theme.id);
  } catch {
    /* localStorage 不可用時僅保留本次選擇 */
  }
  return theme;
}
