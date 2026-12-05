import assert from 'node:assert/strict';
import test from 'node:test';
import { responseUsage, formatUSD, reportedTierLabel } from '../src/billing.ts';

const tokens = {
  input_tokens: 12000,
  input_tokens_details: {
    cached_tokens: 4000,
    cache_write_tokens: 7000,
    cache_write_tokens_details: {ttl_30m_tokens: 3000, ttl_12h_tokens: 4000},
  },
  output_tokens: 1000,
  output_tokens_details: {reasoning_tokens: 750},
};
const receipt = {model: 'gpt-6.2-sol', service_tier: 'default', usage: tokens};
const estimate = (changes = {}) => responseUsage({...receipt, ...changes})?.estimate;

test('Sol charges ordinary input, cache hits, both cache-write lifetimes and output exactly once', () => {
  assert.deepEqual(estimate(), {
    model: 'gpt-6.2-sol', tier: 'Standard', longContext: false, cached: 4000,
    write30m: 3000, write12h: 4000, nanoUSD: 39_900_000, rateDate: '2026-12-04',
  });
  assert.equal(formatUSD(estimate().nanoUSD), '$0.0399');
  const usage = {input_tokens:1, output_tokens:0, input_tokens_details:{cached_tokens:1, cache_write_tokens:0}};
  assert.equal(formatUSD(estimate({usage}).nanoUSD), '$0.0000001');
  assert.equal(formatUSD(0), '$0.00');
});

test('the whole request changes brackets above 272k input, independent of speed and reasoning', () => {
  const usage = {...tokens, input_tokens:272000};
  const ordinary = 272000 - 11000;
  const inputCost = ordinary * 2000 + 4000 * 100 + 3000 * 2500 + 4000 * 5000;
  assert.equal(estimate({usage}).nanoUSD, inputCost + 1000 * 10000);
  usage.input_tokens++;
  for (const [tier, factor] of [['default',1], ['fast',2], ['priority',2], ['ultrafast',3]]) {
    const cost = estimate({usage, service_tier:tier, created_at:1796083200});
    assert.equal(cost.longContext, true);
    assert.equal(cost.nanoUSD, factor * ((inputCost+2000)*2 + 1000*15000));
  }
});

test('Ultrafast uses response time at the Pacific promotion boundary', () => {
  const boundary = Date.parse('2027-03-01T08:00:00Z')/1000;
  for (const [time, factor] of [[boundary-1,3], [boundary,6]]) {
    const cost = estimate({service_tier:'ultrafast', created_at:time});
    assert.equal(cost.tier,'Ultrafast');
    assert.equal(cost.nanoUSD, 39_900_000 * factor);
  }
  assert.equal(estimate({service_tier:'ultrafast'}), undefined);
});

test('unknown models, tiers, incomplete or contradictory accounting never acquire an estimated amount', () => {
  const totals = {input:12000, output:1000};
  for (const changes of [{service_tier:null}, {service_tier:'auto'}])
    assert.deepEqual(responseUsage({...receipt, ...changes}), {...totals, cachedInput:4000});
  for (const model of ['different',undefined])
    assert.deepEqual(responseUsage({...receipt,model}), {...totals,cachedInput:4000,serviceTier:'default'});
  for (const details of [null, {cached_tokens:0}, {cache_write_tokens:0},
    {...tokens.input_tokens_details, cached_tokens:9000}, {...tokens.input_tokens_details, cache_write_tokens:9},
    {cached_tokens:0,cache_write_tokens:1}, {cached_tokens:0,cache_write_tokens:-1}])
    assert.equal(responseUsage({...receipt, usage:{...tokens, input_tokens_details:details}})?.estimate, undefined);
  for (const changes of [{total_tokens:99}, {output_tokens_details:{reasoning_tokens:1001}}])
    assert.deepEqual(responseUsage({...receipt, usage:{...tokens,...changes}}), {...totals, cachedInput:4000,serviceTier:'default'});
  for (const usage of [null, {}, {...tokens,input_tokens:-1}, {...tokens,output_tokens:0.5}])
    assert.equal(responseUsage({...receipt, usage}), null);
});

test('actual service tier survives unpriced receipts and can be read on legacy estimates', () => {
  for (const [raw,label] of [['default','Standard'],['fast','Fast'],['priority','priority'],
    ['ultrafast','Ultrafast'],['scale','scale'],['flex','flex']]) {
    const usage=responseUsage({service_tier:raw,usage:{input_tokens:20,output_tokens:2}});
    assert.equal(usage.serviceTier,raw);
    assert.equal(usage.estimate,undefined);
    assert.equal(reportedTierLabel(usage),label);
  }
  assert.equal(reportedTierLabel({estimate:{tier:'Fast'}}),'Fast');
  assert.equal(reportedTierLabel(responseUsage({usage:{input_tokens:1,output_tokens:1}})),'未报告');
  assert.equal(reportedTierLabel(null),'未报告');
});

test('valid cache reads survive a missing rate or write lifetime without guessing missing counts', () => {
  const read = (details) => responseUsage({...receipt, model:'class-model', usage:{...tokens,input_tokens_details:details}});
  assert.equal(read({cached_tokens:2}).cachedInput, 2);
  assert.equal(read({cached_tokens:0}).cachedInput, 0);
  for (const details of [{}, {cached_tokens:-1}, {cached_tokens:12001}, {cached_tokens:12000,cache_write_tokens:1}])
    assert.equal(read(details).cachedInput, undefined);
});
