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
  return layout === 'ai' ? t('AI 排版（位置和字号）', 'AI layout (position and font size)') : t('前端排版', 'Local layout');
}
