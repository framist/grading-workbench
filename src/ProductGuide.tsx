import { type AnchorHTMLAttributes } from 'react';
import { ArrowRight, ArrowUp, ChevronDown, Files, Monitor, PenLine, Printer, ScanLine, Smartphone } from 'lucide-react';
import { t } from './i18n';
import { PaperShowcase } from './PaperShowcase';
import type { WelcomeSection } from './siteNavigation';
import { hasTutorialVideos, TutorialVideo } from './TutorialPanel';
import './product-guide.css';

type GuideLink = (to: WelcomeSection | 'try') => AnchorHTMLAttributes<HTMLAnchorElement>;

function Benefits() {
  const features = [
    {
      Icon: ScanLine,
      title: t('拍下作业，直接动笔', 'Start with the paper'),
      text: t('导入 PDF，或用手机连拍。裁好纸边、校正光照，就能在原卷上动笔。',
        'Import a PDF or photograph a stack of papers. Adjust the edges and lighting, then mark the original scan.'),
    },
    {
      Icon: PenLine,
      title: t('AI 先批，你来定稿', 'Choose what goes on the page'),
      text: t('点一条建议就能找到原句。你可以采用、修改或退回，也可以全程自己批。',
        'Select an AI suggestion to find the sentence. Accept, edit or decline it, or grade entirely by hand.'),
    },
    {
      Icon: Files,
      title: t('同一道题，批完全班', 'One rubric for the class'),
      text: t('题目和评分标准只需填一次。可批量处理，再逐页核对。只写批注时，关掉评分即可。',
        'Set the task and rubric once, grade in batches and check each page. Turn off scoring for comments only.'),
    },
    {
      Icon: Printer,
      title: t('发回电子版，也能印回原纸', 'Return a PDF or the original'),
      text: t('把带批注的 PDF 发给学生，或仅导出透明红笔层，套印回学生交来的那张纸。',
        'Share an annotated PDF or export just the red ink to print on the original sheet.'),
    },
  ];
  return <ul className="intro-benefits">
    {features.map(({ Icon, title, text }) => <li key={title}>
      <Icon size={21} strokeWidth={1.65} aria-hidden="true"/>
      <div><h3>{title}</h3><p>{text}</p></div>
    </li>)}
  </ul>;
}

function Steps() {
  const steps = [
    [t('准备作业', 'Choose a paper'),
      t('导入 PDF，拍照或从相册选图。想先试一遍，可以用下方的两页手写作文。',
        'Import a PDF, take photos or choose images from your album. To practise, try the two handwritten essays below.')],
    [t('确认批阅要求', 'Check the instructions'),
      t('核对题目、批阅重点和评分标准，点「确认批阅要求」。',
        'Check the prompt, priorities and rubric. Select "Confirm grading instructions".')],
    [t('对照原卷批改', 'Review the writing'),
      t('试批时点「载入样例建议」。批自己的作业时，选「我自己批」或「请 AI 先批」。对照原句核对建议，再点「采用所选建议」。',
        'For a sample, select "Load sample suggestions". For your own work, choose "Grade by hand" or "Grade with AI". Review the changes, then select "Apply selected suggestions".')],
    [t('逐页确认并导出', 'Confirm and export'),
      t('检查红笔的位置和内容，确认每一页后，下载带批注的 PDF 或选择「仅导出红笔」。',
        'Check the wording and position of each mark. Confirm every page, then download the annotated PDF or export only the red ink.')],
  ];
  return <ol className="guide-steps">
    {steps.map(([title, text], index) => <li key={title}>
      <span aria-hidden="true">{index + 1}</span><h3>{title}</h3><p>{text}</p>
    </li>)}
  </ol>;
}

function GuideVideos() {
  return <section className="guide-videos" aria-labelledby="videos-heading">
    <h2 id="videos-heading">{t('手机和电脑都能批阅', 'Grade on your phone or computer')}</h2>
    <div className="guide-players">
      <figure>
        <figcaption><Monitor size={20}/>{t('电脑导入 PDF', 'Import a PDF on a computer')}</figcaption>
        <TutorialVideo device="desktop"/>
      </figure>
      <figure>
        <figcaption><Smartphone size={20}/>{t('手机拍照批阅', 'Scan by phone')}</figcaption>
        <TutorialVideo device="mobile"/>
      </figure>
    </div>
  </section>;
}

export function ProductGuide({ link }: { link: GuideLink }) {
  return <>
    <section id="intro" className="start-intro" aria-labelledby="intro-heading">
      <h2 id="intro-heading" tabIndex={-1}>
        {t('在原卷上批改，', 'Mark the scan. ')}
        <span>{t('把', 'Print ')}<em>{t('红笔', 'your notes')}</em>{t('印回纸上', ' on paper.')}</span>
      </h2>
      <div className="intro-spread">
        <PaperShowcase/>
        <Benefits/>
      </div>
      <a className="guide-next" {...link('guide')}>
        {t('看看如何上手', 'Get started')}<ChevronDown size={17}/>
      </a>
    </section>

    <div id="guide" className="start-guide">
      <section className="guide-sheet" aria-labelledby="guide-heading">
        <h2 id="guide-heading" tabIndex={-1}>{t('第一次使用批阅台', 'Your first assignment')}</h2>
        <Steps/>
        <div className="guide-practice">
          <a className="primary guide-try" {...link('try')}>
            {t('免费试批手写作文', 'Try the handwritten essays')}<ArrowRight size={18}/>
          </a>
          <p>{t('无需登录。载入预设建议不发图、不计费。', 'No sign-in or payment needed. No pages are sent to AI.')}</p>
        </div>
      </section>
      {hasTutorialVideos && <GuideVideos/>}
      <a className="start-top" {...link('welcome')}><ArrowUp size={16}/>{t('回到顶部', 'Back to top')}</a>
    </div>
  </>;
}
