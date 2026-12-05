import { ArrowUpRight, GitFork } from 'lucide-react';
import { version } from '../package.json';
import { ConnectionPanel, type ApiConfig } from './ApiPanels';
import { setLocale, t, useLocale } from './i18n';
import { MAX_REVIEW_PARALLELISM } from './reviewQueue';
import { MAX_REVIEW_ROUNDS } from './reviewRounds';
import { MAX_CORRECTION_PT, MIN_CORRECTION_PT, type CorrectionFontRange } from './correctionFont';
import { NumberSlider } from './NumberSlider';
import { Modal } from './Workspace';
import { normalizeProofLayout, proofLayoutLabel, type ProofLayout } from './proofLayout';
import './site-settings.css';

interface SiteSettingsProps {
  config?: ApiConfig;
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

export function SiteSettings({ config, correctionFontRange, onFontRangeChange, proofLayout, onProofLayoutChange, parallelism, reviewRounds, onReviewRoundsChange, queueActive, onParallelismChange, onSave, onClose }: SiteSettingsProps) {
  const locale = useLocale();
  return (
    <Modal name={t('网站设置', 'Site settings')} onClose={onClose}>
      <div className="site-settings">
        <section className="settings-project" aria-label={t('关于批阅台', 'About Grading Workbench')}>
          <img className="project-mark" src={import.meta.env.BASE_URL + 'favicon.svg'} alt="" width="42" height="42" />
          <div className="project-imprint">
            <strong>{t('批阅台', 'Grading Workbench')}</strong>
            <span>v{version} · {t('开发者', 'Made by')} <a href="https://github.com/framist" target="_blank" rel="noopener noreferrer">framist</a></span>
          </div>
          <a className="project-source" href="https://github.com/framist/grading-workbench" target="_blank" rel="noopener noreferrer">
            <GitFork size={15} aria-hidden="true" /> <span><span className="marker-text">{t('GitHub 仓库', 'GitHub repository')}</span></span> <ArrowUpRight size={13} aria-hidden="true" />
          </a>
        </section>
        <div className="settings-options">
          <div>
            <label htmlFor="site-language">{t('网站语言', 'Website language')}</label>
            <select id="site-language" value={locale} onChange={event => setLocale(event.currentTarget.value === 'en' ? 'en' : 'zh')}>
              <option value="zh" lang="zh-CN">{t('简体中文', 'Chinese (简体中文)')}</option>
              <option value="en" lang="en">{t('English', 'English')}</option>
            </select>
          </div>
          <NumberSlider id="site-parallelism" label={t('默认并行页数', 'Default parallel pages')}
            min={1} max={MAX_REVIEW_PARALLELISM} value={parallelism} onChange={onParallelismChange}
            describedBy={queueActive ? 'settings-current-queue' : undefined} />
          <div className="settings-proof-layout">
            <label htmlFor="site-proof-layout">{t('改词排版', 'Correction layout')}</label>
            <select id="site-proof-layout" value={proofLayout} aria-describedby="proof-layout-hint"
              onChange={event => onProofLayoutChange(normalizeProofLayout(event.currentTarget.value))}>
              <option value="frontend">{proofLayoutLabel('frontend')}</option>
              <option value="ai">{proofLayoutLabel('ai')}</option>
            </select>
            <small id="proof-layout-hint">{proofLayout === 'ai'
              ? t('下次批阅按 AI 给的位置和字号落笔，即使与原字重叠。', 'Future reviews use the exact position and size supplied by AI, including overlaps with the original writing.')
              : t('工作台优先在原词附近落笔，可轻微覆盖笔迹；密到看不清时再用页边。', 'The workbench writes near the word, allowing a little overlap. Crowded lines can use the margin.')}</small>
          </div>
          <fieldset className="settings-font-range">
            <legend>{t('改词字号（磅）', 'Correction font size (pt)')}</legend>
            <NumberSlider label={t('最小字号', 'Minimum size')} min={MIN_CORRECTION_PT} max={correctionFontRange.max}
              value={correctionFontRange.min} onChange={min => onFontRangeChange({...correctionFontRange, min})} />
            <NumberSlider label={t('最大字号', 'Maximum size')} min={correctionFontRange.min} max={MAX_CORRECTION_PT}
              value={correctionFontRange.max} onChange={max => onFontRangeChange({...correctionFontRange, max})} />
          </fieldset>
          <div className="settings-review-rounds">
            <NumberSlider label={t('AI 批注复核轮数', 'AI annotation review rounds')}
              min={0} max={MAX_REVIEW_ROUNDS} value={reviewRounds} onChange={onReviewRoundsChange} describedBy="review-rounds-hint" />
            <small id="review-rounds-hint">{t('每轮将已遮挡的整页批注图发给 AI 检查重叠和偏移，额外按用量计费。设为 0 可关闭。', 'Each round sends the redacted, annotated page to the AI to check overlaps and alignment. Additional usage charges apply. Choose 0 to turn it off.')}</small>
          </div>
        </div>
        {queueActive && <p id="settings-current-queue" className="assist-hint">
          {t('并行页数立即生效。服务速度从下一轮起生效。更改模型、推理强度或 Key 会停止当前队列。', 'The page limit applies now. A new service speed applies to the next run. Changing the model, reasoning effort, or API key stops this queue.')}
        </p>}
        <h3>{t('AI 助手', 'AI assistant')}</h3>
        <ConnectionPanel config={config} allowPreferencesOnly onSave={onSave} onClear={onSave} />
      </div>
    </Modal>
  );
}
