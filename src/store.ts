import { t } from './i18n.ts';
import type { Batch, Run, Usage, VisualReview } from './types';
import type { ReasoningEffort, ServiceSpeed } from './responses';
import { attachRunReceipt, attachVisualReview, retainRunReceipts } from './reviewQueue';
import type { Source } from './catalog';
import { archivedSample, builtin, practiceKeyForHash } from './catalog';

let connection: Promise<IDBDatabase> | undefined;
const stores = ['batches', 'sources', 'settings'];
function read<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
function complete(tx: IDBTransaction) {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = tx.onerror = () => reject(tx.error ?? new Error(t('本机保存未完成，请检查浏览器可用空间。', 'Could not save. Check available browser storage.')));
  });
}
function database() {
  if (!connection)
    connection = new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open('essay-grader-v1', 2);
      req.onblocked = () => {
        connection = undefined;
        reject(new Error(t('请关闭仍在使用旧版批阅台的标签，再刷新。', 'Close any tabs running the previous version of the workbench, then refresh.')));
      };
      req.onerror = () => {
        connection = undefined;
        reject(req.error);
      };
      req.onupgradeneeded = (event) => {
        const db = req.result;
        if (event.oldVersion === 0) {
          for (const store of stores) db.createObjectStore(store);
          return;
        }
        // Move only the old demo to its permanent catalog slot, within the upgrade transaction.
        // Uploaded PDFs, their keys, page order, approvals and evidence are left intact.
        const tx = req.transaction!,
          batches = tx.objectStore('batches'),
          sources = tx.objectStore('sources'),
          settings = tx.objectStore('settings');
        const cursor = batches.openCursor();
        cursor.onsuccess = () => {
          const c = cursor.result;
          if (!c) return;
          const batch = c.value as Batch;
          if (batch.kind === 'demo' && c.key === batch.id) {
            const old = c.primaryKey;
            const key = practiceKeyForHash(batch.id);
            const blob = sources.get(old);
            blob.onsuccess = () => {
              if (!blob.result) {
                tx.abort();
                return;
              }
              sources.add(blob.result, key);
              sources.delete(old);
              batches.add(batch, key);
              batches.delete(old);
              const active = settings.get('active');
              active.onsuccess = () => {
                if (active.result === old) settings.put(key, 'active');
              };
              const position = settings.get('page:' + old);
              position.onsuccess = () => {
                if (position.result === undefined) return;
                settings.put(position.result, 'page:' + key);
                settings.delete('page:' + old);
              };
            };
          }
          c.continue();
        };
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => {
          db.close();
          connection = undefined;
        };
        resolve(db);
      };
    });
  return connection;
}
export async function getSetting<T>(key: string): Promise<T | undefined> {
  return read((await database()).transaction('settings').objectStore('settings').get(key));
}
export async function setSetting(key: string, value: string | number) {
  const tx = (await database()).transaction('settings', 'readwrite'),
    end = complete(tx);
  tx.objectStore('settings').put(value, key);
  await end;
}
export async function saveModelPreferences(model: string, effort: ReasoningEffort, speed: ServiceSpeed, rememberKey: boolean, key: string, source: 'personal' | 'managed') {
  const tx = (await database()).transaction('settings', 'readwrite');
  const done = complete(tx), settings = tx.objectStore('settings');
  settings.put(model, 'model');
  settings.put(effort, 'solReasoningEffort');
  settings.put(speed, 'solServiceSpeed');
  settings.put(rememberKey, 'rememberProjectKey');
  settings.put(source, 'modelConnectionSource');
  if (rememberKey && key) settings.put(key, 'projectApiKey');
  else settings.delete('projectApiKey');
  await done;
}

