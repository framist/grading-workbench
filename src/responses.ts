import type { Usage } from './types';
import type { LineAnchors } from './lineAnchors';
import { interpretReview } from './interpret.ts';
import { checkSetup, regionOk } from './assistance.ts';
import {
  gradeSchema,
  feedbackSchema,
  feedbackInstructions,
  taskOnlySchema,
  taskOnlyInstructions,
  gradeInstructions,
  setupSchema,
  setupInstructions,
  templateSchema,
  templateInstructions,
} from './protocol.ts';
import { parseTemplateDraft, validateTemplateSource, type TemplateSource } from './templateDraft.ts';
import type { AssistanceRequest, Task, Region, Criterion } from './provider-contract';
export const DEFAULT_MODEL = 'gpt-6.2-sol';
export const PROMPT_VERSION = 'essay-review/v3';
export const EFFORTS = ['medium', 'high'] as const;
export type ReasoningEffort = (typeof EFFORTS)[number];
export const DEFAULT_EFFORT: ReasoningEffort = 'medium';

export function validEffort(value: unknown): value is ReasoningEffort {
  return EFFORTS.some(effort => value === effort);
}

/** Sol's setting applies to all Responses POSTs. Other model IDs keep their provider defaults. */
export function requestEffort(model: string, choice: ReasoningEffort = DEFAULT_EFFORT): ReasoningEffort | null {
  if (model !== DEFAULT_MODEL) return null;
  if (!validEffort(choice)) throw new Error('请选择有效的推理强度。');
  return choice;
}

export function effortLabel(effort: string | null | undefined) {
  if (effort === undefined) return '旧版未记录';
  if (effort === null) return '由模型决定（未发送参数）';
  return effort;
}
export const ENDPOINT = 'https://api.openai.com/v1/responses';
export const SOURCE = 'openai-responses-v2';
export interface Options {
  model?: string;
  reasoningEffort?: ReasoningEffort;
  signal?: AbortSignal;
  fetcher?: typeof fetch;
}
export function validModel(id: string) {
  return /^[a-z0-9][a-z0-9._:-]{0,199}$/i.test(id) && !/^sk-/i.test(id);
}
function checkCredentials(key: string, model: string) {
  if (!key.trim() || /\s/.test(key.trim())) throw new Error('请填写有效的个人项目 Key。');
  if (!validModel(model) || model === key.trim()) throw new Error('请检查模型 ID。');
}
export function isCrop(r: Region) {
  return regionOk(r) && (r.x > 0 || r.y > 0 || r.x2 < 1 || r.y2 < 1);
}
const options: RequestInit = {
  mode: 'cors',
  credentials: 'omit',
  redirect: 'error',
  referrerPolicy: 'no-referrer',
  cache: 'no-store',
};
function timeoutFor(method: 'GET' | 'POST', model: string, effort?: ReasoningEffort) {
  if (method === 'GET') return 10_000;
  return requestEffort(model, effort) === 'high' ? 475_000 : 180_000;
}

