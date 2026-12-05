import { useSyncExternalStore } from 'react';
import { englishMessages } from './systemMessages.ts';

export type Locale = 'zh' | 'en';
const storageKey = 'grading-workbench.language';
const subscribers = new Set<() => void>();
let current: Locale = 'zh';
try {
  if (typeof localStorage !== 'undefined' && localStorage.getItem(storageKey) === 'en') current = 'en';
} catch { /* The preference still works for this tab if browser storage is unavailable. */ }

export const getLocale = (): Locale => current;
export const t = (chinese: string, english: string) => current === 'en' ? english : chinese;

/** Applies only to the application's static instructions, never to the supplied prompt or transcript. */
export function instructionsForLanguage(instructions: string, language: Locale = current) {
  if (language === 'zh') return instructions;
  return instructions.replace(/\bChinese\b/g, 'English') +
    ' Write teacher-facing feedback, summaries and uncertainty notes in English. Preserve original quotations, transcriptions, evidence and criterion IDs in their source language.';
}

function updatePage() {
  if (typeof document === 'undefined' || !document.documentElement) return;
  document.documentElement.lang = t('zh-CN', 'en');
  document.title = t('批阅台 · 英语作文', 'Writing Review Workbench');
}
updatePage();

export function setLocale(locale: Locale) {
  try { localStorage.setItem(storageKey, locale); } catch { /* Session-only language choice. */ }
  if (current === locale) return;
  current = locale;
  updatePage();
  subscribers.forEach(notify => notify());
}
function subscribe(notify: () => void) {
  subscribers.add(notify);
  return () => { subscribers.delete(notify); };
}
export const useLocale = () => useSyncExternalStore(subscribe, getLocale, () => 'zh' as const);

/** Only pass messages produced by the application. User and model text is always displayed verbatim. */
const chineseMessages = new Map(Object.entries(englishMessages).map(([zh, en]) => [en, zh]));
export function displaySystemMessage(message: string): string {
  if (current === 'en') return Object.hasOwn(englishMessages, message) ? englishMessages[message] : message;
  return chineseMessages.get(message) ?? message;
}
