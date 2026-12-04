import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newBatch } from '../src/model.ts';
import { assistedNew, DEMO_REGION, DEMO_TASK } from '../src/assistance.ts';
import { draftTemplate, ENDPOINT, ReviewResponseError } from '../src/responses.ts';
import { templateInstructions, TEMPLATE_PROMPT_VERSION } from '../src/protocol.ts';
import {
  chooseTemplatePage,
  fixedTemplateDraft,
  isPromptCrop,
  localTemplatePlan,
  parseTemplateDraft,
  representativePageIndices,
  validateTemplateSource,
} from '../src/templateDraft.ts';

const frame = { x: 0.1, y: 0.45, x2: 0.9, y2: 0.9 };
const promptFrame = { x: 0.1, y: 0.12, x2: 0.9, y2: 0.32 };
const prompt = 'Describe a garden.';
const materials = prompt + '\n满分25分';
const image = 'data:image/jpeg;base64,VEVTVA==';
const source = { crop: { image, region: promptFrame }, materials, answerRegion: frame };
const good = {
  title: 'The school garden',
  prompt,
  maximum: 25,
  maximumEvidence: '满分25分',
  criteria: [{ label: '任务完成', weight: 25, guidance: '写出具体观察。' }],
  answerRegionCandidate: 'local',
  uncertainties: [],
};
const dimensions = { width: 595, height: 842, rotate: 0, printSafe: true };
const batch = assistedNew(
  newBatch('opaque-document-id', 'private-file.pdf', 'upload', Array(7).fill(dimensions)),
);
const scan = {
  width: 400,
  height: 550,
  quality: 'ok',
  rotationHint: 'none',
  inkCoverage: 0.1,
  proposedRegion: frame,
};
const reply = (value = good) =>
  Response.json({
    status: 'completed',
    model: 'returned-model-version',
    usage: { input_tokens: 234, output_tokens: 56 },
    output: [
      {
        type: 'message',
        role: 'assistant',
        content: [{ type: 'output_text', text: JSON.stringify(value) }],
      },
    ],
  });

test('fixed source templates can be edited independently; real sheet has no invented maximum', () => {
  const demo = fixedTemplateDraft('demo');
  assert.equal(demo.prompt, DEMO_TASK.prompt);
  assert.deepEqual(demo.answerRegion, DEMO_REGION);
  assert.equal(
    demo.criteria.reduce((n, c) => n + c.weight, 0),
    demo.maximum,
  );
  demo.criteria[0].weight = 123;
  assert.notEqual(fixedTemplateDraft('demo').criteria[0].weight, 123);
  const photo = fixedTemplateDraft('photo');
  assert.match(photo.prompt, /续写/);
  assert.equal(photo.maximum, null);
  assert.deepEqual(photo.criteria, []);
  assert.equal(fixedTemplateDraft('upload'), null);
});

test('representative page and independent prompt/answer hints stay local, including blank and rotated pages', () => {
  const mixed = structuredClone(batch);
  mixed.pages[0].angle = 90;
  const indices = representativePageIndices(mixed, 1);
  assert.ok(indices.includes(1) && indices.length <= 3 && new Set(indices).size === indices.length);
  const samples = [
    { index: 0, scan },
    { index: 1, scan: { ...scan, quality: 'poor', inkCoverage: 0 } },
    { index: 4, scan },
  ];
  assert.equal(chooseTemplatePage(mixed, samples), 4);
  const plan = localTemplatePlan(mixed, 4, scan);
  assert.equal(plan.blank, false);
  assert.ok(isPromptCrop(plan.promptRegion));
  assert.ok(plan.promptRegion.y2 < plan.answerRegion.y);
  assert.deepEqual(plan.answerRegion, frame);
  assert.match(localTemplatePlan(mixed, 0, scan).warnings.join(''), /方向/);
  assert.equal(localTemplatePlan(mixed, 1, samples[1].scan).blank, true);
  assert.match(localTemplatePlan(mixed, 1, samples[1].scan).warnings.join(''), /第 2 页.*空白/);
  assert.throws(() => localTemplatePlan(mixed, -1), /选页/);
});

