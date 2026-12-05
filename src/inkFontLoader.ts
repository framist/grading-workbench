import { t } from './i18n.ts';
import { INK_FACE, KAI_FACE } from './inkLayout.ts';
import letters from './fonts/kalam-latin.woff2?inline';
import digits from './fonts/kalam-score.woff2?inline';
import './workbench-kai.css';

let latin: Promise<void> | undefined;
let chinese: Promise<void> | undefined;
let latinReady = false, chineseReady = false;

export function hasChineseInk(marks: readonly {label: string; excerpt?: string}[]) {
  return marks.some(mark => /[\u3000-\u303f\u3400-\u9fff\uf900-\ufaff\uff00-\uffef]/u.test(mark.label + (mark.excerpt ?? '')));
}

export function inkFontReady(needsChinese: boolean) {
  return latinReady && (!needsChinese || chineseReady);
}

export function ensureInkFont(needsChinese = false): Promise<void> {
  // The English proofing face and score digits are embedded in the application.
  latin ??= Promise.all([
    new FontFace(INK_FACE, `url("${letters}") format("woff2")`, {weight:'400'}).load(),
    new FontFace(INK_FACE, `url("${digits}") format("woff2")`, {weight:'700'}).load(),
  ]).then(faces => {
    for (const face of faces) document.fonts.add(face);
    latinReady = true;
  }).catch(() => {
    latin = undefined;
    throw new Error(t('手写字体加载失败，请重试。', 'The handwriting font could not be loaded. Please retry.'));
  });
  if (!needsChinese) return latin;
  // Canvas and headings share the same locally bundled Han face. If it is unavailable,
  // retain the device fallback consistently for the screen and PDF in this tab.
  chinese ??= document.fonts.load(`16px "${KAI_FACE}"`, '核')
    .catch(() => {})
    .then(() => { chineseReady = true; });
  return Promise.all([latin,chinese]).then(() => {});
}
