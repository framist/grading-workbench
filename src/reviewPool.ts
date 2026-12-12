import { displaySystemMessage } from './i18n.ts';
import type { JobStatus } from './types';

export const MAX_REVIEW_PARALLELISM = 8;
export function validReviewParallelism(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= MAX_REVIEW_PARALLELISM;
}

export interface QueueEvent<T, R> {
  task: T;
  status: JobStatus;
  done: number;
  total: number;
  result?: R;
  error?: string;
}

type Send<R> = () => Promise<R>;

/** Preparation is local. Admission to send is checked again immediately before transmission. */
export class ReviewPool {
  private limit: number;
  private wake: (() => void) | null = null;
  private haltDispatch: ((reason: string) => void) | null = null;
  constructor(limit: number) {
    if (!validReviewParallelism(limit)) throw new Error(displaySystemMessage('一次可批阅 1 至 8 页，请填写整数。'));
    this.limit = limit;
  }
  setLimit(limit: number) {
    if (!validReviewParallelism(limit)) return;
    this.limit = limit;
    this.wake?.();
  }
  halt(reason: string) {
    this.haltDispatch?.(reason);
  }
  run<T, R>(
    tasks: readonly T[],
    prepare: (task: T, signal: AbortSignal) => Send<R> | Promise<Send<R>>,
    { signal, stopOnError = false, onEvent = () => {} }: {
      signal: AbortSignal;
      stopOnError?: boolean;
      onEvent?: (event: QueueEvent<T, R>) => void;
    },
  ): Promise<QueueEvent<T, R>[]> {
    if (this.wake || !Array.isArray(tasks) || tasks.length > 120) throw new Error(displaySystemMessage('助手队列参数无效。'));
    const results = new Array<QueueEvent<T,R>>(tasks.length);
    const ready = new Map<number,Send<R>>();
    let nextPrepare = 0, nextSend = 0, preparing = 0, inFlight = 0, done = 0;
    let halted = '', pumping = false;
    return new Promise((resolve) => {
      const finish = (index: number, status: JobStatus, extra: { result?: R; error?: string } = {}) => {
        const event = { task:tasks[index], status, done:++done, total:tasks.length, ...extra };
        results[index] = event;
        onEvent(event);
      };
      const fail = (index: number, error: unknown) => {
        const cancelled = signal.aborted || (error instanceof Error && error.name === 'AbortError');
        if (stopOnError && !halted) halted = displaySystemMessage('另一页批阅中止，本页未发送。');
        finish(index, cancelled ? 'cancelled' : 'failed', {
          error: cancelled ? displaySystemMessage('本次批阅已取消。') : String(error instanceof Error ? error.message : error).slice(0,220),
        });
      };
      const preparePage = async (index: number) => {
        preparing++;
        try {
          onEvent({task:tasks[index], status:'running', done, total:tasks.length});
          const send = await prepare(tasks[index], signal);
          if (halted) finish(index, 'cancelled', {error:halted});
          else ready.set(index, send);
        } catch (error) {
          if (halted) finish(index, 'cancelled', {error:halted});
          else fail(index, error);
        } finally {
          preparing--;
          pump();
        }
      };
      const sendPage = async (index: number, send: Send<R>) => {
        inFlight++;
        try {
          const result = await send();
          if (signal.aborted) finish(index, 'cancelled', { error:displaySystemMessage('本次批阅已取消。') });
          else finish(index, 'ready', { result });
        } catch (error) {
          fail(index, error);
        } finally {
          inFlight--;
          pump();
        }
      };
      const pump = () => {
        if (pumping) return;
        pumping = true;
        // Follow teacher order even if two local scans finish in the opposite order.
        while (!halted && inFlight < this.limit && nextSend < tasks.length) {
          if (results[nextSend]) { nextSend++; continue; }
          const send = ready.get(nextSend);
          if (!send) break;
          ready.delete(nextSend);
          void sendPage(nextSend++, send);
        }
        while (!halted && nextPrepare < tasks.length && preparing + ready.size + inFlight < this.limit) {
          void preparePage(nextPrepare++);
        }
        if (halted) {
          for (const index of ready.keys()) finish(index, 'cancelled', {error:halted});
          ready.clear();
          while (nextPrepare < tasks.length) finish(nextPrepare++, 'cancelled', {error:halted});
        }
        pumping = false;
        if (done === tasks.length) {
          this.wake = null;
          this.haltDispatch = null;
          signal.removeEventListener('abort', abort);
          resolve(results);
        }
      };
      const abort = () => {
        halted = displaySystemMessage('本轮批阅已停止，这页没有发送。');
        pump();
      };
      this.wake = pump;
      this.haltDispatch = reason => {
        halted ||= reason;
        pump();
      };
      signal.addEventListener('abort', abort, {once:true});
      if (signal.aborted) abort();
      else pump();
    });
  }
}