test('source requires approved text or a bounded prompt JPEG; invalid geometry never reaches transport', async () => {
  for (const region of [
    { x: 0, y: 0, x2: 1, y2: 1 },
    { ...promptFrame, x: -1 },
    { ...promptFrame, x2: 0.09 },
    { ...promptFrame, y2: NaN },
    { ...promptFrame, y2: 0.121 },
  ]) {
    assert.equal(isPromptCrop(region), false);
    await assert.rejects(
      draftTemplate(
        'mock',
        { ...source, crop: { image, region } },
        {
          fetcher: async () => assert.fail('invalid input reached transport'),
        },
      ),
      /缩小题干框/,
    );
  }
  assert.throws(
    () => validateTemplateSource({ materials: ' ', crop: null, answerRegion: null }),
    /题干裁片或/,
  );
  assert.throws(
    () =>
      validateTemplateSource({
        ...source,
        crop: { region: promptFrame, image: 'https://elsewhere/img.jpg' },
      }),
    /裁片/,
  );
  assert.throws(
    () => validateTemplateSource({ ...source, answerRegion: { x: 0, y: 0, x2: 1, y2: 1 } }),
    /整页/,
  );
  assert.doesNotThrow(() => validateTemplateSource({ materials, crop: null, answerRegion: null }));
  assert.doesNotThrow(() =>
    validateTemplateSource({ materials: '', crop: source.crop, answerRegion: null }),
  );
});

test('approved prompt preview is the exact image sent; only approved materials and numeric geometry are serialized', async () => {
  const extra = {
    crop: { image, region: { ...promptFrame, id: 'private-crop-id' }, fileName: 'private.pdf' },
    answerRegion: { ...frame, student: 'private-person' },
    materials,
    id: 'private-attempt',
    blob: 'private-document',
    answerImage: 'private-work',
  };
  let calls = 0;
  const result = await draftTemplate('mock-only', extra, {
    model: 'requested-model',
    fetcher: async (url, options) => {
      calls++;
      assert.equal(url, ENDPOINT);
      assert.equal(options.method, 'POST');
      assert.equal(options.redirect, 'error');
      assert.equal(options.credentials, 'omit');
      const body = JSON.parse(options.body);
      assert.equal(body.model, 'requested-model');
      assert.equal(body.store, false);
      assert.equal(body.text.format.name, 'batch_template_draft');
      assert.equal(body.text.format.strict, true);
      assert.equal(body.instructions, templateInstructions);
      const content = body.input[0].content;
      assert.deepEqual(JSON.parse(content[0].text), {
        materials,
        promptRegion: promptFrame,
        answerCandidate: { id: 'local', region: frame },
      });
      assert.deepEqual(content.slice(1), [{ type: 'input_image', image_url: image, detail: 'high' }]);
      assert.doesNotMatch(options.body, /private-|private\.pdf|mock-only/);
      extra.answerRegion.x = 0.3;
      return reply();
    },
  });
  assert.equal(calls, 1);
  assert.equal(result.requestedModel, 'requested-model');
  assert.equal(result.model, 'returned-model-version');
  assert.deepEqual(result.usage, { input: 234, output: 56 });
  assert.equal(result.draft.answerRegion.x, frame.x);
  assert.equal(result.draft.maximum, 25);
  assert.equal(result.draft.criteria[0].weight, 25);
  assert.ok(TEMPLATE_PROMPT_VERSION);
});

