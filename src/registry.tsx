import { useState } from 'react';
import { BookOpen, Check, ChevronRight, FileImage, FileStack, FolderOpen, RotateCcw, Trash2, Upload } from 'lucide-react';
import { builtins, EARLY } from './catalog';
import { sourceTitle } from './model.ts';
import type { BatchSummary } from './store';

const collapsedPreference = 'grading-workbench.directory.builtins-collapsed';

interface Props {
  current: string | null;
  batches: BatchSummary[];
  busy: boolean;
  onOpen: (key: string) => void;
  onImport: () => void;
  onManage: (key: string) => void;
}

export function Directory({ current, batches, busy, onOpen, onImport, onManage }: Props) {
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem(collapsedPreference) === 'true';
    } catch {
      return false;
    }
  });
  function toggleBuiltins() {
    const next = !collapsed;
    setCollapsed(next);
    try {
      localStorage.setItem(collapsedPreference, String(next));
    } catch {
      // Keep the disclosure usable when the browser blocks persistent storage.
    }
  }
  const uploads = batches.map((batch) => ({
    key: batch.id,
    title: batch.title ?? sourceTitle(batch.fileName),
    detail: batch.count + ' 页 · ' + (batch.title ? batch.fileName : '本机 PDF'),
  }));
  const groups = [
    { label: '内置批次', items: builtins, fixed: true },
    { label: '我的批次', items: uploads, fixed: false },
  ];
  return (
    <nav className="directory" aria-label="批次目录">
      <header>
        <h1><FolderOpen size={21} aria-hidden="true" />批次目录</h1>
        <button type="button" className="outline upload-action" onClick={onImport} disabled={busy}>
          <Upload size={16} />上传新批次
        </button>
      </header>
      <div className="catalog-groups">
        {groups.map(({ label, items, fixed }) => (
          <section key={label} aria-label={label} className={items.length ? undefined : 'empty-group'}>
            <h2>
              {fixed ? (
                <button
                  type="button"
                  className="catalog-disclosure"
                  aria-label={collapsed ? '展开内置批次' : '收起内置批次'}
                  aria-expanded={!collapsed}
                  aria-controls="builtin-batch-list"
                  onClick={toggleBuiltins}
                >
                  {label}<ChevronRight size={14} aria-hidden="true" />
                </button>
              ) : label}
            </h2>
            {items.length === 0 ? <p className="catalog-empty">暂无上传</p> : (
              <div
                className={'catalog-list' + (fixed ? ' fixed-catalog' : '')}
                id={fixed ? 'builtin-batch-list' : undefined}
                hidden={fixed && collapsed}
              >
                {items.map((item) => {
                  const Icon = item.key === EARLY ? FileImage : fixed ? BookOpen : FileStack;
                  const active = current === item.key;
                  return (
                    <div key={item.key} className={'catalog-item' + (active ? ' chosen' : '')}>
                      <button
                        type="button"
                        className="catalog-open"
                        disabled={busy}
                        aria-current={active ? 'true' : undefined}
                        title={item.title + ' · ' + item.detail}
                        onClick={() => onOpen(item.key)}
                      >
                        <Icon className="catalog-icon" size={20} aria-hidden="true" />
                        <span>
                          <strong>{item.title}</strong>
                          {fixed ? (
                            <>
                              <small className="catalog-detail">{item.detail}</small>
                              <small className="catalog-short-detail">{item.key === EARLY ? '1 页 · 历史对照' : '5 页 · 固定预设'}</small>
                            </>
                          ) : <small>{item.detail}</small>}
                        </span>
                        {active && <Check className="catalog-check" size={15} aria-hidden="true" />}
                      </button>
                      {active && (
                        <button
                          type="button"
                          className="catalog-manage"
                          disabled={busy}
                          aria-label={(fixed ? '重置' : '删除') + item.title}
                          title={fixed ? '重置工作副本' : '删除本机批次'}
                          onClick={() => onManage(item.key)}
                        >
                          {fixed ? <RotateCcw size={15} /> : <Trash2 size={15} />}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        ))}
      </div>
    </nav>
  );
}
