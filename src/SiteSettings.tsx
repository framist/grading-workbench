import { ArrowUpRight, GitFork } from 'lucide-react';
import { ConnectionPanel, type ApiConfig } from './ApiPanels';
import { setLocale, t, useLocale } from './i18n';
import { MAX_REVIEW_PARALLELISM } from './reviewQueue';
import { Modal } from './Workspace';
import { normalizeProofLayout, proofLayoutLabel, type ProofLayout } from './proofLayout';
import './site-settings.css';

interface SiteSettingsProps {
  config: ApiConfig;
  proofLayout: ProofLayout;
  onProofLayoutChange(value: ProofLayout): void;
  parallelism: number;
  queueActive: boolean;
  onParallelismChange(value: number): void;
  onSave(config: ApiConfig): void;
  onClose(): void;
}

export function SiteSettings({ config, proofLayout, onProofLayoutChange, parallelism, queueActive, onParallelismChange, onSave, onClose }: SiteSettingsProps) {
  const locale = useLocale();
  return (
    <Modal name={t('网站设置', 'Site settings')} onClose={onClose}>
      <div className="site-settings">
        <section className="settings-project" aria-label={t('关于批阅台', 'About Grading Workbench')}>
          <img className="project-mark" src={import.meta.env.BASE_URL + 'favicon.svg'} alt="" width="42" height="42" />
          <div className="project-imprint">
            <strong>{t('批阅台', 'Grading Workbench')}</strong>
            <span>{t('开发者', 'Made by')} <a href="https://github.com/framist" target="_blank" rel="noopener noreferrer">framist</a></span>
          </div>
          <a className="project-source" href="https://github.com/framist/grading-workbench" target="_blank" rel="noopener noreferrer">
            <GitFork size={15} aria-hidden="true" /> <span>{t('GitHub 仓库', 'GitHub repository')}</span> <ArrowUpRight size={13} aria-hidden="true" />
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
          <div>
            <label htmlFor="site-parallelism">{t('默认并行页数', 'Default parallel pages')}</label>
            <select id="site-parallelism" value={parallelism} aria-describedby={queueActive ? 'settings-current-queue' : undefined} onChange={event => onParallelismChange(Number(event.currentTarget.value))}>
              {Array.from({length:MAX_REVIEW_PARALLELISM}, (_,i) => <option key={i + 1} value={i + 1}>{i + 1}</option>)}
            </select>
          </div>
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
        </div>
        {queueActive && <p id="settings-current-queue" className="assist-hint">
          {t('并行页数立即生效。服务速度从下一轮起生效。更改模型、推理强度或 Key 会停止当前队列。', 'The page limit applies now. A new service speed applies to the next run. Changing the model, reasoning effort, or API key stops this queue.')}
        </p>}
        <h3>{t('AI 助手', 'AI assistant')}</h3>
        <ConnectionPanel config={config} allowPreferencesOnly onSave={onSave} onClear={() => onSave({...config, key:''})} />
      </div>
    </Modal>
  );
}
