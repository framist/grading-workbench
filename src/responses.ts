import { instructionsForLanguage, t, type Locale } from './i18n.ts';
import { responseInput, responseUsage, type Usage } from './billing.ts';
import { readResponseStream, ReviewResponseError, type ResponseEnvelope, type GradeProgress } from './responseStream.ts';
import { interpretReview } from './interpret.ts';
import { annotationRevisionContext, applyAnnotationRevision } from './annotationRevision.ts';
import { checkSetup, validateResult } from './assistance.ts';
import {
  annotationRevisionInstructions,
  annotationRevisionSchema,
  reviewSchema,
  reviewInstructions,
  taskOnlySchema,
  taskOnlyInstructions,
  setupSchema,
  setupInstructions,
  templateSchema,
  templateInstructions,
} from './protocol.ts';
import { parseTemplateDraft, validateTemplateSource, validPageImage, wholePage, type TemplateSource } from './templateDraft.ts';
import { siteCreditError, siteRequestOptions, SiteCreditError } from './siteCredits.ts';
import type { AssistanceRequest, AssistanceResult, Task, Criterion } from './provider-contract';
export { ReviewResponseError, type GradeProgress };
export const DEFAULT_MODEL = 'gpt-6.2-sol';
export const PROMPT_VERSION = 'essay-review/whole-page-v12';
export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
export type ReasoningEffort = (typeof EFFORTS)[number];
export const DEFAULT_EFFORT: ReasoningEffort = 'medium';
export const SPEEDS = ['default', 'fast', 'ultrafast'] as const;
export type ServiceSpeed = (typeof SPEEDS)[number];
export const DEFAULT_SPEED: ServiceSpeed = 'default';

export function validEffort(value: unknown): value is ReasoningEffort {
  return EFFORTS.some(effort => value === effort);
}

export function validSpeed(value: unknown): value is ServiceSpeed {
  return SPEEDS.some(speed => value === speed);
}

export function requestSpeed(model: string, choice: ServiceSpeed = DEFAULT_SPEED): ServiceSpeed {
  if (model !== DEFAULT_MODEL) return DEFAULT_SPEED;
  if (!validSpeed(choice)) throw new Error(t('请选择有效的服务速度。', 'Choose a valid service speed.'));
  return choice;
}

export function speedLabel(speed: ServiceSpeed | undefined) {
  switch (speed) {
    case 'default': return t('标准', 'Standard');
    case 'fast': return t('快速', 'Fast');
    case 'ultrafast': return t('超快', 'Ultrafast');
    default: return t('旧版未记录', 'Not recorded in this version');
  }
}

/** Sol's setting applies to all Responses POSTs. Other model IDs keep their provider defaults. */
export function requestEffort(model: string, choice: ReasoningEffort = DEFAULT_EFFORT): ReasoningEffort | null {
  if (model !== DEFAULT_MODEL) return null;
  if (!validEffort(choice)) throw new Error(t('请选择有效的推理强度。', 'Choose a valid reasoning effort.'));
  return choice;
}

export function effortLabel(effort: string | null | undefined) {
  if (effort === undefined) return t('旧版未记录', 'Not recorded in this version');
  if (effort === null) return t('由模型决定（未发送参数）', 'Model default (no parameter sent)');
  return effort;
}
export const ENDPOINT = 'https://api.openai.com/v1/responses';
export const SOURCE = 'openai-responses-v2';
export type ResponseCredential = string | {
  cardId: string;
  beforeSend?(): void;
  trackRequest?(signal?: AbortSignal): () => void;
  onBlocked?(error: SiteCreditError): void;
};
export interface ModelConnection {
  credential: ResponseCredential;
  model: string;
  reasoningEffort: ReasoningEffort;
  serviceSpeed: ServiceSpeed;
}
export interface Options {
  language?: Locale;
  model?: string;
  reasoningEffort?: ReasoningEffort;
  serviceSpeed?: ServiceSpeed;
  signal?: AbortSignal;
  fetcher?: typeof fetch;
}
interface GradeOptions extends Options {
  onProgress?: (event: GradeProgress) => void;
}
export function validModel(id: string) {
  return /^[a-z0-9][a-z0-9._:-]{0,199}$/i.test(id) && !/^sk-/i.test(id);
}
function checkCredentials(key: string, model: string) {
  if (!key.trim() || /\s/.test(key.trim())) throw new Error(t('请填写有效的 Api Key。', 'Enter a valid project API key.'));
  if (!validModel(model) || model === key.trim()) throw new Error(t('请检查模型 ID。', 'Check the model ID.'));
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
  switch (requestEffort(model, effort)) {
    case 'high': return 475_000;
    case 'xhigh':
    case 'max': return 600_000;
    default: return 180_000;
  }
}

