import type { ComponentProps, ReactNode } from 'react';
import {
  ArrowDownToLine,
  CirclePlay,
  NotebookPen,
  Settings2,
  SlidersHorizontal,
} from 'lucide-react';
import { Directory } from './registry';
import { t } from './i18n';

interface Props extends ComponentProps<typeof Directory> {
  saveStatus: 'conflict' | 'saving' | 'saved' | null;
  canEdit: boolean;
  toolsAvailable: boolean;
  onSettings(): void;
  onTutorial?(): void;
  onSetup(): void;
  onExport(): void;
  children?: ReactNode;
}

export function DeskLibrary({
  saveStatus,
  canEdit,
  toolsAvailable,
  onSettings,
  onTutorial,
  onSetup,
  onExport,
  children,
  ...directory
}: Props) {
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
        {onTutorial && <button type="button" className="outline desk-connection desk-tutorial-entry" onClick={onTutorial}>
          <CirclePlay size={16} aria-hidden="true" />
          {t('新手视频', 'Video guide')}
        </button>}
      </div>
      <Directory {...directory} />
      {toolsAvailable && (
        <nav className="desk-library-tools" aria-label={t('批次操作', 'Batch actions')}>
          <button type="button" className="outline" disabled={!canEdit} onClick={onSetup}>
            <SlidersHorizontal size={15} />
            {t('任务与模板', 'Task and template')}
          </button>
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
