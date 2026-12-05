import type { ComponentProps, ReactNode } from 'react';
import {
  ArrowDownToLine,
  BookOpen,
  NotebookPen,
  ScanLine,
  Settings2,
  SlidersHorizontal,
} from 'lucide-react';
import { Directory } from './registry';
import { t } from './i18n';

interface Props extends ComponentProps<typeof Directory> {
  saveStatus: 'conflict' | 'saving' | 'saved' | null;
  canEdit: boolean;
  referenceLabel?: string;
  toolsAvailable: boolean;
  onSettings(): void;
  onReference(): void;
  onSetup(): void;
  onIntake(): void;
  onExport(): void;
  children?: ReactNode;
}

export function DeskLibrary({
  saveStatus,
  canEdit,
  toolsAvailable,
  referenceLabel,
  onSettings,
  onReference,
  onSetup,
  onIntake,
  onExport,
  children,
  ...directory
}: Props) {
  const reference = referenceLabel === '预设结果与原卷'
    ? t('预设结果与原卷', 'Preset results and original')
    : t('历史红批对照', 'Historical markings');
  return (
    <aside id="desk-library" className="desk-library" aria-label={t('批次与页序', 'Batches and pages')}>
      <div className="desk-identity">
        <div className="desk-brand">
          <NotebookPen size={22} aria-hidden="true" />
          <span>{t('批阅台', 'Grading Workbench')}</span>
        </div>
        <button type="button" className="outline desk-connection" onClick={onSettings}>
          <Settings2 size={16} aria-hidden="true" />
          {t('网站设置', 'Site settings')}
        </button>
      </div>
      <Directory {...directory} />
      {toolsAvailable && (
        <nav className="desk-library-tools" aria-label={t('批次操作', 'Batch actions')}>
          <button type="button" className="outline" disabled={!canEdit} onClick={onSetup}>
            <SlidersHorizontal size={15} />
            {t('任务与模板', 'Task and template')}
          </button>
          <button type="button" className="outline" disabled={!canEdit} onClick={onIntake}>
            <ScanLine size={15} />
            {t('验页与方向', 'Page checks and orientation')}
          </button>
          {referenceLabel && (
            <button type="button" className="outline" aria-label={reference} onClick={onReference}>
              <BookOpen size={15} />
              {referenceLabel === '预设结果与原卷' ? t('预设与原卷', 'Presets and original') : reference}
            </button>
          )}
          <button type="button" className="outline" disabled={!canEdit} onClick={onExport}>
            <ArrowDownToLine size={15} />
            {t('导出批次', 'Export batch')}
          </button>
        </nav>
      )}
      {children}
      {saveStatus && <span className="local-indicator" role="status" aria-label={t('批次保存状态', 'Batch save status')} data-state={saveStatus}>
        <span aria-hidden="true" />
        {saveStatus === 'saved' ? t('已保存到本机', 'Saved locally') :
          saveStatus === 'conflict' ? t('保存冲突', 'Save conflict') : t('正在保存', 'Saving')}
      </span>}
    </aside>
  );
}
