import { t } from './i18n.ts';
import { useCallback, useEffect, useRef, useState } from 'react';
import { builtin, EARLY, freshBatch, prepare, readAsset, SYNTHETIC, digest } from './catalog';
import {
  type BatchSummary,
  deleteUpload,
  getSetting,
  getSource,
  listBatches,
  openOrCreate,
  resetBuiltin,
  restoreRuns,
  save,
  rememberPage,
} from './store';
import { checkStoredAssist, withAssist } from './assistance.ts';
import { validateBinding } from './model.ts';
import { messageOf, type Batch, type DocumentView } from './types';

export interface Session {
  key: string;
  doc: DocumentView;
  batch: Batch;
}
export function useDesk() {
  const [session, setSession] = useState<Session | null>(null),
    live = useRef<Session | null>(null);
  const [batches, setBatches] = useState<BatchSummary[]>([]),
    [index, setIndex] = useState(0);
  const [busy, setBusy] = useState(t('正在恢复批次…', 'Restoring batch…')),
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
          items.map((item) => (item.id === next.id ? { ...item, title: next.displayTitle } : item)),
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
  async function open(key: string, file?: File) {
    let unowned: DocumentView | undefined;
    try {
      const stored = await getSource(key),
        item = builtin(key);
      const blob = stored?.blob ?? file ?? (item ? await (await readAsset(item.asset)).blob() : null);
      if (!blob) throw new Error(t('本机没有此批次。', 'This batch is not on this device.'));
      const data = await prepare(key, blob, file?.name ?? item?.title ?? '', stored?.batch);
      unowned = data.doc;
      if (!item && key !== data.doc.id) throw new Error(t('上传文件与存储来源不匹配。', 'The uploaded file does not match the stored source.'));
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
    void operation(t('正在恢复批次…', 'Restoring batch…'), async () => {
      setBatches(await listBatches());
      const url = new URL(location.href),
        linked = url.searchParams.get('batch') === 'early';
      const active = linked ? EARLY : ((await getSetting<string>('active')) ?? SYNTHETIC);
      await open(active);
      if (linked) {
        url.searchParams.delete('batch');
        history.replaceState(null, '', url);
      }
    });
    return () => {
      alive.current = false;
      cancel.current();
      live.current?.doc.dispose();
    };
  }, []);
  function select(key: string) {
    if (key !== live.current?.key || failed.current) void operation(t('正在打开批次…', 'Opening batch…'), () => open(key));
  }
  function upload(file: File) {
    void operation(t('正在核对上传的 PDF…', 'Checking uploaded PDF…'), async () => {
      if (file.size > 140 * 1024 * 1024 || !file.size) throw new Error(t('请选择不超过 140 MB 的 PDF。', 'Choose a PDF of up to 140 MB.'));
      await open(await digest(await file.arrayBuffer()), file);
      notify(t('已打开上传批次，保留原 PDF 页序。', 'Uploaded batch opened in its original page order.'));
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
    void operation(t('正在更新本机批次…', 'Updating local batch…'), async () => {
      if (failed.current) throw new Error(t('保存冲突，请刷新后重试。', 'Save conflict. Refresh and try again.'));
      const before = live.current!.batch;
      if (builtin(key)) {
        const batch = await resetBuiltin(key, before, freshBatch(key, current.doc, before.fileName));
        live.current = { ...current, batch };
        setSession(live.current);
        setIndex(0);
        return;
      }
      await deleteUpload(key, before);
      current.doc.dispose();
      live.current = null;
      setSession(null);
      setIndex(0);
      setBatches(await listBatches());
      await open(SYNTHETIC);
    });
  }
  return {
    session,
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
