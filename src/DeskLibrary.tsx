import type { ComponentProps, ReactNode } from 'react';
import {
  ArrowDownToLine,
  Settings2,
  SlidersHorizontal,
} from 'lucide-react';
import { Brand } from './StartPage';
import { Directory } from './registry';
import { t } from './i18n';

interface Props extends ComponentProps<typeof Directory> {
  saveStatus: 'conflict' | 'saving' | 'saved' | null;
  canEdit: boolean;
  toolsAvailable: boolean;
  onHome(): void;
  onSettings(): void;
  onSetup(): void;
  onExport(): void;
  children?: ReactNode;
}

export function DeskLibrary({
  saveStatus,
  canEdit,
  toolsAvailable,
  onHome,
  onSettings,
  onSetup,
  onExport,
  children,
  ...directory
}: Props) {
  return (
    <aside id="desk-library" className="desk-library" aria-label={t('作业与页码', 'Assignments and pages')}>
      <div className="desk-identity">
        <Brand onHome={onHome} disabled={directory.busy || saveStatus === 'conflict'} />
        <button type="button" className="outline desk-connection" onClick={onSettings}
          aria-label={t("设置", "Settings")} title={t("设置", "Settings")}>
          <Settings2 size={16} aria-hidden="true" />
          <span>{t('设置', 'Settings')}</span>
        </button>
      </div>
      <Directory {...directory} />
      {toolsAvailable && (
        <nav className="desk-library-tools" aria-label={t('作业操作', 'Assignment actions')}>
          <button type="button" className="outline" disabled={!canEdit} onClick={onSetup}>
            <SlidersHorizontal size={15} />
            {t('题目与批阅要求', 'Task and grading instructions')}
          </button>
          <button type="button" className="outline" disabled={!canEdit} onClick={onExport}>
            <ArrowDownToLine size={15} />
            {t('导出作业', 'Export assignment')}
          </button>
        </nav>
      )}
      {children}
      {saveStatus && <span className="local-indicator" role="status" aria-label={t('作业保存状态', 'Save status')} data-state={saveStatus}>
        <span aria-hidden="true" />
        {saveStatus === 'saved' ? t('已保存到本机', 'Saved locally') :
          saveStatus === 'conflict' ? t('保存冲突', 'Save conflict') : t('正在保存', 'Saving')}
      </span>}
    </aside>
  );
}
