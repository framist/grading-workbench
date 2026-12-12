export const deskThemes = [
  { id: 'pine', zh: '松烟青', en: 'Pine' },
  { id: 'moon', zh: '月白蓝', en: 'Moon' },
  { id: 'wheat', zh: '麦穗金', en: 'Wheat' },
  { id: 'blossom', zh: '海棠粉', en: 'Rose' },
  { id: 'wisteria', zh: '藤萝紫', en: 'Lilac' },
] as const;

type DeskTheme = (typeof deskThemes)[number]['id'];
const storageKey = 'grading-workbench.desk-theme';
const defaultTheme = deskThemes[0].id;

function themeId(value: string | null | undefined): DeskTheme {
  return deskThemes.find(theme => theme.id === value)?.id ?? defaultTheme;
}

export function currentDeskTheme() {
  return themeId(document.documentElement.dataset.deskTheme);
}

function applyTheme(theme: DeskTheme) {
  const root = document.documentElement;
  root.dataset.deskTheme = theme;
  const color = getComputedStyle(root).getPropertyValue('--desk').trim();
  if (color) document.querySelector('meta[name="theme-color"]')?.setAttribute('content', color);
}

export function initializeDeskTheme() {
  let saved: string | null = null;
  try { saved = localStorage.getItem(storageKey); } catch { /* Storage may be disabled. */ }
  applyTheme(themeId(saved));
}

export function setDeskTheme(theme: DeskTheme) {
  applyTheme(theme);
  try { localStorage.setItem(storageKey, theme); } catch { /* Keep the choice in this tab. */ }
}