async function call(
  url: string, method: 'GET' | 'POST', credential: ResponseCredential, settings: Options,
  body?: string, onProgress?: GradeOptions['onProgress'],
) {
  const model = settings.model ?? DEFAULT_MODEL;
  const managed = typeof credential !== 'string';
  if (!managed) checkCredentials(credential, model);
  else if (model !== DEFAULT_MODEL) throw new SiteCreditError('invalid_request');
  const allowance = managed ? 30_000 : 0;
  const timeout = AbortSignal.timeout(timeoutFor(method, model, settings.reasoningEffort) + allowance);
  const signal = settings.signal ? AbortSignal.any([settings.signal, timeout]) : timeout;
  signal.throwIfAborted();
  function checkWaiting(usage: Usage | null = null) {
    if (settings.signal?.aborted) throw ReviewResponseError.cancelled(t('已取消。', 'Cancelled.'), usage);
    if (timeout.aborted) throw new ReviewResponseError(method === 'GET' ? t('查询模型信息超时。', 'The model information check timed out.') : managed
      ? t('等待响应超时。请先核对站点余额，再决定是否重试。', 'The response timed out. Check your site balance before retrying.') :
      t('等待响应超时。已发送的请求仍可能计费，请先核对 OpenAI 用量，再决定是否重试。', 'The response timed out. The request may still incur charges. Check OpenAI usage before retrying.'), usage);
  }
  let res: Response;
  onProgress?.({phase:'sending'});
  try {
    const headers: Record<string, string> = managed
      ? { 'X-Card-Id': credential.cardId, 'X-Request-Id': crypto.randomUUID() }
      : { Authorization: 'Bearer ' + credential.trim() };
    if (body) headers['Content-Type'] = 'application/json';
    res = await (settings.fetcher ?? fetch)(managed ? '/api/responses' : url, {
      ...(managed ? siteRequestOptions : options),
      method,
      signal,
      headers,
      body,
    });
  } catch {
    checkWaiting();
    if (managed) throw new SiteCreditError('server_error');
    throw new Error(t('网络或浏览器跨域限制导致连接失败。', 'Connection failed because of a network or browser cross-origin restriction.'));
  }
  if (res.ok && !signal.aborted) onProgress?.({phase:'waiting'});
  // Fetch can resolve at the headers; the same deadline also covers reading the response.
  async function readJSON() {
    const data = await res.json().catch(() => null);
    if (signal.aborted) checkWaiting(method === 'POST' ? responseUsage(data) : null);
    return data;
  }
  return { res, readJSON, signal, checkWaiting };
}
function httpError(status: number, metadata = false, speed: ServiceSpeed = DEFAULT_SPEED) {
  const messages: Record<number, string> = {
    400: t('请求格式或模型参数不兼容。', 'The request format or model parameters are incompatible.'),
    401: t('Api Key 无效或已过期，请检查后重新填写。', 'This API key is invalid or expired. Check it and enter it again.'),
    403: metadata ? t('缺少模型元数据权限。权限受限的 Api Key 仍可尝试已获授权的批阅。', 'The key lacks permission to read model metadata. A restricted key may still be authorized for review requests.') : t('项目权限不足。', 'The project has insufficient permissions.'),
    404: metadata ? t('模型不可见或 ID 有误；此检查无法判断 Responses 权限。', 'The model is unavailable to this project or the ID is incorrect. This check cannot verify Responses access.') : t('当前项目找不到指定模型。', 'The model was not found in this project.'),
    429: t('达到频率或额度限制，请稍后重试。', 'The request hit a rate or quota limit. Try again later.'),
  };
  let message = messages[status] ?? t('服务暂时不可用。', 'The service is temporarily unavailable.');
  if (speed !== DEFAULT_SPEED && (status === 403 || status === 429)) {
    const label = speedLabel(speed);
    message += status === 403 ? t(`请核对项目的 ${label} 服务权限。`, ` Check the project’s access to ${label} processing.`)
      : t(`请核对项目额度和 ${label} 档限流。`, ` Check the project quota and ${label} rate limits.`);
  }
  return new Error('OpenAI HTTP ' + status + ' · ' + message);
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
    throw new Error(t('返回的模型信息不匹配，请核对模型 ID。', 'The returned model does not match the requested ID. Check the model ID.'));
  return t('已连接，可访问此模型。', 'Connected. Model found.');
}
type Content =
  | { type: 'input_text'; text: string }
  | { type: 'input_image'; image_url: string; detail: 'high' };
