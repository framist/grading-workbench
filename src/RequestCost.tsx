import { formatUSD, type Usage } from './billing';

export function RequestCost({ usage }: { usage?: Usage | null }) {
  const estimate = usage?.estimate;
  return <>
    <dt>预估费用（USD）</dt>
    <dd>{estimate
      ? <>{formatUSD(estimate.nanoUSD)} · {estimate.model} · {estimate.tier} · {estimate.longContext ? '长' : '短'}上下文
          <small>缓存读取 {estimate.cached}；写入 30 分钟 {estimate.write30m} / 12 小时 {estimate.write12h} tokens · {estimate.rateDate} 公开费率</small>
        </>
      : usage ? '未能估算（缺少对应费率或计费明细）' : '未能估算（无用量回执）'}</dd>
  </>;
}
