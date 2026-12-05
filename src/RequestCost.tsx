import { t } from './i18n';
import { formatUSD, type Usage } from './billing';

export function RequestCost({ usage }: { usage?: Usage | null }) {
  const estimate = usage?.estimate;
  return <>
    <dt>{t("预估费用（USD）", "Estimated cost (USD)")}</dt>
    <dd>{estimate
      ? <>{formatUSD(estimate.nanoUSD)} · {estimate.model} · {estimate.tier} · {estimate.longContext ? t('长上下文', 'Long context') : t('短上下文', 'Short context')}
          <small>{t(`缓存读取 ${estimate.cached}；写入 30 分钟 ${estimate.write30m} / 12 小时 ${estimate.write12h} tokens · ${estimate.rateDate} 公开费率`,
            `Cache reads ${estimate.cached} tokens · 30-minute writes ${estimate.write30m} / 12-hour writes ${estimate.write12h} tokens · Public rates on ${estimate.rateDate}`)}</small>
        </>
      : usage ? t("未能估算（缺少对应费率或计费明细）", "Estimate unavailable (missing rates or billing details)") : t("未能估算（无用量回执）", "Estimate unavailable (no usage receipt)")}</dd>
  </>;
}
