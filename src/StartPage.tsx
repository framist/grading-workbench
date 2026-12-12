import { ArrowRight, BookOpen, Bookmark, Camera, ChevronDown, ChevronRight, CircleHelp, FileUp, FolderOpen, House, Laptop, Settings2 } from 'lucide-react';
import { useLayoutEffect, useRef, type MouseEvent } from 'react';
import { ProductGuide } from './ProductGuide';
import { EARLY, SYNTHETIC, archivedSample, builtin, builtinDisplay } from './catalog';
import { t } from './i18n';
import { sourceTitle } from './model.ts';
import type { WelcomeSection } from './siteNavigation';
import { assetUrl, sitePath } from './sitePaths';
import type { BatchSummary } from './store';

interface StartProps {
  batches: BatchSummary[];
  resume: {key: string; page: number} | null;
  onOpen(key: string): void;
  onPDF(): void;
  onScan(): void;
  onSettings(): void;
  onNavigate(section: WelcomeSection): void;
}

export function Brand({onHome, disabled}: {onHome?: () => void; disabled?: boolean}) {
  const logo = <img width="35" height="35" src={assetUrl('favicon.svg')} alt="" />;
  const name = t('批阅台', 'Grading Workbench');
  if (!onHome) return <div className="desk-brand">{logo}{name}</div>;
  const label = t('返回欢迎页', 'Back to welcome page');
  return <button type="button" className="desk-brand" onClick={onHome} disabled={disabled}
    title={label} aria-label={label}>
    {logo}
    <span>{name}<small><House size={13}/>{t('欢迎页', 'Home')}</small></span>
  </button>;
}

// A small, fictional exercise in the same visual language as the marked paper.
function ExampleSheet() {
  return <svg className="example-sheet" aria-hidden="true" viewBox="0 0 290 210" fill="none">
    <g transform="rotate(8 140 105)">
      <rect x="57" y="19" width="188" height="183" fill="#bdd1cb" />
      <rect x="52" y="15" width="188" height="183" fill="#62848a" />
    </g>
    <g transform="rotate(-6 140 105)">
      <rect x="33" y="22" width="195" height="165" fill="#fff" stroke="#c3d0cb"/>
      <path d="M53 59h151M53 89h151M53 119h151M53 149h151" stroke="#dce3dd"/>
      <path d="M54 43h61" stroke="#3c7186" strokeWidth="5" strokeLinecap="round"/>
      <g fontFamily="Kalam, cursive" fontSize="16" fill="#314d4c">
        <text x="55" y="84">Last Friday, we go</text><text x="55" y="114">to the garden.</text>
      </g>
      <g stroke="#ab323b" strokeWidth="2" strokeLinecap="round">
        <path d="M168 88q11 2 23 -1M57 124q4 -5 8 0t8 0t8 0t8 0t8 0t8 0t8 0t8 0t8 0t8 0"/>
        <path d="M174 141l7 9q14 -19 33 -24" strokeWidth="3.5"/>
      </g>
      <text x="163" y="69" fontFamily="Kalam, cursive" fontSize="15" fill="#ab323b">went</text>
      <path d="M193 19h18v31l-9 -6 -9 6z" fill="#ffe29b"/>
    </g>
    <g transform="rotate(29 230 123)">
      <path d="M223 66h14v110l-7 18 -7 -18z" fill="#ffc355" stroke="#bd7822"/>
      <path d="M230 70v105" stroke="#ffe5a6" strokeWidth="4"/>
      <path d="M223 175h14l-7 19z" fill="#ffe4c6"/><path d="M227 187h6l-3 8z" fill="#314d4c"/>
      <rect x="222" y="57" width="16" height="16" rx="4" fill="#fa9485"/><path d="M222 72h16" stroke="#fff" strokeWidth="6"/>
    </g>
  </svg>;
}

function assignmentTitle(item: BatchSummary) {
  return archivedSample(item.key)?.title ?? item.title ?? sourceTitle(item.fileName);
}

