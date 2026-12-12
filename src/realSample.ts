import type { Task } from './provider-contract';

// Only the two published, anonymized scans have a matching offline AI review.
export const REAL_SAMPLE_HASH = '71607e9cc26759d17a1e4b9510920c6fbe4a98ae3e9a4f7375384b055d357f69';
export const REAL_TASK: Task = {
  title: '父亲与女儿 · 读后续写',
  prompt: '阅读卷面上父亲准备英语试题、女儿 Meghan 拉他看窗外小鸟的短文，根据所给情节续写，使之构成一个完整的故事。续写词数应为 150 左右。两段分别以卷面印刷的 “Unfortunately, she came again soon, with her shoes in hands and preparing for an outing.” 和 “Out of the corner of my eye I could see the little girl sobbing because I didn’t have time for her.” 开头。',
  reviewGuidance: '只批阅学生手写续文，保留原稿的拼写、语法和标点供核对。区分印刷段首、题干上的圈画、已经划掉的字和最终作答。结合原故事核对两段的衔接和人物情感变化，保留有文本依据的不同续写。',
};
