import { ExternalLink } from 'lucide-react';
import { ConnectionPanel, type ApiConfig } from './ApiPanels';
import { setLocale, t, useLocale } from './i18n';
import { MAX_REVIEW_PARALLELISM } from './reviewQueue';
import { Modal } from './Workspace';
import './site-settings.css';

interface SiteSettingsProps {
  config: ApiConfig;
  parallelism: number;
  queueActive: boolean;
  onParallelismChange(value: number): void;
  onSave(config: ApiConfig): void;
  onClose(): void;
}

export function SiteSettings({ config, parallelism, queueActive, onParallelismChange, onSave, onClose }: SiteSettingsProps) {
  const locale = useLocale();
  return (
    <Modal name={t('网站设置', 'Site settings')} onClose={onClose}>
      <div className="site-settings">
        <div className="settings-project">
          <span>{t('开发者', 'Developer')} <a href="https://github.com/framist" target="_blank" rel="noopener noreferrer">framist</a></span>
          <a href="https://github.com/framist/grading-workbench" target="_blank" rel="noopener noreferrer">
            {t('GitHub 仓库', 'GitHub repository')} <ExternalLink size={12} aria-hidden="true" />
          </a>
        </div>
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
        </div>
        {queueActive && <p id="settings-current-queue" className="assist-hint">
          {t('并行页数会在当前队列生效。更改模型、推理强度或 Key 会停止这轮批阅。', 'The active queue uses the new page limit. Changing the model, reasoning effort, or API key stops this run.')}
        </p>}
        <h3>{t('AI 助手', 'AI assistant')}</h3>
        <ConnectionPanel config={config} allowPreferencesOnly onSave={onSave} onClear={() => onSave({...config, key:''})} />
      </div>
    </Modal>
  );
}
