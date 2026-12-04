import {
  BookOpen,
  FileImage,
  FileStack,
  FolderOpen,
  Upload,
  RotateCcw,
  Trash2,
  Check,
} from 'lucide-react';
import { builtins, builtin, EARLY } from './catalog';
import { sourceTitle } from './model.ts';
import type { BatchSummary } from './store';
interface Props {
  current: string | null;
  batches: BatchSummary[];
  busy: boolean;
  onOpen: (key: string) => void;
  onImport: () => void;
  onManage: (key: string) => void;
}
export function Directory({ current, batches, busy, onOpen, onImport, onManage }: Props) {
  const uploads = batches;
  const items = [
    ...builtins,
    ...uploads.map((b) => ({
      key: b.id,
      title: sourceTitle(b.fileName),
      detail: b.count + ' 页 · 本机 PDF',
    })),
  ];
  return (
    <nav className="directory" aria-label="批次目录">
      <header>
        <h1>
          <FolderOpen size={22} />
          批次目录
        </h1>
        <button type="button" className="primary" onClick={onImport} disabled={busy}>
          <Upload size={16} />
          上传新批次
        </button>
      </header>
      <div className="catalog-groups">
        {['内置批次', '我的批次'].map((label, i) => (
          <section key={label} aria-label={label}>
            <h2>{label}</h2>
            <div className="catalog-list">
              {items
                .filter((item) => !!builtin(item.key) === (i === 0))
                .map((item) => {
                  const Icon = item.key === EARLY ? FileImage : i === 0 ? BookOpen : FileStack;
                  const active = current === item.key;
                  return (
                    <div key={item.key} className={'catalog-item' + (active ? ' chosen' : '')}>
                      <button
                        type="button"
                        className="catalog-open"
                        disabled={busy}
                        aria-current={active ? 'true' : undefined}
                        onClick={() => onOpen(item.key)}
                      >
                        <Icon size={20} />
                        <span>
                          <strong>{item.title}</strong>
                          <small>{item.detail}</small>
                        </span>
                        {active && <Check size={16} />}
                      </button>
                      {active && (
                        <button
                          type="button"
                          className="catalog-manage"
                          disabled={busy}
                          aria-label={(i ? '删除' : '重置') + item.title}
                          title={i ? '删除本机批次' : '重置工作副本'}
                          onClick={() => onManage(item.key)}
                        >
                          {i ? <Trash2 size={15} /> : <RotateCcw size={15} />}
                        </button>
                      )}
                    </div>
                  );
                })}
              {i === 1 && !uploads.length && (
                <button className="import-empty" disabled={busy} onClick={onImport}>
                  <Upload size={16} />
                  选择本机 PDF
                </button>
              )}
            </div>
          </section>
        ))}
      </div>
    </nav>
  );
}
