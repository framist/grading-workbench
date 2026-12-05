import { t } from './i18n.ts';
import type { ProofLayout } from './provider-contract';
export type { ProofLayout } from './provider-contract';

const storageKey = 'grading-workbench.proof-layout';

export function normalizeProofLayout(value: unknown): ProofLayout {
  return value === 'frontend' ? 'frontend' : 'ai';
}

export function readProofLayout(): ProofLayout {
  try { return normalizeProofLayout(localStorage.getItem(storageKey)); }
  catch { return 'ai'; }
}

export function writeProofLayout(value: ProofLayout) {
  try { localStorage.setItem(storageKey, value); }
  catch { /* The selection still applies in this tab when storage is unavailable. */ }
}

export function proofLayoutLabel(layout: ProofLayout) {
  return layout === 'ai' ? t('由 AI 指定位置和字号', 'Use AI position and size') : t('就近自动排版', 'Fit near the word');
}