function StartCard({batches, resume, onOpen, onPDF, onScan}: StartProps) {
  const sample = resume && builtin(resume.key);
  const local = resume && batches.find(item => item.key === resume.key);
  const title = sample ? builtinDisplay(sample).title : local && assignmentTitle(local);
  return (
    <div className="start-content">
      <div className="welcome-copy">
        <h1 tabIndex={-1}>{t('今天要批哪份', 'What are we ')}<span>{t('作业','grading')}</span>{t('？',' today?')}</h1>
        <p>{t('导入作业，在原卷上批注。可以自己批，也可以请 AI 先批。', 'Mark assignments directly on the page, on your own or with AI suggestions.')}</p>
      </div>
      {resume && title && <button className="start-resume subtle" onClick={() => onOpen(resume.key)}>
        <Bookmark size={18}/><strong>{t('继续批阅', 'Resume')}</strong>
        <span>{title}</span><small>{t(`第 ${resume.page} 页`, `Page ${resume.page}`)}</small><ArrowRight size={17}/>
      </button>}
      <div className="start-options">
        <button aria-label={t("导入作业","Import assignment")} className="start-action start-pdf" onClick={onPDF}>
          <FileUp/><span><strong>{t('导入作业','Import assignment')}</strong><small>{t('从设备选择 PDF 文件','Choose a PDF from your device')}</small></span><ArrowRight/>
        </button>
        <button aria-label={t("拍照批阅","Scan pages")} className="start-action start-camera" onClick={onScan}>
          <Camera/><span><strong>{t('拍照批阅','Scan pages')}</strong><small>{t('拍摄纸质作业或从相册选图','Take photos or choose from your album')}</small></span><ArrowRight/>
        </button>
        <div className="start-samples">
          <button className="start-real" onClick={() => onOpen(EARLY)}>
            <ExampleSheet/>
            <strong>{t('免费试批', 'Try grading for free')} <ArrowRight size={19}/></strong>
            <small>{t('2 页手写作文 · 无需登录', '2 handwritten essays · No sign-in')}</small>
          </button>
          <button className="start-example" onClick={() => onOpen(SYNTHETIC)}>
            <BookOpen size={17}/><span>{t('试批样卷', 'Sample assignment')}
              <small>{t('高中五科 · 每科 1 页 · 免费', 'High school · 5 subjects · Free')}</small></span><ArrowRight size={15}/>
          </button>
        </div>
      </div>
      <p className="local-explainer"><Laptop size={17}/>{t('作业和进度保存在此浏览器。只有你发起 AI 起草或批阅时才会发送材料。','Work stays in this browser. Materials are sent only when you request AI drafting or grading.')}</p>
      {!!batches.length && <details className="start-list">
        <summary><FolderOpen size={18}/>{t('我的作业','My assignments')} ({batches.length})<ChevronRight size={16}/></summary>
        {batches.map(item => <button className="subtle" key={item.key} onClick={() => onOpen(item.key)}>
          <span>{assignmentTitle(item)}</span>
          <small>{item.count} {t('页',item.count === 1 ? 'page' : 'pages')}</small><ArrowRight size={16}/>
        </button>)}
      </details>}
    </div>
  );
}

export function StartPage(props: StartProps) {
  const hero = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = hero.current!;
    // Account for wrapped text, saved assignments and browser zoom. Moving the
    // link above the card does not change the overall height of the hero.
    function fitHint() {
      if (!element.querySelector('.start-list[open]'))
        element.toggleAttribute('data-compact', element.offsetHeight > window.innerHeight);
    }
    fitHint();
    const observer = new ResizeObserver(fitHint);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  function link(to: WelcomeSection | 'try') {
    return {
      href: sitePath(to),
      onClick(event: MouseEvent<HTMLAnchorElement>) {
        if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        if (to === 'try') props.onOpen(EARLY);
        else props.onNavigate(to);
      },
    };
  }

  return <main className="start-page">
    <div className="start-hero" id="welcome" ref={hero}>
      <header>
        <Brand />
        <a className="subtle" {...link('guide')}><CircleHelp size={18}/>{t('新手帮助','Help')}</a>
        <button className="subtle" onClick={props.onSettings}><Settings2 size={18}/>{t('设置','Settings')}</button>
      </header>
      <StartCard {...props}/>
      <a className="start-more" {...link('intro')}>
        {t('向下了解批阅台', 'Explore the workbench')}<ChevronDown size={17} aria-hidden="true"/>
      </a>
    </div>
    <ProductGuide link={link}/>
  </main>;
}