export async function readModelPreferences() {
  const settings = (await database()).transaction('settings').objectStore('settings');
  const [model, effort, speed, remember, savedKey, savedSource] = await Promise.all([
    read<unknown>(settings.get('model')),
    read<unknown>(settings.get('solReasoningEffort')),
    read<unknown>(settings.get('solServiceSpeed')),
    read<unknown>(settings.get('rememberProjectKey')),
    read<unknown>(settings.get('projectApiKey')),
    read<unknown>(settings.get('modelConnectionSource')),
  ]);
  const rememberKey = remember !== false;
  const key = rememberKey && typeof savedKey === 'string' && savedKey.length <= 600 && !/\s/.test(savedKey) ? savedKey : '';
  const source: 'personal' | 'managed' = savedSource === 'personal' || savedSource === 'managed' ? savedSource : key ? 'personal' : 'managed';
  return {model, effort, speed, rememberKey, key, source};
}

export async function getSource(key: string): Promise<Source | null> {
  const tx = (await database()).transaction(['batches', 'sources']);
  const [batch, blob] = await Promise.all([
    read<Batch | undefined>(tx.objectStore('batches').get(key)),
    read<Blob | undefined>(tx.objectStore('sources').get(key)),
  ]);
  if (!batch && !blob) return null;
  if (!batch || !blob) throw new Error(t('这份作业的本机记录不完整，请重新导入。', 'The local copy is incomplete. Import the assignment again.'));
  return { batch, blob };
}
export interface BatchSummary {
  title?: string;
  key: string;
  fileName: string;
  count: number;
}
export async function listBatches() {
  const req = (await database()).transaction('batches').objectStore('batches').openCursor();
  return new Promise<BatchSummary[]>((resolve, reject) => {
    const saved: BatchSummary[] = [];
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) {
        resolve(saved);
        return;
      }
      const b = cursor.value as Batch;
      const key = String(cursor.key);
      if (b.kind === 'upload' || archivedSample(key))
        saved.push({ key, title: b.displayTitle, fileName: b.fileName, count: b.pages.length });
      cursor.continue();
    };
  });
}
export async function openOrCreate(key: string, batch: Batch, blob: Blob, expected?: Batch) {
  const tx = (await database()).transaction(stores, 'readwrite'),
    end = complete(tx);
  const batches = tx.objectStore('batches'),
    req = batches.get(key);
  let value = batch,
    removed = false;
  req.onsuccess = () => {
    if (expected && (!req.result || req.result.instance !== expected.instance)) {
      removed = true;
      return;
    }
    if (req.result) value = req.result;
    else {
      value = { ...batch, instance: crypto.randomUUID() };
      batches.add(value, key);
      tx.objectStore('sources').add(blob, key);
    }
    const settings = tx.objectStore('settings');
    settings.put(key, 'active');
    settings.delete('resume');
  };
  await end;
  if (removed) throw new Error(t('作业已在其他标签页删除或重置，请重新选择。', 'This assignment was deleted or reset in another tab. Select it again.'));
  return value;
}
export async function rememberWelcome(key: string) {
  const tx = (await database()).transaction('settings', 'readwrite');
  const done = complete(tx), settings = tx.objectStore('settings');
  const active = settings.get('active');
  active.onsuccess = () => {
    // A different tab may already have opened another assignment.
    if (active.result !== key) return;
    settings.delete('active');
    settings.put(key, 'resume');
  };
  await done;
}
export async function save(key: string, before: Batch, next: Batch, resetPage = false) {
  const tx = (await database()).transaction(
      resetPage ? ['batches', 'settings'] : 'batches',
      'readwrite',
    ),
    end = complete(tx),
    store = tx.objectStore('batches');
  let conflict = false;
  const req = store.get(key);
  req.onsuccess = () => {
    const old = req.result as Batch | undefined;
    if (!old || old.revision !== before.revision || old.instance !== before.instance) {
      conflict = true;
      return;
    }
    store.put(retainRunReceipts(next, old), key);
    if (resetPage) tx.objectStore('settings').delete('page:' + key);
  };
  await end;
  if (conflict) throw new Error(t('这份作业已在其他标签页更新，请刷新后继续。', 'Another tab updated this assignment. Refresh to continue.'));
}
// A transport that finishes while the original batch is closing may still return
// a receipt. Only attach the numbers to a matching existing attempt, atomically.
export async function saveLateReviewReceipt(key: string, instance: Batch['instance'], attemptId: string, usage: Usage) {
  return updateStoredReceipt(key, instance, batch => attachRunReceipt(batch, attemptId, usage));
}
export async function saveLateVisualReview(key: string, instance: Batch['instance'], attemptId: string, pass: VisualReview) {
  return updateStoredReceipt(key, instance, batch => attachVisualReview(batch, attemptId, pass));
}
async function updateStoredReceipt(key: string, instance: Batch['instance'], update: (batch: Batch) => Batch) {
  const tx = (await database()).transaction('batches', 'readwrite');
  const end = complete(tx), store = tx.objectStore('batches'), read = store.get(key);
  read.onsuccess = () => {
    const current = read.result as Batch | undefined;
    if (!current || current.instance !== instance) return;
    const next = update(current);
    if (next !== current) store.put(next, key);
  };
  await end;
}
async function remove(key: string, before: Batch) {
  const tx = (await database()).transaction(stores, 'readwrite'),
    end = complete(tx),
    batches = tx.objectStore('batches'),
    settings = tx.objectStore('settings');
  let conflict = false;
  const target = batches.get(key);
  target.onsuccess = () => {
    if (target.result?.revision !== before.revision || target.result?.instance !== before.instance) {
      conflict = true;
      return;
    }
    batches.delete(key);
    tx.objectStore('sources').delete(key);
    settings.delete('page:' + key);
    const active = settings.get('active');
    active.onsuccess = () => {
      if (active.result === key) settings.delete('active');
    };
    const resume = settings.get('resume');
    resume.onsuccess = () => {
      if (resume.result === key) settings.delete('resume');
    };
  };
  await end;
  if (conflict) throw new Error(t('这份作业已有新进度，请刷新后重试。', 'Another tab saved new progress. Refresh and try again.'));
}
export async function resetBuiltin(key: string, before: Batch, fresh: Batch) {
  if (!builtin(key) || fresh.kind !== before.kind || fresh.id !== before.id)
    throw new Error(t('仅可重置同一内置来源的工作副本。', 'You can only reset a working copy of the same built-in source.'));
  const next = { ...fresh, instance: crypto.randomUUID(), runs: [] };
  await save(key, before, next, true);
  return next;
}
export async function rememberPage(key: string, instance: string | undefined, page: number) {
  const tx = (await database()).transaction(['batches', 'settings'], 'readwrite'),
    end = complete(tx);
  const req = tx.objectStore('batches').get(key);
  req.onsuccess = () => {
    if (req.result && req.result.instance === instance)
      tx.objectStore('settings').put(page, 'page:' + key);
  };
  await end;
}
export function deleteLocal(key: string, batch: Batch) {
  if (builtin(key) || (batch.kind !== 'upload' && !archivedSample(key))) throw new Error(t('内置来源不能删除。', 'Built-in sources cannot be deleted.'));
  return remove(key, batch);
}
export function restoreRuns(batch: Batch): Batch {
  if (batch.runs) return batch;
  const runs: Run[] = [];
  for (const p of batch.pages) {
    const j = p.aid.job;
    if (j?.result?.provider === 'openai-sol-v1') {
      runs.push({
        basis: j.basis,
        decision: p.aid.decision?.attemptId === j.basis.attemptId ? p.aid.decision : undefined,
        status: j.status,
        result: j.result,
        error: j.error,
        model: 'gpt-6.2-sol',
        promptVersion: 'essay-review/v1',
        startedAt: null,
        questionType: '英语作文',
        setup: null,
        cropHash: null,
        maximum: null,
      });
    }
  }
  return { ...batch, runs };
}