async function request(
  credential: ResponseCredential,
  name: string,
  schema: ReturnType<typeof reviewSchema>,
  instructions: string,
  content: Content[],
  settings: Options,
  stream?: Pick<GradeOptions, 'onProgress'>,
) {
  if (typeof credential === 'string')
    return generateResponse(credential, name, schema, instructions, content, settings, stream);
  let finish: (() => void) | undefined;
  try {
    credential.beforeSend?.();
    finish = credential.trackRequest?.(settings.signal);
    return await generateResponse(credential, name, schema, instructions, content, settings, stream);
  } catch (error) {
    if (error instanceof SiteCreditError && error.blocksDispatch) credential.onBlocked?.(error);
    throw error;
  } finally {
    finish?.();
  }
}

async function generateResponse(
  credential: ResponseCredential,
  name: string,
  schema: ReturnType<typeof reviewSchema>,
  instructions: string,
  content: Content[],
  settings: Options,
  stream?: Pick<GradeOptions, 'onProgress'>,
) {
  const model = settings.model ?? DEFAULT_MODEL;
  const reasoningEffort = requestEffort(model, settings.reasoningEffort);
  const serviceSpeed = requestSpeed(model, settings.serviceSpeed);
  const body = JSON.stringify({
    model,
    store: false,
    ...(stream ? {stream:true} : {}),
    service_tier: serviceSpeed,
    ...(reasoningEffort ? { reasoning: { effort: reasoningEffort } } : {}),
    max_output_tokens: 6500,
    instructions: instructionsForLanguage(instructions, settings.language),
    input: [{ role: 'user', content }],
    text: { format: { type: 'json_schema', name, strict: true, schema } },
  });
  const {res, readJSON, signal, checkWaiting} = await call(ENDPOINT, 'POST', credential, settings, body, stream?.onProgress);
  if (typeof credential === 'string' && (res.status === 401 || res.status === 403))
    throw httpError(res.status, false, serviceSpeed);
  let data: ResponseEnvelope | null;
  if (stream) {
    const mime = res.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
    if (mime === 'text/event-stream') {
      try {
        data = await readResponseStream(res.body, signal, stream.onProgress);
      } catch (e) {
        checkWaiting(e instanceof ReviewResponseError ? e.usage : null);
        throw e;
      }
    } else if (mime === 'application/json' || mime?.endsWith('+json')) {
      data = await readJSON();
    } else {
      checkWaiting();
      if (!res.ok) throw httpError(res.status, false, serviceSpeed);
      throw new ReviewResponseError(t('服务未返回事件流或 JSON 回执，请核对此轮用量。', 'The service returned neither an event stream nor a JSON receipt. Check usage for this request.'));
    }
  } else {
    data = await readJSON();
  }
  const unfinished = data?.status === 'queued' || data?.status === 'in_progress';
  const usage = unfinished ? null : responseUsage(data);
  // Some terminal snapshots report input independently of output. Keep the full
  // receipt path unchanged, including terminal input of zero and late receipts.
  if (!usage && stream && data?.status && ['completed','failed','incomplete','cancelled'].includes(data.status)) {
    const input = responseInput(data);
    if (input !== null) stream.onProgress?.({reportedInput: input});
  }
  checkWaiting(usage);
  if (!res.ok) {
    if (typeof credential !== 'string') {
      const error = siteCreditError(data);
      if (error) throw error;
    }
    const param = data?.error?.param;
    let message = httpError(res.status, false, serviceSpeed).message;
    if (res.status === 400 && param === 'service_tier')
      message = t(`OpenAI HTTP 400 · 服务拒绝了本次速度 ${speedLabel(serviceSpeed)}，请核对模型与项目支持的服务档位。`,
        `OpenAI HTTP 400 · The service rejected ${speedLabel(serviceSpeed)} processing. Check the tiers supported by the model and project.`);
    if (res.status === 400 && stream && param === 'stream')
      message = t('OpenAI HTTP 400 · 模型拒绝了流式请求参数，请核对所选模型是否支持流式批阅。', 'OpenAI HTTP 400 · The model rejected the streaming parameter. Check whether it supports streamed reviews.');
    if (res.status === 400 && reasoningEffort && (param === 'reasoning.effort' || param === 'reasoning'))
      message = t(`OpenAI HTTP 400 · 模型拒绝了本次推理强度 ${reasoningEffort}。请核对模型与强度后再试。`,
        `OpenAI HTTP 400 · The model rejected reasoning effort ${reasoningEffort}. Check the model and effort before retrying.`);
    throw new ReviewResponseError(message, usage);
  }
  if (!data) throw new Error(t('服务返回了无效响应。', 'The service returned an invalid response.'));
  if (data.status === 'cancelled')
    throw ReviewResponseError.cancelled(t('服务端已取消此次请求，请核对本轮用量。', 'The service cancelled this request. Check its usage.'), usage);
  if (data.status === 'failed')
    throw new ReviewResponseError(t('服务端未完成此次请求，请核对本轮用量。', 'The service did not complete this request. Check its usage.'), usage);
  if (data?.status === 'incomplete' && data.incomplete_details?.reason === 'max_output_tokens')
    throw new ReviewResponseError(t('输出已达到 token 上限，未获得完整结果。请核对本轮用量与推理强度。', 'Output reached the token limit before the result was complete. Check usage and reasoning effort.'), usage);
  if (data?.status !== 'completed' || !Array.isArray(data.output))
    throw new ReviewResponseError(t('响应未完成，请检查此次用量。', 'The response was incomplete. Check usage for this request.'), usage);
  const spans = data.output
    .filter((m) => m?.type === 'message' && m.role === 'assistant')
    .flatMap((m) => Array.isArray(m.content) ? m.content.filter(s => s && typeof s === 'object') : []);
  if (spans.some((s) => s.type === 'refusal'))
    throw new ReviewResponseError(t('模型未能给出建议。', 'The model could not provide suggestions.'), usage);
  let value: unknown;
  try {
    value = JSON.parse(
      spans
        .filter((s) => s.type === 'output_text')
        .map((s) => s.text)
        .join(''),
    );
  } catch {
    throw new ReviewResponseError(t('模型返回的结构化结果不完整。', 'The model returned an incomplete structured result.'), usage);
  }
  return {
    value,
    usage,
    requestedModel: model,
    reasoningEffort,
    serviceSpeed,
    model:
      typeof data.model === 'string' && validModel(data.model) && (typeof credential !== 'string' || data.model !== credential.trim())
        ? data.model
        : model,
  };
}
export async function gradePage(
  key: ResponseCredential,
  req: AssistanceRequest,
  image: string,
  settings: GradeOptions = {},
) {
  if (!req.setup.confirmed || !wholePage(req.setup.region) || !validPageImage(image))
    throw new Error(t('请确认题目与批阅要求，并检查整页预览后再批阅。', 'Confirm the grading instructions and check the full-page preview before grading.'));
  const scoring = req.setup.scoringEnabled !== false;
  const layout = req.proofLayout ?? 'frontend';
  const correctionFontRange = req.correctionFontRange && {...req.correctionFontRange};
  const { title, prompt, reviewGuidance } = req.setup.task;
  const task = { title, prompt, reviewGuidance };
  const context = scoring
    ? { task, rubric: req.setup.rubric.map(({ id, label, weight, guidance }) => ({ id, label, weight, guidance })), maximum: req.maxScore }
    : { task };
  const { value, usage, model, requestedModel, reasoningEffort, serviceSpeed } = await request(
    key,
    scoring ? 'essay_review' : 'essay_feedback',
    reviewSchema(scoring, layout, correctionFontRange),
    reviewInstructions(scoring, layout, correctionFontRange),
    [
      {
        type: 'input_text',
        text: JSON.stringify(context),
      },
      { type: 'input_image', image_url: image, detail: 'high' },
    ],
    settings,
    {onProgress: settings.onProgress},
  );
  try {
    return {
      ...interpretReview({ ...req, proofLayout: layout, correctionFontRange }, value, usage),
      model,
      requestedModel,
      reasoningEffort,
      serviceSpeed,
    };
  } catch (e) {
    throw new ReviewResponseError(e instanceof Error ? e.message : t('模型建议未通过校验。', 'The model suggestions did not pass validation.'), usage);
  }
}
export async function revisePageAnnotations(
  key:ResponseCredential, req:AssistanceRequest, previous:AssistanceResult, annotatedImage:string, settings:GradeOptions = {},
) {
  if (!req.setup.confirmed || !wholePage(req.setup.region) || !validPageImage(annotatedImage) ||
      previous.provider !== SOURCE || previous.taskMatch !== 'match') {
    throw new Error(t('复核需要本页已生成的 AI 批注与整页预览。','Revision requires AI proposals and a full-page preview for this page.'));
  }
  const captured = {...req, correctionFontRange: req.correctionFontRange && {...req.correctionFontRange}};
  validateResult(previous,captured);
  const context = annotationRevisionContext(previous,captured);
  const {value,...receipt} = await request(key,'annotation_revision',annotationRevisionSchema(captured.correctionFontRange),annotationRevisionInstructions(captured.correctionFontRange),[
    {type:'input_text',text:JSON.stringify(context)},
    {type:'input_image',image_url:annotatedImage,detail:'high'},
  ],settings,{onProgress:settings.onProgress});
  try {
    const ink = applyAnnotationRevision(previous,captured,value);
    validateResult({...previous,ink},captured);
    return {...receipt,ink};
  } catch (e) {
    throw new ReviewResponseError(e instanceof Error ? e.message : t('批注复核失败。','Annotation revision failed.'),receipt.usage);
  }
}

