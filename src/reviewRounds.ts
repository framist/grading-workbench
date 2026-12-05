export const MAX_REVIEW_ROUNDS = 3;
const storageKey = 'grading-workbench.review-rounds';

export function readReviewRounds(): number {
  try {
    const saved = localStorage.getItem(storageKey);
    if (saved !== null && /^[0-3]$/.test(saved)) return Number(saved);
  } catch { /* Use the default if browser storage is unavailable. */ }
  return 1;
}

export function writeReviewRounds(value: number) {
  try { localStorage.setItem(storageKey,String(value)); }
  catch { /* The preference still applies in the current tab. */ }
}
