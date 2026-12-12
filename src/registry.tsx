import { t } from './i18n';
import { useState } from 'react';
import { BookOpen, Check, ChevronRight, FileImage, FileStack, FolderOpen, RotateCcw, Trash2, Upload } from 'lucide-react';
import { archivedSample, builtins, builtinDisplay, EARLY } from './catalog';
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
  const [open, setOpen] = useState(true);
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
  const uploads = batches.map((batch) => {
    const archive = archivedSample(batch.key);
    const source = archive ? t('本机副本', 'local copy') : batch.title ? batch.fileName : t('本机 PDF', 'local PDF');
    return {
      key: batch.key,
      title: archive?.title ?? batch.title ?? sourceTitle(batch.fileName),
      detail: t(`${batch.count} 页`, `${batch.count} ${batch.count === 1 ? 'page' : 'pages'}`) + ' · ' + source,
    };
  });
  const groups = [
    { label: t('示例作业', 'Examples'), items: builtins.map(builtinDisplay), fixed: true },
    { label: t('本机作业', 'Saved locally'), items: uploads, fixed: false },
  ];
  return (
    <nav className="directory" aria-label={t('我的作业', 'My assignments')}>
      <header>
        <h1><button className="catalog-disclosure" aria-controls="assignments" aria-expanded={open} onClick={() => setOpen(!open)}>
          <FolderOpen size={18}/>{t('我的作业', 'My assignments')}<ChevronRight size={15}/>
        </button></h1>
        <button type="button" className="outline upload-action" onClick={onImport} disabled={busy}>
          <Upload size={16} /> {t('导入作业', 'Import assignment')}
        </button>
      </header>
      <div className="catalog-groups" id="assignments" hidden={!open}>
        {groups.map(({ label, items, fixed }) => (
          <section key={fixed ? 'builtins' : 'uploads'} aria-label={label} className={items.length ? undefined : 'empty-group'}>
            <h2>
              {fixed ? (
                <button
                  type="button"
                  className="catalog-disclosure"
                  aria-label={collapsed ? t('展开示例作业', 'Expand examples') : t('收起示例作业', 'Collapse examples')}
                  aria-expanded={!collapsed}
                  aria-controls="builtin-batch-list"
                  onClick={toggleBuiltins}
                >
                  {label}<ChevronRight size={14} aria-hidden="true" />
                </button>
              ) : label}
            </h2>
            {items.length === 0 ? <p className="catalog-empty">{t('暂无作业', 'No uploads yet')}</p> : (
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
                              <small className="catalog-short-detail">{item.key === EARLY ? t('2 页 · 免费试批', '2 pages · Free') : t('5 页 · 高中五科', '5 pages · 5 subjects')}</small>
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
                          aria-label={(fixed ? t('重置', 'Reset ') : t('删除', 'Delete ')) + item.title}
                          title={fixed ? t('重置样卷', 'Reset sample') : t('删除本机作业', 'Delete local assignment')}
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
