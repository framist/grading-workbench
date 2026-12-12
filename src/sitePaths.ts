// Each public entry is one directory below the same Vite app.
export const siteEntries = ['welcome', 'intro', 'guide', 'try', 'sample'] as const;
export type SiteRoute = 'home' | typeof siteEntries[number];

// The module lives in src/ during development and assets/ in a build.
// Unlike the document URL, its location is stable across history navigation.
const root = new URL(/* @vite-ignore */ '../', import.meta.url);

export function sitePath(route: SiteRoute): string {
  return root.pathname + (route === 'home' ? '' : route + '/');
}

export function readSiteRoute(): SiteRoute {
  const path = location.pathname.replace(/\/(?:index\.html)?$/, '');
  return siteEntries.find(route => root.pathname + route === path) ?? 'home';
}

export function assetUrl(path: string): string {
  return new URL(path, root).href;
}
