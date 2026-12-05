import { t } from './i18n.ts';
// Global, synchronous Responses API list prices verified on 2026-12-04.
// https://developers.openai.com/api/docs/models/gpt-6.2-sol
// https://developers.openai.com/api/docs/pricing
// https://developers.openai.com/api/docs/guides/prompt-caching
export interface Usage {
  input: number;
  output: number;
  cachedInput?: number;
  /** Actual processing tier reported by the provider, independent of the requested speed. */
  serviceTier?: 'default' | 'fast' | 'priority' | 'ultrafast' | 'flex' | 'scale';
  estimate?: {
    model: 'gpt-6.2-sol';
    tier: 'Standard' | 'Fast' | 'Ultrafast';
    longContext: boolean;
    cached: number;
    write30m: number;
    write12h: number;
    nanoUSD: number;
    rateDate: '2026-12-04';
  };
}

type Fields = Record<string, unknown>;
function fields(value: unknown): Fields {
  return value && typeof value === 'object' ? value as Fields : {};
}
function count(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

export function responseInput(envelope: unknown): number | null {
  const input = fields(fields(envelope).usage).input_tokens;
  return count(input) ? input : null;
}

export function responseUsage(envelope: unknown): Usage | null {
  const { model, service_tier, created_at, usage } = fields(envelope);
  const { input_tokens: input, output_tokens: output, total_tokens, input_tokens_details, output_tokens_details } = fields(usage);
  if (!count(input) || !count(output)) return null;
  const { cached_tokens: cached, cache_write_tokens: writes, cache_write_tokens_details } = fields(input_tokens_details);
  const totals: Usage = { input, output };
  if (service_tier === 'default' || service_tier === 'fast' || service_tier === 'priority' ||
      service_tier === 'ultrafast' || service_tier === 'scale' || service_tier === 'flex') {
    totals.serviceTier = service_tier;
  }
  if (count(cached) && cached <= input && (writes === undefined || (count(writes) && cached + writes <= input))) {
    totals.cachedInput = cached;
  }
  if (model !== 'gpt-6.2-sol') return totals;
  const reasoning = fields(output_tokens_details).reasoning_tokens;
  if (total_tokens !== undefined && total_tokens !== input + output) return totals;
  if (reasoning !== undefined && (!count(reasoning) || reasoning > output)) return totals;
  let tier: NonNullable<Usage['estimate']>['tier'];
  let speed: number;
  switch (service_tier) {
    case 'default':
      tier = 'Standard';
      speed = 1;
      break;
    case 'fast':
    case 'priority':
      tier = 'Fast';
      speed = 2;
      break;
    case 'ultrafast':
      if (!count(created_at) || created_at === 0) return totals;
      tier = 'Ultrafast';
      speed = created_at < Date.UTC(2027, 2, 1, 8) / 1000 ? 3 : 6;
      break;
    default:
      return totals;
  }
  if (!count(cached) || !count(writes) || cached + writes > input) return totals;
  const split = fields(cache_write_tokens_details);
  const write30m = writes === 0 && cache_write_tokens_details == null ? 0 : split.ttl_30m_tokens;
  const write12h = writes === 0 && cache_write_tokens_details == null ? 0 : split.ttl_12h_tokens;
  if (!count(write30m) || !count(write12h) || write30m + write12h !== writes) return totals;
  // Rates in billionths of a dollar per token. output_tokens already includes reasoning.
  const longContext = input > 272_000;
  const inputCost = (input - cached - writes) * 2000 + cached * 100 + write30m * 2500 + write12h * 5000;
  const nanoUSD = speed * (inputCost * (longContext ? 2 : 1) + output * (longContext ? 15000 : 10000));
  if (!Number.isSafeInteger(nanoUSD)) return totals;
  return { ...totals, estimate: { model, tier, longContext, cached, write30m, write12h, nanoUSD, rateDate: '2026-12-04' } };
}

export function formatUSD(nanoUSD: number) {
  return '$' + (nanoUSD / 1e9).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 9 });
}

export function amountLabel(usage?: Usage | null) {
  return usage?.estimate ? formatUSD(usage.estimate.nanoUSD) : t('未能估算', 'Estimate unavailable');
}

export function reportedTierLabel(usage?: Usage | null) {
  switch (usage?.serviceTier) {
    case 'default': return 'Standard';
    case 'fast': return 'Fast';
    case 'ultrafast': return 'Ultrafast';
    case 'priority':
    case 'scale':
    case 'flex': return usage.serviceTier;
    default: return usage?.estimate?.tier ?? t('未报告', 'Not reported');
  }
}
