import { useState } from 'react';
import { t } from './i18n';
import original from './paper-showcase/original.webp';
import ink from './paper-showcase/ink.png';
import './paper-showcase.css';

const views = ['original', 'annotated', 'ink'] as const;

export function PaperShowcase() {
  const [view, setView] = useState<typeof views[number]>('annotated');
  const names = { original: t('原卷', 'Original'), annotated: t('带批注', 'Annotated'), ink: t('仅红笔', 'Ink only') };
  const descriptions = {
    original: t('学生把 girl 写成了 gril。', 'The student wrote “gril” instead of “girl”.'),
    annotated: t('红笔在 gril 下画线，在上方写出 girl。', 'The word “gril” is underlined with “girl” written above it.'),
    ink: t('隐藏原卷，红笔仍在原来的位置。', 'Only the red marks remain, in their original positions.'),
  };
  return (
    <figure className="paper-showcase" data-view={view}>
      <div role="group" aria-label={t('卷面展示', 'Paper view')}>
        {views.map(id => <button type="button" key={id}
          aria-pressed={view === id} onClick={() => setView(id)}>{names[id]}</button>)}
      </div>
      <div className="showcase-paper" role="img" aria-label={descriptions[view]}>
        <img className="showcase-original" src={original} width="1184" height="576" alt="" loading="lazy" />
        <img className="showcase-ink" src={ink} width="1184" height="576" alt="" loading="lazy" />
      </div>
      <figcaption>
        <span>{t('试批实卷 · 第 1 页局部', 'Sample · Page 1 detail')}</span>
        <span>{t('预设建议', 'Suggestion')} <span lang="en">gril <b>→ girl</b></span></span>
      </figcaption>
    </figure>
  );
}
