import { t } from './i18n.ts';
import { useCallback, useEffect, useRef, useState } from 'react';
import { builtin, freshBatch, prepare, readAsset, digest } from './catalog';
import {
  type BatchSummary,
  deleteLocal,
  getSetting,
  getSource,
  listBatches,
  openOrCreate,
  resetBuiltin,
  restoreRuns,
  save,
  rememberPage,
  rememberWelcome,
} from './store';
import { checkStoredAssist, gateMessage, withAssist } from './assistance.ts';
import { pageApproval, validateBinding } from './model.ts';
import { messageOf, type Batch, type DocumentView, type Page } from './types';

export interface Session {
  key: string;
  doc: DocumentView;
  batch: Batch;
}
export function useDesk(initial: 'restore' | 'welcome' | { sample: string }) {
  const [session, setSession] = useState<Session | null>(null),
    live = useRef<Session | null>(null);
  const [batches, setBatches] = useState<BatchSummary[]>([]),
    [index, setIndex] = useState(0);
  const [resume, setResume] = useState<{key: string; page: number} | null>(null);
  const [busy, setBusy] = useState(t('正在打开上次的作业…', 'Restoring assignment…')),
    [pending, setPending] = useState(0),
    [blocked, setBlocked] = useState(false);
  const [notice, setNotice] = useState<{ id: number; text: string; error: boolean } | null>(null);
  const nextNoticeId = useRef(0);
  const lock = useRef(false),
    failed = useRef(false),
    writes = useRef(Promise.resolve()),
    alive = useRef(true);
  const notify = useCallback((text: string, error = false) => setNotice({ id: ++nextNoticeId.current, text, error }), []);
  const cancel = useRef<() => void>(() => {});

  function commit(transform: (b: Batch) => Batch) {
    const current = live.current;
    if (!current || failed.current || lock.current) return false;
    try {
      const next = transform(current.batch);
      if (next === current.batch) return true;
      live.current = { ...current, batch: next };
      setSession(live.current);
      if (next.kind === 'upload' && current.batch.displayTitle !== next.displayTitle) {
        setBatches((items) =>
          items.map((item) => (item.key === current.key ? { ...item, title: next.displayTitle } : item)),
        );
      }
      setPending((n) => n + 1);
      writes.current = writes.current
        .then(async () => {
          if (failed.current) return;
          await save(current.key, current.batch, next);
        })
        .catch((e) => {
          failed.current = true;
          cancel.current();
          setBlocked(true);
          notify(messageOf(e), true);
        })
        .finally(() => setPending((n) => n - 1));
      return true;
    } catch (e) {
      notify(messageOf(e), true);
      return false;
    }
  }
  async function flush() {
    await writes.current;
    return !failed.current;
  }
  async function confirm(page: Page, queueActive: boolean) {
    const i = page.sourceIndex;
    if (!commit(batch => {
      if (batch.pages[i] !== page) throw new Error(t('这页有修改，请重新核对。', 'This page changed. Check it again.'));
      const blocker = gateMessage(batch, page, queueActive);
      if (blocker) throw new Error(blocker);
      return pageApproval(batch, i);
    })) return false;

    const approval = live.current!.batch.pages[i];
    if (await flush()) return true;
    // A failed write locks this copy. Undo only this optimistic check, keeping
    // the teacher's edits and any later changes to other pages visible.
    const latest = live.current;
    if (latest?.batch.pages[i] === approval) {
      const pages = latest.batch.pages.slice();
      pages[i] = page;
      live.current = { ...latest, batch: { ...latest.batch, pages } };
      setSession(live.current);
    }
    return false;
  }
  async function open(key: string, file?: File) {
    let unowned: DocumentView | undefined;
    try {
      const stored = await getSource(key),
        item = builtin(key);
      const blob = stored?.blob ?? file ?? (item ? await (await readAsset(item.asset)).blob() : null);
      if (!blob) throw new Error(t('在这个浏览器里找不到这份作业，请重新导入。', 'This assignment is missing from this browser. Import it again.'));
      const data = await prepare(key, blob, file?.name ?? item?.title ?? '', stored?.batch);
      unowned = data.doc;
      if (!alive.current) return;
      const saved = restoreRuns(withAssist(await openOrCreate(key, data.batch, blob, stored?.batch)));
      validateBinding(saved, data.doc.id, data.doc.infos);
      checkStoredAssist(saved);
      const page = await getSetting<number>('page:' + key);
      const list = await listBatches();
      if (!alive.current) return;
      const old = live.current;
      live.current = { key, batch: saved, doc: data.doc };
      unowned = undefined;
      setResume(null);
      setSession(live.current);
      setIndex(
        typeof page === 'number' && Number.isInteger(page) && page >= 0 && page < saved.pages.length
          ? page
          : 0,
      );
      setBatches(list);
      failed.current = false;
      setBlocked(false);
      old?.doc.dispose();
    } finally {
      await unowned?.dispose();
    }
  }
  async function operation(label: string, fn: () => Promise<void>) {
    if (lock.current) return;
    cancel.current();
    lock.current = true;
    setBusy(label);
    setNotice(null);
    try {
      await writes.current;
      await fn();
    } catch (e) {
      notify(messageOf(e), true);
    } finally {
      lock.current = false;
      if (alive.current) setBusy('');
    }
  }
  useEffect(() => {
    alive.current = true;
    void operation(t('正在打开上次的作业…', 'Restoring assignment…'), async () => {
      setBatches(await listBatches());
      if (typeof initial === 'object') return open(initial.sample);
      const active = await getSetting<string>('active');
      if (initial === 'restore' && active) return open(active);
      // A direct link to the guide can be opened alongside a working tab.
      // Offer its last page without changing the active assignment in storage.
      const key = active ?? await getSetting<string>('resume');
      if (key) {
        const page = await getSetting<number>('page:' + key);
        setResume({ key, page: (page ?? 0) + 1 });
      }
    });
    return () => {
      alive.current = false;
      cancel.current();
      live.current?.doc.dispose();
    };
  }, []);
  function select(key: string) {
    if (key !== live.current?.key || failed.current) void operation(t('正在打开作业…', 'Opening assignment…'), () => open(key));
  }
  function goHome() {
    const current = live.current;
    if (!current || failed.current) return;
    void operation(t('正在返回欢迎页…', 'Returning to the welcome page…'), async () => {
      if (failed.current) return;
      const list = await listBatches();
      await rememberWelcome(current.key);
      setBatches(list);
      setResume({ key: current.key, page: index + 1 });
      live.current = null;
      setSession(null);
      setIndex(0);
      current.doc.dispose();
    });
  }
  function upload(file: File) {
    return operation(t('正在读取 PDF…', 'Checking uploaded PDF…'), async () => {
      if (file.size > 140 * 1024 * 1024 || !file.size) throw new Error(t('请选择不超过 140 MB 的 PDF。', 'Choose a PDF of up to 140 MB.'));
      await open(await digest(await file.arrayBuffer()), file);
      notify(t('作业已导入。', 'Assignment imported.'));
    });
  }
  function choose(page: number) {
    const s = live.current;
    if (!s || lock.current || page < 0 || page >= s.batch.pages.length || !Number.isInteger(page))
      return;
    setIndex(page);
    setPending(n => n + 1);
    writes.current = writes.current
      .then(() => rememberPage(s.key, s.batch.instance, page))
      .catch((e) => notify(messageOf(e), true))
      .finally(() => setPending(n => n - 1));
  }
  function remove(key: string) {
    const current = live.current;
    if (current?.key !== key) return;
    void operation(t('正在更新本机作业…', 'Updating assignment…'), async () => {
      if (failed.current) throw new Error(t('保存冲突，请刷新后重试。', 'Save conflict. Refresh and try again.'));
      const before = live.current!.batch;
      if (builtin(key)) {
        const batch = await resetBuiltin(key, before, freshBatch(key, current.doc, before.fileName));
        live.current = { ...current, batch };
        setSession(live.current);
        setIndex(0);
        return;
      }
      await deleteLocal(key, before);
      current.doc.dispose();
      live.current = null;
      setSession(null);
      setIndex(0);
      setBatches(await listBatches());
    });
  }
  return {
    session,
    resume,
    goHome,
    index,
    batches,
    busy,
    pending,
    blocked,
    notice,
    setNotice,
    notify,
    live,
    commit,
    confirm,
    cancel,
    operation,
    flush,
    select,
    upload,
    choose,
    remove,
  };
}
export type Desk = ReturnType<typeof useDesk>;