export async function draftRubric(key: ResponseCredential, task: Task, max: number, settings: Options = {}) {
  if (
    !Number.isInteger(max) ||
    max < 1 ||
    max > 150 ||
    task.title.length > 120 ||
    task.prompt.length > 4000 ||
    !task.prompt.trim()
  )
    throw new Error(t('请先提供题干与有效满分。', 'Provide the prompt and a valid maximum score.'));
  const { value, usage, model, requestedModel, reasoningEffort, serviceSpeed } = await request(
    key,
    'task_draft',
    setupSchema,
    setupInstructions,
    [{ type: 'input_text', text: JSON.stringify({ teacherExam: task, maximum: max }) }],
    settings,
  );
  try {
    const v = value as { title: string; prompt: string; criteria: Criterion[] } | null;
    if (!v || !Array.isArray(v.criteria) || v.criteria.length > 10)
      throw new Error(t('模型评分细则格式无效。', 'The model returned an invalid rubric.'));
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
    return { setup: checkSetup(setup, max), usage, model, requestedModel, reasoningEffort, serviceSpeed };
  } catch (e) {
    throw new ReviewResponseError(e instanceof Error ? e.message : t('模型评分细则格式无效。', 'The model returned an invalid rubric.'), usage);
  }
}

/** Serialize only the previewed page pixels and the explicit teacher materials. */
export async function draftTemplate(key: ResponseCredential, source: TemplateSource, settings: Options = {}) {
  validateTemplateSource(source);
  const confirmedSource: TemplateSource = {
    scoringEnabled: source.scoringEnabled,
    materials: source.materials,
    crop: source.crop ? { image: source.crop.image, region: { ...source.crop.region } } : null,
    answerRegion: null,
  };
  const content: Content[] = [{ type: 'input_text', text: JSON.stringify({materials: confirmedSource.materials}) }];
  if (confirmedSource.crop)
    content.push({ type: 'input_image', image_url: confirmedSource.crop.image, detail: 'high' });
  const scoring = source.scoringEnabled !== false;
  const { value, usage, model, requestedModel, reasoningEffort, serviceSpeed } = await request(
    key,
    scoring ? 'batch_template_draft' : 'batch_task_only',
    scoring ? templateSchema : taskOnlySchema,
    scoring ? templateInstructions : taskOnlyInstructions,
    content,
    settings,
  );
  try {
    return { draft: parseTemplateDraft(value, confirmedSource), usage, model, requestedModel, reasoningEffort, serviceSpeed };
  } catch (e) {
    throw new ReviewResponseError(e instanceof Error ? e.message : t('草案未通过校验，请重试。', 'The draft did not pass validation. Try again.'), usage);
  }
}
