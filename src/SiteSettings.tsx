import { useId, useState } from 'react';
import { ArrowUpRight, ChevronDown, CirclePlay, GitFork } from 'lucide-react';
import { version } from '../package.json';
import { ConnectionPanel, type ApiConfig } from './ApiPanels';
import { setLocale, t, useLocale } from './i18n';
import { assetUrl } from './sitePaths';
import { MAX_REVIEW_PARALLELISM } from './reviewQueue';
import { MAX_REVIEW_ROUNDS } from './reviewRounds';
import { MAX_CORRECTION_PT, MIN_CORRECTION_PT, type CorrectionFontRange } from './correctionFont';
import { NumberSlider } from './NumberSlider';
import { DeskThemePicker } from './DeskThemePicker';
import { hasTutorialVideos, TutorialPanel } from './TutorialPanel';
import { Modal } from './Workspace';
import { normalizeProofLayout, proofLayoutLabel, type ProofLayout } from './proofLayout';
import type { CreditActions } from './useSiteCredits';
import './site-settings.css';

interface SiteSettingsProps {
  config?: ApiConfig;
  credit: CreditActions;
  proofLayout: ProofLayout;
  correctionFontRange: CorrectionFontRange;
  onFontRangeChange(range: CorrectionFontRange): void;
  onProofLayoutChange(value: ProofLayout): void;
  parallelism: number;
  reviewRounds: number;
  onReviewRoundsChange(value: number): void;
  queueActive: boolean;
  onParallelismChange(value: number): void;
  onSave(config: ApiConfig): Promise<void>;
  onClose(): void;
}

export function SiteSettings({ config, credit, correctionFontRange, onFontRangeChange, proofLayout, onProofLayoutChange, parallelism, reviewRounds, onReviewRoundsChange, queueActive, onParallelismChange, onSave, onClose }: SiteSettingsProps) {
  const locale = useLocale();
  const [tutorialOpen, setTutorialOpen] = useState(false);
  const tutorialId = useId();
  return (
    <Modal name={t('设置', 'Settings')} onClose={onClose}>
      <div className="site-settings">
        <details className="settings-help" open onToggle={event => {
          if (!event.currentTarget.open) setTutorialOpen(false);
        }}>
          <summary>{t('帮助与关于', 'Help and about')}</summary>
          <p>{t('先导入作业，确认题目和批阅要求。选好批阅方式后，逐页核对并确认，最后导出。','Import pages and confirm the assignment instructions. Choose how to grade, check each page, then export.')}</p>
          <section className="settings-project" aria-label={t('关于批阅台', 'About Grading Workbench')}>
            <img className="project-mark" src={assetUrl('favicon.svg')} alt="" width="42" height="42" />
            <div className="project-imprint">
              <strong>{t('批阅台', 'Grading Workbench')}</strong>
              <span>v{version} · {t('开发者', 'Made by')} <a href="https://github.com/framist" target="_blank" rel="noopener noreferrer">framist</a></span>
            </div>
            <div className="project-actions">
              {hasTutorialVideos && <button type="button" className="project-action project-tutorial-toggle"
                aria-expanded={tutorialOpen} aria-controls={tutorialId} onClick={() => setTutorialOpen(open => !open)}>
                <CirclePlay size={15} aria-hidden="true" />
                <span>{t('新手视频', 'Video guide')}</span>
                <ChevronDown size={13} className="project-tutorial-chevron" aria-hidden="true" />
              </button>}
              <a className="project-action project-source" href="https://github.com/framist/grading-workbench" target="_blank" rel="noopener noreferrer">
                <GitFork size={15} aria-hidden="true" />
                <span>{t('GitHub 仓库', 'GitHub repository')}</span>
                <ArrowUpRight size={13} aria-hidden="true" />
              </a>
            </div>
            {hasTutorialVideos && <div className="project-tutorial" id={tutorialId} hidden={!tutorialOpen}>
              {tutorialOpen && <TutorialPanel />}
            </div>}
          </section>
        </details>
        <h3>{t('常用设置','General')}</h3>
        <div className="settings-options">
          <DeskThemePicker />
          <div>
            <label htmlFor="site-language">{t('网站语言', 'Website language')}</label>
            <select id="site-language" value={locale} onChange={event => setLocale(event.currentTarget.value === 'en' ? 'en' : 'zh')}>
              <option value="zh" lang="zh-CN">{t('简体中文', 'Chinese (简体中文)')}</option>
              <option value="en" lang="en">{t('English', 'English')}</option>
            </select>
          </div>
          <NumberSlider id="site-parallelism" label={t('同时批阅的页数', 'Pages graded at once')}
            min={1} max={MAX_REVIEW_PARALLELISM} value={parallelism} onChange={onParallelismChange}
            describedBy={queueActive ? 'settings-current-queue' : undefined} />
          <div className="settings-proof-layout">
            <label htmlFor="site-proof-layout">{t('改词排版', 'Correction layout')}</label>
            <select id="site-proof-layout" value={proofLayout}
              onChange={event => onProofLayoutChange(normalizeProofLayout(event.currentTarget.value))}>
              <option value="frontend">{proofLayoutLabel('frontend')}</option>
              <option value="ai">{proofLayoutLabel('ai')}</option>
            </select>
          </div>
          <fieldset className="settings-font-range">
            <legend>{t('改词字号（磅）', 'Correction font size (pt)')}</legend>
            <NumberSlider label={t('最小字号', 'Minimum size')} min={MIN_CORRECTION_PT} max={MAX_CORRECTION_PT} upper={correctionFontRange.max}
              value={correctionFontRange.min} onChange={min => onFontRangeChange({...correctionFontRange, min})} />
            <NumberSlider label={t('最大字号', 'Maximum size')} min={MIN_CORRECTION_PT} lower={correctionFontRange.min} max={MAX_CORRECTION_PT}
              value={correctionFontRange.max} onChange={max => onFontRangeChange({...correctionFontRange, max})} />
          </fieldset>
          <div className="settings-review-rounds">
            <NumberSlider label={t('AI 批注复核轮数', 'AI annotation review rounds')}
              min={0} max={MAX_REVIEW_ROUNDS} value={reviewRounds} onChange={onReviewRoundsChange} describedBy="review-rounds-hint" />
            <small id="review-rounds-hint">{t('每轮都会发送带批注的卷面，请 AI 核对批注位置，并单独计费。设为 0 可关闭复核。', 'Each round sends the annotated page to check placement and is billed separately. Set to 0 to skip this check.')}</small>
          </div>
        </div>
        {queueActive && <p id="settings-current-queue" className="assist-hint">
          {credit.status === 'available'
            ? t('调整同时批阅的页数会立即生效。服务速度从下一轮起生效。更改费用来源、模型、推理强度或 Api Key 会停止本轮批阅。', 'The page limit applies now. A new service speed applies to the next run. Changing the billing source, model, reasoning effort, or API key stops this round of grading.')
            : t('调整同时批阅的页数会立即生效。服务速度从下一轮起生效。更改模型、推理强度或 Api Key 会停止本轮批阅。', 'The page limit applies now. A new service speed applies to the next run. Changing the model, reasoning effort, or API key stops this round of grading.')}
        </p>}
        <h3>{t('AI 与费用', 'AI and billing')}</h3>
        <ConnectionPanel config={config} credit={credit} allowPreferencesOnly onSave={onSave} onClear={onSave} />
      </div>
    </Modal>
  );
}
