import { useEffect, useRef, useState } from 'react';
import {
  readCreditSession, signInWithCode, signOutOfCredits, SiteCreditError, type CreditBalance, type CreditStatus,
} from './siteCredits.ts';

interface CreditState {
  status: CreditStatus;
  balance: CreditBalance | null;
}

export interface CreditActions extends CreditState {
  refresh(): Promise<void>;
  signIn(code: string, savePreferences?: () => Promise<void>): Promise<void>;
  signOut(): Promise<void>;
}

export function useSiteCredits() {
  const [state, setState] = useState<CreditState>({ status: 'checking', balance: null });
  const [imported, setImported] = useState<CreditBalance | null>(null);
  const current = useRef(state);
  const live = useRef(false);
  const version = useRef(0);
  const reading = useRef<number | null>(null);
  const refreshQueued = useRef(false);
  const changing = useRef(false);
  const pending = useRef(0);
  const watchUntil = useRef(0);

  function update(next: CreditState) {
    current.current = next;
    setState(next);
  }

  async function refresh() {
    if (!live.current || changing.current) return;
    if (reading.current !== null) {
      refreshQueued.current = true;
      return;
    }
    const read = ++version.current;
    reading.current = read;
    try {
      const balance = await readCreditSession();
      if (!live.current || read !== version.current) return;
      if (balance !== undefined) update({ status: 'available', balance });
      else if (current.current.status === 'available') return;
      else update({ status: 'unavailable', balance: null });
    } catch {
      if (live.current && read === version.current && current.current.status !== 'available')
        update({ status: 'error', balance: null });
    } finally {
      if (reading.current === read) {
        reading.current = null;
        if (refreshQueued.current) {
          refreshQueued.current = false;
          void refresh();
        }
      }
    }
  }

  useEffect(() => {
    live.current = true;
    void refresh();
    function onFocus() {
      if (current.current.status !== 'unavailable') void refresh();
    }
    const timer = window.setInterval(() => {
      const balance = current.current.balance;
      if (balance && (pending.current > 0 || balance.reservedNanoUsd > 0 || Date.now() < watchUntil.current))
        void refresh();
    }, 2_000);
    window.addEventListener('focus', onFocus);
    return () => {
      live.current = false;
      version.current++;
      reading.current = null;
      refreshQueued.current = false;
      window.removeEventListener('focus', onFocus);
      window.clearInterval(timer);
    };
  }, []);

  async function changeSession(change: () => Promise<CreditBalance | null>, savePreferences?: () => Promise<void>) {
    if (changing.current) throw new SiteCreditError('request_busy');
    changing.current = true;
    version.current++;
    try {
      const balance = await change();
      if (live.current) {
        update({ status: 'available', balance });
        await savePreferences?.();
        setImported(balance);
      }
    } finally {
      changing.current = false;
    }
  }

  const actions: CreditActions = {
    ...state,
    refresh,
    signIn: (code, savePreferences) => changeSession(() => signInWithCode(code), savePreferences),
    signOut: () => changeSession(async () => {
      await signOutOfCredits();
      return null;
    }),
  };

  function assertCanSend(cardId: string) {
    const balance = current.current.balance;
    if (changing.current || balance?.cardId !== cardId) throw new SiteCreditError('login_required');
    if (balance.availableNanoUsd === 0) throw new SiteCreditError('insufficient_balance');
  }

  function trackRequest(signal?: AbortSignal) {
    pending.current++;
    return () => {
      pending.current--;
      if (signal?.aborted) watchUntil.current = Date.now() + 45_000;
      void refresh();
    };
  }

  return { actions, assertCanSend, trackRequest, imported, setImported };
}
