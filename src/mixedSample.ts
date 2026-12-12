import type { Criterion, Task } from './provider-contract';
import type { Locale } from './i18n';

export const MIXED_SAMPLE_HASH = '9000c1a2662735018b5c140e275fec3fae76e29564aa84aaca0195f91d16fc0b';

export const MIXED_TASK: Task = {
  title: '高中五科综合练习',
  prompt: '每页一道高中非选择题，科目和题目可以不同。范围包括数学的椭圆与直线、语文《渡口的灯》、物理的滑块与组合轨道、历史的晚清新式教育、地理的城镇化与流域水文。依据本页题干、材料和图表，分别批阅答题区内第（1）、（2）、（3）问。',
  reviewGuidance: '每问独立给分，反馈指出对应的小问。数学和物理保留原式、分数线的含义、上下标和单位。列式能说明过程即可，不要求逐步写文字说明。区分关键步骤、运算和结论，指出第一处错误，沿用错误结果的正确步骤仍可得分。语文结合语境接受有文本依据的不同解读。历史区分材料信息与所学史实。地理核对图表的时刻、单位及因果关系。缺答可在总评中提示，不要把印刷设问当成学生作答。看不清的内容交给教师核对。',
};

export const MIXED_CRITERIA: Criterion[] = [1, 2, 3].map(part => ({
  id: `part${part}`,
  label: `第（${part}）问`,
  weight: 4,
  guidance: `只评第（${part}）问。按本问要求，依据正确的计算步骤或材料分析要点给分，核对结论是否完整。写明得分依据和扣分原因，未作答得零分。`,
}));

// The previous paper and its 25-point rubric remain paired with saved copies.
export const RIVER_SAMPLE_HASH = 'fe2905e5be91e03f857045b2a6355d8ffe06e080aeff07ecebcff50134dd6169';
export const RIVER_TASK: Task = {
  title: '河岸调查 · 五科练习',
  prompt: '每页一题，允许各页的科目和题目不同。只批阅本页印刷题目下的学生作答，依据本页的题干、材料和图表判断。范围为数学《河畔苗圃》、语文《渡口的灯》、物理《沿岸巡检车》、历史《一座桥与两处集市》、地理《雨水去了哪里》。',
  reviewGuidance: '先核对本页题目。数学检查实际条件与最值，语文从文本细节解释人物和表达效果，物理核对图像、过程与单位，历史辨别史料能支持的结论，地理结合数据说明机制与措施。认可有依据的不同解法或解读。指出首个错误及其影响，同一错误引起的后续结果不重复扣分。题目看不清时留给教师核对。',
};

export function generalCriteria(locale: Locale): Criterion[] {
  const text = (zh: string, en: string) => locale === 'en' ? en : zh;
  return [
    {
      id: 'requirements', weight: 5, label: text('审题与条件', 'Requirements'),
      guidance: text('明确设问，提取与作答有关的材料、数据和限制条件。',
        'Identify what is asked and the relevant sources, data and constraints.'),
    },
    {
      id: 'reasoning', weight: 10, label: text('方法与论证', 'Reasoning'),
      guidance: text('方法适用，推理有依据。计算题看建模和关键步骤，材料题看证据能否支持观点。给正确的中间步骤保留相应分值。',
        'Check the model and key steps in calculations or the evidence supporting a claim. Give credit for correct intermediate steps.'),
    },
    {
      id: 'conclusion', weight: 7, label: text('结论与回应', 'Conclusion'),
      guidance: text('结论符合条件，覆盖设问。区分独立错误与沿用前一步结果，接受等价答案。',
        'Check the conclusion against all conditions and questions. Accept equivalent answers and distinguish new errors from those carried forward.'),
    },
    {
      id: 'clarity', weight: 3, label: text('表达与规范', 'Clarity'),
      guidance: text('表述可理解，符号和单位符合学科习惯。只评价与本题有关的表达。',
        'Check clarity, notation and units as appropriate for this subject and question.'),
    },
  ];
}

// The published paper keeps its original rubric regardless of interface language.
export const GENERAL_CRITERIA = generalCriteria('zh');

export function mixedTemplate(batchId?: string) {
  if (batchId === MIXED_SAMPLE_HASH) return { task: MIXED_TASK, rubric: MIXED_CRITERIA };
  if (batchId === RIVER_SAMPLE_HASH) return { task: RIVER_TASK, rubric: GENERAL_CRITERIA };
}
