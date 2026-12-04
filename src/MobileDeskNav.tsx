import { useEffect, useRef } from 'react';
import { Files, ListOrdered, NotebookPen, ScrollText } from 'lucide-react';

const views = [
  { id: 'library', label: '批次', name: '批次目录', icon: Files, heading: '.directory h1, .directory h2' },
  { id: 'queue', label: '页序', name: '页序', icon: ListOrdered, heading: '.rail-head h2' },
  { id: 'paper', label: '卷面', name: '扫描页', icon: ScrollText, heading: '.desk-paper h2' },
  { id: 'review', label: '助手与复核', name: '复核表单', icon: NotebookPen, heading: '.desk-review h2' },
] as const;

export type DeskScreen = (typeof views)[number]['id'];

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
    const view = views.find(v => v.id === screen);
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
      dock?.toggleAttribute('data-keyboard', editing && window.innerHeight - (viewport?.height ?? window.innerHeight) > 140);
    }
    viewport.addEventListener('resize', syncKeyboard);
    document.addEventListener('focusin', syncKeyboard);
    document.addEventListener('focusout', syncKeyboard);
    return () => {
      viewport.removeEventListener('resize', syncKeyboard);
      document.removeEventListener('focusin', syncKeyboard);
      document.removeEventListener('focusout', syncKeyboard);
    };
  }, []);

  return (
    <nav className="mobile-desk-nav" aria-label="工作区视图" ref={nav}>
      {views.map(({ id, label, name, icon: Icon }) => {
        const active = screen === id;
        return (
          <button key={id} type="button" aria-label={name} aria-pressed={active}
            aria-controls={id === 'queue' ? 'desk-library' : 'desk-' + id}
            disabled={id !== 'library' && !total}
            title={id === 'queue' && total > 0 ? '页序 · 当前第 ' + page + ' 页，共 ' + total + ' 页' : name}
            onClick={() => onScreen(id)}>
            <Icon size={18} strokeWidth={active ? 2.1 : 1.7} aria-hidden="true" />
            <span>{label}</span>
          </button>
        );
      })}
    </nav>
  );
}