test('material-only requests contain no image and reject invented source text or score evidence', async () => {
  const textOnly = { crop: null, answerRegion: null, materials };
  const data = { ...good, answerRegionCandidate: null };
  const result = await draftTemplate('mock-only', textOnly, {
    fetcher: async (url, options) => {
      assert.equal(url, ENDPOINT);
      const content = JSON.parse(options.body).input[0].content;
      assert.deepEqual(
        content.map((c) => c.type),
        ['input_text'],
      );
      return reply(data);
    },
  });
  assert.equal(result.draft.maximum, 25);
  assert.equal(result.draft.prompt, prompt);
  const invented = parseTemplateDraft(
    { ...data, prompt: 'Write a different essay.', maximumEvidence: '25 points' },
    textOnly,
  );
  assert.equal(invented.prompt, '');
  assert.equal(invented.maximum, null);
  assert.deepEqual(invented.criteria, []);
});

test('ambiguous or missing totals, non-evidence and word counts remain pending; unambiguous integers normalize', () => {
  for (const [maximum, maximumEvidence] of [
    [null, ''],
    [25, ''],
    [25, '满分20–25分'],
    [150, 'maximum 150 words'],
    [25, '25分钟'],
    ['20/25', '满分25分'],
    [25.5, '满分25.5分'],
    [250, '满分250分'],
    [25, '-25分'],
  ]) {
    const draft = parseTemplateDraft({ ...good, maximum, maximumEvidence }, source);
    assert.equal(draft.maximum, null);
    assert.deepEqual(draft.criteria, []);
    assert.match(draft.uncertainties.join(''), /满分待补/);
  }
  const confused = parseTemplateDraft(good, { ...source, materials: '满分25分或30分，请核实。' });
  assert.equal(confused.maximum, null);
  const normalized = parseTemplateDraft(
    {
      ...good,
      maximum: '２５.０分',
      maximumEvidence: '满分２５分',
      criteria: [{ ...good.criteria[0], weight: '25 points' }],
    },
    source,
  );
  assert.equal(normalized.maximum, 25);
  assert.equal(normalized.criteria[0].weight, 25);
  const missing = parseTemplateDraft(
    { ...good, prompt: '', maximum: null, maximumEvidence: '' },
    source,
  );
  assert.equal(missing.prompt, '');
  assert.match(missing.uncertainties.join(''), /题干待补/);
  assert.deepEqual(missing.criteria, []);
});

test('a printed blank score field retains the quoted evidence, all four weights and unresolved prompt details', () => {
  const criteria = [6, 7, 4, 8].map((weight, i) => ({
    label: '分项' + (i + 1), weight, guidance: '核对对应要求。',
  }));
  for (const quote of ['得分 / 25', '得分　／　２５']) {
    const result = parseTemplateDraft(
      { ...good, maximumEvidence: quote, criteria, uncertainties: ['两段首句待补。'] },
      { ...source, materials: '' },
    );
    assert.equal(result.maximum, 25);
    assert.equal(result.maximumEvidence, quote);
    assert.deepEqual(result.criteria.map((row) => row.weight), [6, 7, 4, 8]);
    assert.deepEqual(result.uncertainties, ['两段首句待补。']);
  }
  assert.throws(() => parseTemplateDraft(
    { ...good, maximumEvidence: '得分 / 25', criteria: criteria.slice(1) }, source,
  ), /合计与满分不一致/);
});

test('a slash denominator needs a complete blank score field and consistent source evidence', () => {
  for (const [quote, maximum = 25] of [
    ['/ 25'], ['得分 25 / 25 分'], ['25/25分'], ['得分 / 25 / 25'], ['得分 / 25%'],
    ['得分 / 2026', 2026], ['得分 / −25'], ['得分 / 0', 0], ['得分 / 151', 151],
    ['得分 / 20–25分'], ['分项得分 / 25分'], ['得分 / 25（每小题）'], ['得分 / 250'],
  ]) {
    assert.equal(parseTemplateDraft({ ...good, maximum, maximumEvidence: quote }, source).maximum, null, quote);
  }
  const field = { ...good, maximumEvidence: '得分 / 25' };
  for (const text of ['得分 / 250', '分项得分 / 25', '得分 / 25%', '得分 / 25–30', '得分 / 25\n满分30分']) {
    const textOnly = { ...source, crop: null, materials: prompt + '\n' + text };
    assert.equal(parseTemplateDraft(field, textOnly).maximum, null, text);
  }
  assert.equal(parseTemplateDraft(field, { ...source, materials: '得分 / 25；得分 / 30' }).maximum, null);
  assert.equal(parseTemplateDraft(good, { ...source, materials: '得分 / 30' }).maximum, null);
  assert.equal(parseTemplateDraft(field, { ...source, crop: null, materials: prompt + '\n得分　／　２５' }).maximum, 25);
});

