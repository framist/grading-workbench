import { useEffectEvent, useLayoutEffect, useRef } from 'react';
import { EARLY, SYNTHETIC } from './catalog';
import { t } from './i18n';
import { readSiteRoute, sitePath, type SiteRoute } from './sitePaths';
import type { Desk } from './useDesk';

export type WelcomeSection = 'welcome' | 'intro' | 'guide';

function entryRoute() {
  const route = readSiteRoute();
  return route === 'home' && new URLSearchParams(location.search).get('batch') === 'early' ? 'try' : route;
}

export function initialDesk() {
  switch (entryRoute()) {
    case 'home': return 'restore' as const;
    case 'try': return { sample: EARLY };
    case 'sample': return { sample: SYNTHETIC };
    default: return 'welcome' as const;
  }
}

function positionPage(route: SiteRoute, smooth = false) {
  const section = document.getElementById(route === 'home' ? 'welcome' : route);
  if (!section) return;
  const animate = smooth && matchMedia('(prefers-reduced-motion: no-preference)').matches;
  section.scrollIntoView({ behavior: animate ? 'smooth' : 'instant', block: 'start' });
  if (smooth || route === 'intro' || route === 'guide') {
    section.querySelector<HTMLElement>('h1, h2')?.focus({ preventScroll: true });
  }
}

// An assignment key is local to the history entry. Only public paths go into URLs.
interface Visit {
  position: number;
  route: SiteRoute;
  key: string | null;
}

interface NavigationGuards {
  grading: boolean;
  dialogOpen: boolean;
  confirming: boolean;
}

export function useSiteNavigation(desk: Desk, { grading, dialogOpen, confirming }: NavigationGuards) {
  const current = useRef<Visit | null>(null);
  const traversal = useRef<Visit | null>(null);
  const key = desk.session?.key ?? null;

  function visit(route: SiteRoute, replace = false) {
    const position = current.current?.position ?? history.state?.position ?? 0;
    const next = { position: replace ? position : position + 1, route, key };
    const url = new URL(location.href);
    url.pathname = sitePath(route);
    if (url.searchParams.get('batch') === 'early') url.searchParams.delete('batch');
    if (replace) history.replaceState(next, '', url);
    else history.pushState(next, '', url);
    current.current = next;
  }

  function navigate(section: WelcomeSection) {
    if (current.current?.route !== section) visit(section);
    positionPage(section, true);
  }

  // Only publish a new address once opening or saving the assignment succeeded.
  // Changes inside the workbench replace its entry, so flipping pages or switching
  // documents never adds a trail of assignments to the Back button.
  useLayoutEffect(() => {
    if (desk.busy) return;
    const previous = current.current;
    const target = traversal.current;
    if (target && previous) {
      traversal.current = null;
      if (target.key !== key) {
        history.go(previous.position - target.position);
        return;
      }
      current.current = target;
    } else if (!previous) {
      const route = entryRoute();
      const failedSample = !key && (route === 'try' || route === 'sample');
      visit(failedSample ? 'welcome' : route, true);
    } else if (key && key !== previous.key) {
      const route = key === EARLY ? 'try' : key === SYNTHETIC ? 'sample' : 'home';
      visit(route, !!previous.key);
    } else if (!key && previous.key) {
      // Deletion leaves nothing to resume. Replace the obsolete history entry.
      visit('welcome', !desk.resume);
    }
    if (!key && current.current) positionPage(current.current.route);
  }, [key, desk.busy, desk.resume]);

  const onTraversal = useEffectEvent((event: PopStateEvent) => {
    const previous = traversal.current ?? current.current;
    const next: Visit | null = event.state;
    if (!previous || !next || next.position === previous.position) return;
    if (desk.busy || desk.blocked || (desk.pending && next.key) || grading || confirming || dialogOpen || traversal.current) {
      history.go(previous.position - next.position);
      if (grading) desk.notify(gradingInProgress());
      return;
    }
    if (key === next.key) {
      current.current = next;
      if (!key) positionPage(next.route);
      return;
    }
    traversal.current = next;
    if (next.key) desk.select(next.key);
    else desk.goHome();
  });

  useLayoutEffect(() => {
    const restoration = history.scrollRestoration;
    history.scrollRestoration = 'manual';
    window.addEventListener('popstate', onTraversal);
    return () => {
      window.removeEventListener('popstate', onTraversal);
      history.scrollRestoration = restoration;
    };
  }, []);

  return navigate;
}

export function gradingInProgress() {
  return t('正在批阅，请等待完成或先停止批阅，再返回欢迎页。', 'Wait for grading to finish or stop grading before returning to the welcome page.');
}
