import { t } from './i18n';
import { useEffect, useRef } from 'react';
import { Files, ListOrdered, NotebookPen, ScrollText } from 'lucide-react';

const deskViews = () => [
  { id: 'library', label: t('作业', 'Work'), name: t('我的作业', 'My assignments'), icon: Files, heading: '.directory h1, .directory h2' },
  { id: 'queue', label: t('页码', 'Pages'), name: t('页码', 'Pages'), icon: ListOrdered, heading: '.rail-head h2' },
  { id: 'paper', label: t('卷面', 'Paper'), name: t('卷面', 'Paper'), icon: ScrollText, heading: '.desk-paper h2' },
  { id: 'review', label: t('批阅', 'Review'), name: t('批阅', 'Review'), icon: NotebookPen, heading: '.desk-review h2' },
] as const;

export type DeskScreen = ReturnType<typeof deskViews>[number]['id'];

interface Props {
  screen: string;
  onScreen(screen: DeskScreen): void;
  page: number;
  total: number;
}

export function MobileDeskNav({ screen, onScreen, page, total }: Props) {
  const previous = useRef(screen);
  const nav = useRef<HTMLElement>(null);

  useEffect(() => {
    if (screen === previous.current) return;
    previous.current = screen;
    if (!window.matchMedia('(max-width: 780px)').matches || document.querySelector('dialog[open]')) return;
    const view = deskViews().find(v => v.id === screen);
    if (!view) return;
    const root = document.querySelector('main[data-screen]');
    if (screen === 'queue') {
      const selected = root?.querySelector<HTMLButtonElement>('.page-card[aria-current="page"]');
      if (selected) {
        selected.focus({ preventScroll: true });
        selected.scrollIntoView({ block: 'nearest' });
        return;
      }
    }
    const heading = root?.querySelector<HTMLElement>(view.heading);
    if (heading) {
      heading.tabIndex = -1;
      heading.focus({ preventScroll: true });
      heading.closest('.desk-library, .desk-review')?.scrollTo({ top: 0 });
    }
  }, [screen]);

  useEffect(() => {
    const viewport = window.visualViewport;
    const dock = nav.current;
    if (!viewport || !dock) return;
    // Some mobile keyboards overlay the layout viewport. Leave the field and its controls visible.
    function syncKeyboard() {
      const focused = document.activeElement;
      const editing = focused instanceof HTMLElement && (focused.isContentEditable ||
        focused.matches('textarea, input:not([type="checkbox"]):not([type="radio"]):not([type="button"]):not([type="submit"])'));
      const covered = Math.max(0, window.innerHeight - (viewport?.height ?? window.innerHeight));
      const keyboard = editing && covered > 140 && window.matchMedia('(max-width: 780px)').matches;
      dock?.toggleAttribute('data-keyboard', keyboard);
      const root = document.documentElement.style;
      if (keyboard) {
        root.setProperty('--keyboard-height', covered + 'px');
        requestAnimationFrame(() => {
          if (focused === document.activeElement) focused.scrollIntoView({block: 'center', inline: 'nearest'});
        });
      } else root.removeProperty('--keyboard-height');
    }
    viewport.addEventListener('resize', syncKeyboard);
    document.addEventListener('focusin', syncKeyboard);
    document.addEventListener('focusout', syncKeyboard);
    return () => {
      document.documentElement.style.removeProperty('--keyboard-height');
      viewport.removeEventListener('resize', syncKeyboard);
      document.removeEventListener('focusin', syncKeyboard);
      document.removeEventListener('focusout', syncKeyboard);
    };
  }, []);

  return (
    <nav className="mobile-desk-nav" aria-label={t('工作区视图', 'Workspace views')} ref={nav}>
      {deskViews().map(({ id, label, name, icon: Icon }) => {
        const active = screen === id;
        return (
          <button key={id} type="button" aria-label={name} aria-pressed={active}
            aria-controls={id === 'queue' ? 'desk-library' : 'desk-' + id}
            disabled={id !== 'library' && !total}
            title={id === 'queue' && total > 0 ? t(`页序 · 当前第 ${page} 页，共 ${total} 页`, `Page list · page ${page} of ${total}`) : name}
            onClick={() => onScreen(id)}>
            <Icon size={18} strokeWidth={active ? 2.1 : 1.7} aria-hidden="true" />
            <span>{label}</span>
          </button>
        );
      })}
    </nav>
  );
}