test('draft rubric totals, duplicate dimensions and proposed origins are validated before display', async () => {
  for (const change of [
    { criteria: [{ ...good.criteria[0], weight: 19 }] },
    {
      criteria: [
        { ...good.criteria[0], weight: 10 },
        { ...good.criteria[0], weight: 15 },
      ],
    },
    { criteria: [{ ...good.criteria[0], weight: 25.5 }] },
    { answerRegionCandidate: { ...frame, y: -2 } },
    { answerRegionCandidate: 'nonexistent' },
    { uncertainties: [5] },
  ]) {
    await assert.rejects(
      draftTemplate('mock', source, { fetcher: async () => reply({ ...good, ...change }) }),
      (error) => error instanceof ReviewResponseError && error.usage.input === 234,
    );
  }
});

test('cancellation discards a late transport result even when a mock ignores its abort signal', async () => {
  const controller = new AbortController();
  let finish;
  const waiting = new Promise((resolve) => {
    finish = resolve;
  });
  const request = draftTemplate('mock', source, {
    signal: controller.signal,
    fetcher: async () => {
      await waiting;
      return reply();
    },
  });
  controller.abort();
  finish();
  await assert.rejects(request, { name: 'AbortError' });
});

test('request provenance uses the model actually sent even if the caller subsequently changes preferences', async () => {
  const settings = {
    model: 'selected-at-send',
    fetcher: async (_url, options) => {
      assert.equal(JSON.parse(options.body).model, 'selected-at-send');
      settings.model = 'changed-during-request';
      return reply();
    },
  };
  const result = await draftTemplate('mock-only', source, settings);
  assert.equal(result.requestedModel, 'selected-at-send');
  assert.equal(result.model, 'returned-model-version');
});

test('a task-only draft needs no maximum and ignores unsolicited scoring fields', async () => {
  const result = await draftTemplate('unit-only', { ...source, scoringEnabled: false }, {
    fetcher: async (_, init) => {
      const body = JSON.parse(init.body);
      assert.equal(body.text.format.name, 'batch_task_only');
      for (const field of ['maximum', 'maximumEvidence', 'criteria']) {
        assert.ok(!Object.hasOwn(body.text.format.schema.properties, field));
      }
      return reply({ ...good, maximum: 100, criteria: 'not part of the feedback contract' });
    },
  });
  assert.equal(result.draft.maximum, null);
  assert.deepEqual(result.draft.criteria, []);
  assert.deepEqual(result.draft.uncertainties, []);
  assert.equal(result.draft.prompt, prompt);
});

test('template and task-only drafts record the reasoning setting used on each wire request', async () => {
  for (const scoringEnabled of [true,false]) {
    const settings = {
      reasoningEffort:'high',
      fetcher: async (_,init) => {
        const payload=JSON.parse(init.body);
        assert.equal(payload.text.format.name,scoringEnabled ? 'batch_template_draft' : 'batch_task_only');
        assert.deepEqual(payload.reasoning,{effort:'high'});
        settings.reasoningEffort='medium';
        return reply();
      },
    };
    const result = await draftTemplate('unit-only',{...source,scoringEnabled},settings);
    assert.equal(result.reasoningEffort,'high');
    assert.equal(result.requestedModel,'gpt-6.2-sol');
  }
});