async function call(url: string, method: 'GET' | 'POST', key: string, settings: Options, body?: string) {
  const model = settings.model ?? DEFAULT_MODEL;
  checkCredentials(key, model);
  const timeout = AbortSignal.timeout(timeoutFor(method, model, settings.reasoningEffort));
  const signal = settings.signal ? AbortSignal.any([settings.signal, timeout]) : timeout;
  signal.throwIfAborted();
  function checkWaiting() {
    if (settings.signal?.aborted) throw new DOMException('已取消。', 'AbortError');
    if (timeout.aborted) throw new Error(method === 'GET' ? '查询模型信息超时。' :
      '等待响应超时。已发送的请求仍可能计费，请先核对 OpenAI 用量，再决定是否重新授权。');
  }
  let res: Response;
  try {
    res = await (settings.fetcher ?? fetch)(url, {
      ...options,
      method,
      signal,
      headers: {
        Authorization: 'Bearer ' + key.trim(),
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body,
    });
  } catch {
    checkWaiting();
    throw new Error('网络或浏览器跨域限制导致连接失败。');
  }
  // Fetch can resolve at the headers; the same deadline also covers reading the response.
  async function readJSON() {
    const data = await res.json().catch(() => null);
    checkWaiting();
    return data;
  }
  return { res, readJSON };
}
function httpError(status: number, metadata = false) {
  const messages: Record<number, string> = {
    400: '请求格式或模型参数不兼容。',
    401: 'Key 无效或已失效。',
    403: metadata ? '缺少模型元数据权限。限权 Key 仍可尝试已获授权的批阅。' : '项目权限不足。',
    404: metadata ? '模型不可见或 ID 有误；此检查无法判断 Responses 权限。' : '当前项目找不到指定模型。',
    429: '达到频率或额度限制，请稍后重试。',
  };
  return new Error('OpenAI HTTP ' + status + ' · ' + (messages[status] ?? '服务暂时不可用。'));
}
export async function testConnection(key: string, settings: Options) {
  const model = settings.model ?? DEFAULT_MODEL;
  const {res, readJSON} = await call(
    'https://api.openai.com/v1/models/' + encodeURIComponent(model),
    'GET',
    key,
    settings,
  );
  if (!res.ok) throw httpError(res.status, true);
  const meta: unknown = await readJSON();
  if (!meta || typeof meta !== 'object' || !('id' in meta) || meta.id !== model)
    throw new Error('返回的模型信息不匹配，请核对模型 ID。');
  return 'API 可连接，当前模型可见；尚未验证批阅能力或余额。推理强度需在实际请求中确认。';
}
type Content =
  | { type: 'input_text'; text: string }
  | { type: 'input_image'; image_url: string; detail: 'high' };
interface Envelope {
  status?: string;
  incomplete_details?: { reason?: string };
  model?: string;
  output?: { type: string; role: string; content?: { type: string; text?: string }[] }[];
  usage?: { input_tokens?: number; output_tokens?: number };
}
export class ReviewResponseError extends Error {
  usage: Usage | null;
  constructor(message: string, usage: Usage | null) {
    super(message);
    this.usage = usage;
  }
}
function usageOf(data: Envelope | null): Usage | null {
  const input = data?.usage?.input_tokens,
    output = data?.usage?.output_tokens;
  return typeof input === 'number' &&
    Number.isSafeInteger(input) &&
    input >= 0 &&
    typeof output === 'number' &&
    Number.isSafeInteger(output) &&
    output >= 0
    ? { input, output }
    : null;
}
async function request(
  key: string,
  name: string,
  schema: typeof gradeSchema,
  instructions: string,
  content: Content[],
  settings: Options,
) {
  const model = settings.model ?? DEFAULT_MODEL;
  const signal = settings.signal;
  const reasoningEffort = requestEffort(model, settings.reasoningEffort);
  const body = JSON.stringify({
    model,
    store: false,
    service_tier: 'default',
    ...(reasoningEffort ? { reasoning: { effort: reasoningEffort } } : {}),
    max_output_tokens: 6500,
    instructions,
    input: [{ role: 'user', content }],
    text: { format: { type: 'json_schema', name, strict: true, schema } },
  });
  const {res, readJSON} = await call(ENDPOINT, 'POST', key, settings, body);
  if (!res.ok) {
    if (res.status === 400 && reasoningEffort) {
      const detail = await readJSON();
      if (detail?.error?.param === 'reasoning.effort' || detail?.error?.param === 'reasoning')
        throw new Error('OpenAI HTTP 400 · 模型拒绝了本次推理强度 ' + reasoningEffort + '。请核对模型与强度后再授权。');
    }
    throw httpError(res.status);
  }
  const data: Envelope | null = await readJSON();
  if (!data) throw new Error('服务返回了无效响应。');
  signal?.throwIfAborted();
  const usage = usageOf(data);
  if (data?.status === 'incomplete' && data.incomplete_details?.reason === 'max_output_tokens')
    throw new ReviewResponseError('输出已达到 token 上限，未获得完整结果。请核对本轮用量与推理强度。', usage);
  if (data?.status !== 'completed' || !Array.isArray(data.output))
    throw new ReviewResponseError('响应未完成，请检查此次用量。', usage);
  const spans = data.output
    .filter((m) => m?.type === 'message' && m.role === 'assistant')
    .flatMap((m) => m.content ?? []);
  if (spans.some((s) => s.type === 'refusal'))
    throw new ReviewResponseError('模型未能给出建议。', usage);
  let value: unknown;
  try {
    value = JSON.parse(
      spans
        .filter((s) => s.type === 'output_text')
        .map((s) => s.text)
        .join(''),
    );
  } catch {
    throw new ReviewResponseError('模型返回的结构化结果不完整。', usage);
  }
  return {
    value,
    usage,
    requestedModel: model,
    reasoningEffort,
    model:
      typeof data.model === 'string' && validModel(data.model) && data.model !== key.trim()
        ? data.model
        : model,
  };
}
/** This whitelist is the complete geometry visible to the provider, in crop coordinates. */
export function wireAnchors(anchors: LineAnchors) {
  const edges = (r: Region) => [r.x, r.y, r.x2, r.y2];
  return anchors.lines.map(line => ({
    id: line.id, box: edges(line.box), words: line.words.map(edges),
  }));
}

export async function gradeCrop(
  key: string,
  req: AssistanceRequest,
  image: string,
  settings: Options = {},
) {
  if (!req.setup.confirmed || !isCrop(req.setup.region) || !image.startsWith('data:image/jpeg;base64,'))
    throw new Error('请先确认题目、作答裁片与费用。');
  const scoring = req.setup.scoringEnabled !== false;
  const { value, usage, model, requestedModel, reasoningEffort } = await request(
    key,
    scoring ? 'essay_review' : 'essay_feedback',
    scoring ? gradeSchema : feedbackSchema,
    scoring ? gradeInstructions : feedbackInstructions,
    [
      {
        type: 'input_text',
        text: JSON.stringify(
          {
            task: req.setup.task,
            ...(scoring ? { rubric: req.setup.rubric, maximum: req.maxScore } : {}),
            ...(req.lineAnchors ? { lineAnchors: wireAnchors(req.lineAnchors) } : {}),
          },
        ),
      },
      { type: 'input_image', image_url: image, detail: 'high' },
    ],
    settings,
  );
  try {
    return {
      ...interpretReview(req, value, usage),
      model,
      requestedModel,
      reasoningEffort,
    };
  } catch (e) {
    throw new ReviewResponseError(e instanceof Error ? e.message : '模型建议未通过校验。', usage);
  }
}
export async function draftRubric(key: string, task: Task, max: number, settings: Options = {}) {
  if (
    !Number.isInteger(max) ||
    max < 1 ||
    max > 150 ||
    task.title.length > 120 ||
    task.prompt.length > 4000 ||
    !task.prompt.trim()
  )
    throw new Error('请先提供题干与有效满分。');
  const { value, usage, model, requestedModel, reasoningEffort } = await request(
    key,
    'task_draft',
    setupSchema,
    setupInstructions,
    [{ type: 'input_text', text: JSON.stringify({ teacherExam: task, maximum: max }) }],
    settings,
  );
  const v = value as { title: string; prompt: string; criteria: Criterion[] } | null;
  if (!v || !Array.isArray(v.criteria) || v.criteria.length > 10)
    throw new Error('模型评分细则格式无效。');
  const setup = {
    task: { title: v.title, prompt: v.prompt },
    rubric: v.criteria.map((c, i) => ({
      id: 'axis-' + (i + 1),
      label: c.label,
      weight: c.weight,
      guidance: c.guidance,
    })),
    region: { x: 0, y: 0, x2: 1, y2: 1 },
  };
  return { setup: checkSetup(setup, max), usage, model, requestedModel, reasoningEffort };
}

function boxCoordinates(r: Region | null) {
  return r ? { x: r.x, y: r.y, x2: r.x2, y2: r.y2 } : null;
}

/** Only receives the approved source displayed in the drafting dialog. */
export async function draftTemplate(key: string, source: TemplateSource, settings: Options = {}) {
  validateTemplateSource(source);
  const consented: TemplateSource = {
    scoringEnabled: source.scoringEnabled,
    materials: source.materials,
    crop: source.crop && { region: boxCoordinates(source.crop.region)!, image: source.crop.image },
    answerRegion: boxCoordinates(source.answerRegion),
  };
  const text = JSON.stringify({
    materials: consented.materials,
    promptRegion: consented.crop?.region ?? null,
    answerCandidate: consented.answerRegion ? { id: 'local', region: consented.answerRegion } : null,
  });
  const content: Content[] = [{ type: 'input_text', text }];
  if (consented.crop)
    content.push({ type: 'input_image', image_url: consented.crop.image, detail: 'high' });
  const scoring = source.scoringEnabled !== false;
  const { value, usage, model, requestedModel, reasoningEffort } = await request(
    key,
    scoring ? 'batch_template_draft' : 'batch_task_only',
    scoring ? templateSchema : taskOnlySchema,
    scoring ? templateInstructions : taskOnlyInstructions,
    content,
    settings,
  );
  try {
    return { draft: parseTemplateDraft(value, consented), usage, model, requestedModel, reasoningEffort };
  } catch (e) {
    throw new ReviewResponseError(e instanceof Error ? e.message : '草案未通过校验，请重试。', usage);
  }
}
