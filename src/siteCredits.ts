import { t } from './i18n.ts';

export interface CreditBalance {
  cardId: string;
  availableNanoUsd: number;
  reservedNanoUsd: number;
}

export type CreditStatus = 'checking' | 'available' | 'unavailable' | 'error';

const messages = {
  login_required: () => t('站点额度会话已失效，请重新输入卡密。', 'Your site credits session has ended. Sign in with an access code.'),
  invalid_card: () => t('卡密无效或已停用。', 'This access code is invalid or disabled.'),
  insufficient_balance: () => t('可用余额不足以预留本次费用。', 'The available balance cannot cover the reservation for this request.'),
  request_busy: () => t('站点正在处理其他请求，请稍后再试。', 'The site is processing other requests. Try again shortly.'),
  duplicate_request: () => t('站点已收到本次请求。请查看余额和批阅记录。', 'The site already received this request. Check your balance and grading history.'),
  invalid_origin: () => t('请从批阅台的站点地址打开页面，再连接站点额度。', 'Open Grading Workbench at its site address to use site credits.'),
  invalid_request: () => t('站点无法接受这次模型请求。', 'The site could not accept this model request.'),
  upstream_unavailable: () => t('站点暂时无法连接模型服务。', 'The site cannot reach the model service right now.'),
  server_error: () => t('站点额度服务暂时不可用。', 'The site credits service is temporarily unavailable.'),
};

type CreditErrorCode = keyof typeof messages;

export class SiteCreditError extends Error {
  readonly code: CreditErrorCode;

  constructor(code: CreditErrorCode) {
    super(messages[code]());
    this.code = code;
  }

  get blocksDispatch() {
    return this.code === 'insufficient_balance' || this.code === 'login_required';
  }
}

export function siteCreditError(value: unknown): SiteCreditError | null {
  if (!value || typeof value !== 'object' || !('error' in value)) return null;
  const error = value.error;
  if (!error || typeof error !== 'object' || !('code' in error)) return null;
  const { code } = error;
  return typeof code === 'string' && Object.hasOwn(messages, code) ? new SiteCreditError(code as CreditErrorCode) : null;
}

export const siteRequestOptions = {
  mode: 'same-origin',
  credentials: 'same-origin',
  redirect: 'error',
  referrerPolicy: 'same-origin',
  cache: 'no-store',
} as const satisfies RequestInit;

function amount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function creditBalance(value: unknown): CreditBalance | null {
  if (!value || typeof value !== 'object') return null;
  if (!('card_id' in value) || typeof value.card_id !== 'string' || !value.card_id ||
      !('available_nano_usd' in value) || !amount(value.available_nano_usd) ||
      !('reserved_nano_usd' in value) || !amount(value.reserved_nano_usd)) return null;
  return {
    cardId: value.card_id,
    availableNanoUsd: value.available_nano_usd,
    reservedNanoUsd: value.reserved_nano_usd,
  };
}

const SESSION = '/api/session';

async function sessionRequest(init: RequestInit = {}) {
  return fetch(SESSION, { ...siteRequestOptions, signal: AbortSignal.timeout(10_000), ...init });
}

export async function readCreditSession(): Promise<CreditBalance | null | undefined> {
  const response = await sessionRequest();
  if (response.status === 404 || (response.ok && !response.headers.get('content-type')?.includes('json')))
    return undefined;
  const data: unknown = await response.json().catch(() => null);
  if (response.status === 401 && siteCreditError(data)?.code === 'login_required') return null;
  const balance = response.ok && creditBalance(data);
  if (!balance) throw new SiteCreditError('server_error');
  return balance;
}

export async function signInWithCode(code: string): Promise<CreditBalance> {
  const response = await sessionRequest({
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code }),
  });
  const data: unknown = await response.json().catch(() => null);
  if (!response.ok) throw siteCreditError(data) ?? new SiteCreditError('server_error');
  const balance = creditBalance(data);
  if (!balance) throw new SiteCreditError('server_error');
  return balance;
}

export async function signOutOfCredits() {
  const response = await sessionRequest({ method: 'DELETE' });
  if (response.status !== 204) {
    const data: unknown = await response.json().catch(() => null);
    throw siteCreditError(data) ?? new SiteCreditError('server_error');
  }
}
