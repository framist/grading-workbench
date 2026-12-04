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

interface Props extends ComponentProps<typeof Directory> {
  connected: boolean;
  saveStatus: string;
  canEdit: boolean;
  referenceLabel?: string;
  toolsAvailable: boolean;
  onConnect(): void;
  onReference(): void;
  onSetup(): void;
  onIntake(): void;
  onExport(): void;
  children?: ReactNode;
}

export function DeskLibrary({
  connected,
  saveStatus,
  canEdit,
  toolsAvailable,
  referenceLabel,
  onConnect,
  onReference,
  onSetup,
  onIntake,
  onExport,
  children,
  ...directory
}: Props) {
  return (
    <aside id="desk-library" className="desk-library" aria-label="批次与页序">
      <div className="desk-identity">
        <div className="desk-brand">
          <NotebookPen size={22} aria-hidden="true" />
          <span>批阅台</span>
        </div>
        <button type="button" className="outline desk-connection" onClick={onConnect}>
          <Settings2 size={16} />
          {connected ? '配置 AI 助手' : '连接 API'}
        </button>
      </div>
      <Directory {...directory} />
      {toolsAvailable && (
        <nav className="desk-library-tools" aria-label="批次操作">
          <button type="button" className="outline" disabled={!canEdit} onClick={onSetup}>
            <SlidersHorizontal size={15} />
            任务与模板
          </button>
          <button type="button" className="outline" disabled={!canEdit} onClick={onIntake}>
            <ScanLine size={15} />
            验页与方向
          </button>
          {referenceLabel && (
            <button type="button" className="outline" aria-label={referenceLabel} onClick={onReference}>
              <BookOpen size={15} />
              {referenceLabel === '预设结果与原卷' ? '预设与原卷' : referenceLabel}
            </button>
          )}
          <button type="button" className="outline" disabled={!canEdit} onClick={onExport}>
            <ArrowDownToLine size={15} />
            导出批次
          </button>
        </nav>
      )}
      {children}
      <span className="local-indicator" role="status">
        <span aria-hidden="true" />
        {saveStatus}
      </span>
    </aside>
  );
}
