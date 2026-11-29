const { test } = require('node:test');
const assert = require('node:assert/strict');
const { redact, redactString, MAX_STRING_LENGTH } = require('../src/utils/redact');

const cases = [
  ['Authorization: Bearer 12|abcdefghijklmnopqrstuvwxyz0123456789', 'abcdefghijklmnopqrstuvwxyz'],
  ['token 12|vendora_abcdefghijklmnopqrstuvwxyz0123 next', 'vendora_abcdefghijklmnop'],
  ['id 12|abcdefghijklmnopqrstuvwxyz0123_tail', 'abcdefghijklmnopqrstuvwxyz'],
  ['Authorization: Token sometoken123', 'sometoken123'],
  ['jwt eyJhbGciOiJub25lIn0.eyJzdWIiOiIxIn0.', 'eyJhbGciOiJub25lIn0'],
  ['{"password":"two words here"}', 'two words here'],
  ['{\\"token\\":\\"escaped-value\\"}', 'escaped-value'],
  ['Cookie: laravel_session=abc123def', 'abc123def'],
  ['pwd=hunter2 otp=123456', 'hunter2'],
  ['pwd=hunter2 otp=123456', '123456'],
  ['api_key: key-value-1', 'key-value-1'],
];

for (const [input, secret] of cases) {
  test(`redacts ${JSON.stringify(input)}`, () => {
    const out = redactString(input);
    assert.ok(!out.includes(secret), out);
    assert.ok(out.includes('[REDACTED]'), out);
  });
}

test('keeps ordinary text', () => {
  const text = 'User "Ana" (ana@example.com) logged in [cashier] footprint=3 status: ok';
  assert.equal(redactString(text), text);
});

test('redacts sensitive keys in nested context', () => {
  const out = redact({ userEmail: 'a@b.c', nested: { access_token: 'x', list: ['Bearer abc'] } });
  assert.deepEqual(out, { userEmail: 'a@b.c', nested: { access_token: '[REDACTED]', list: ['Bearer [REDACTED]'] } });
});

test('stays fast on adversarial input', () => {
  const inputs = [
    'token'.repeat(200000),
    'a'.repeat(1000000),
    'eyJ'.repeat(300000),
    'eyJ-'.repeat(250000),
    '1'.repeat(1000000),
    'token-'.repeat(150000) + ':',
  ];
  for (const input of inputs) {
    const started = process.hrtime.bigint();
    redact(input);
    redactString(input.slice(0, 100000));
    const ms = Number(process.hrtime.bigint() - started) / 1e6;
    assert.ok(ms < 1000, `took ${ms} ms on ${input.slice(0, 12)}…`);
  }
});

test('caps long strings', () => {
  assert.ok(redact('x'.repeat(MAX_STRING_LENGTH * 3)).length < MAX_STRING_LENGTH + 20);
});
