import { ArrowRight, Camera, CircleHelp, FileUp, FolderOpen, Laptop, Settings2 } from 'lucide-react';
import { EARLY, SYNTHETIC } from './catalog';
import { t } from './i18n';
import { sourceTitle } from './model.ts';
import type { BatchSummary } from './store';

interface StartProps {
  batches: BatchSummary[];
  onOpen(key: string): void;
  onPDF(): void;
  onScan(): void;
  onSettings(help: boolean): void;
}

export function Brand() {
  return <div className="desk-brand">
    <img width="35" height="35" src={import.meta.env.BASE_URL + 'favicon.svg'} alt="" />
    {t('批阅台', 'Grading Workbench')}
  </div>;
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

export function StartPage({batches, onOpen, onPDF, onScan, onSettings}: StartProps) {
  return <main className="start-page">
    <header>
      <Brand />
      <button className="subtle" onClick={() => onSettings(true)}><CircleHelp size={18}/>{t('新手帮助','Help')}</button>
      <button className="subtle" onClick={() => onSettings(false)}><Settings2 size={18}/>{t('设置','Settings')}</button>
    </header>
    <div className="start-content">
      <div className="welcome-copy">
        <h1>{t('今天要批哪份', 'What are we ')}<span>{t('作业','grading')}</span>{t('？',' today?')}</h1>
        <p>{t('导入英语作文，在原卷上批注。可以自己批，也可以请 AI 先批。', 'Mark English writing directly on the page, on your own or with AI suggestions.')}</p>
      </div>
      <div className="start-options">
        <button aria-label={t("导入作业","Import assignment")} className="start-action start-pdf" onClick={onPDF}>
          <FileUp/><span><strong>{t('导入作业','Import assignment')}</strong><small>{t('从设备选择 PDF 文件','Choose a PDF from your device')}</small></span><ArrowRight/>
        </button>
        <button aria-label={t("拍照批阅","Scan pages")} className="start-action start-camera" onClick={onScan}>
          <Camera/><span><strong>{t('拍照批阅','Scan pages')}</strong><small>{t('拍摄纸质作业或从相册选图','Take photos or choose from your album')}</small></span><ArrowRight/>
        </button>
        <button aria-label={t("先试批一份","Try an example")} className="start-example" onClick={() => onOpen(SYNTHETIC)}>
          <ExampleSheet/>
          <strong>{t('先试批一份','Try an example')} <ArrowRight size={19}/></strong>
          <small>{t('5 页样卷 · 无需登录，免费体验','5 sample pages · Free, no sign-in')}</small>
        </button>
      </div>
      <p className="local-explainer"><Laptop size={17}/>{t('作业和进度保存在此浏览器。只有你发起 AI 起草或批阅时才会发送材料。','Work stays in this browser. Materials are sent only when you request AI drafting or grading.')}</p>
      {!!batches.length && <section className="start-list">
        <h2>{t('我的作业','My assignments')}</h2>
        {batches.map(item => <button className="subtle" key={item.id} onClick={() => onOpen(item.id)}>
          <FolderOpen size={18}/>{item.title || sourceTitle(item.fileName)}<small>{item.count} {t('页','pages')}</small><ArrowRight size={16}/>
        </button>)}
      </section>}
      <button className="tiny early-link" onClick={() => onOpen(EARLY)}>{t('查看实卷案例（已匿名）','View an anonymized handwritten sample')}</button>
    </div>
  </main>;
}
