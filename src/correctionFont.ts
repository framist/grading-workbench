export interface CorrectionFontRange { min: number; max: number }
export const MIN_CORRECTION_PT = 6;
export const MAX_CORRECTION_PT = 36;
export const DEFAULT_CORRECTION_RANGE: CorrectionFontRange = {min: 8, max: 18};
const key = 'grading-workbench.correction-font-range';

export function validCorrectionSize(n: unknown): n is number {
  return typeof n === 'number' && Number.isFinite(n) && n >= MIN_CORRECTION_PT && n <= MAX_CORRECTION_PT;
}

export function readCorrectionFontRange(): CorrectionFontRange {
  try {
    const range = JSON.parse(localStorage.getItem(key) ?? 'null');
    if (range && validCorrectionSize(range.min) && validCorrectionSize(range.max) &&
        Number.isInteger(range.min) && Number.isInteger(range.max) && range.min <= range.max)
      return {min: range.min, max: range.max};
  } catch { /* Use defaults if browser preferences are unavailable. */ }
  return DEFAULT_CORRECTION_RANGE;
}

export function saveCorrectionFontRange(range: CorrectionFontRange) {
  try { localStorage.setItem(key, JSON.stringify(range)); }
  catch { /* Keep the current tab's selection. */ }
}
