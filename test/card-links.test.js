import assert from 'node:assert/strict';
import test from 'node:test';
import { extractCard, readCardInput } from '../src/cardLinks.ts';

const origin = 'https://grading.example';
const code = 'GW-' + 'a1'.repeat(32);

test('card import removes the credential only and cannot repeat on reload', () => {
  for (const suffix of ['?batch=early&card=' + code + '#help', '?batch=early#card=' + code]) {
    const url = new URL(origin + '/try/' + suffix);
    assert.equal(extractCard(url), code);
    assert.equal(extractCard(url), null);
    assert.equal(url.pathname, '/try/');
    assert.equal(url.search, '?batch=early');
    assert.equal(url.hash, suffix.endsWith('#help') ? '#help' : '');
  }
});

test('invalid and ambiguous links are also scrubbed', () => {
  for (const suffix of ['?card=', '#card=bad', '?card=' + code + '#card=' + code, '?card=' + code + '&card=bad']) {
    const url = new URL(origin + suffix);
    assert.equal(extractCard(url), '');
    assert.equal(url.href, origin + '/');
  }
});

test('the scanner accepts only codes and same-origin card links', () => {
  for (const input of ['  ' + code + '\n', origin + '/#card=' + code, origin + '/?card=' + code]) {
    assert.equal(readCardInput(input, origin), code);
  }
  for (const input of ['gw-' + 'a'.repeat(64), code.slice(1), code + 'a', 'not a code',
    'https://other.example/#card=' + code, 'https://user@grading.example/?card=' + code,
    'javascript:alert(1)#card=' + code, 'blob:' + origin + '/#card=' + code]) {
    assert.equal(readCardInput(input, origin), null);
  }
});
