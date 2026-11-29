const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, sign } = require('./helpers');

describe('webhook signature verification', () => {
  let server;
  before(async () => { server = await startServer(); });
  after(() => server.close());

  const body = JSON.stringify({ event: 'product:updated', data: { id: 1, name: 'Test' } });
  const post = (path, headers) => fetch(server.baseUrl + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: path === '/webhook/batch' ? JSON.stringify({ events: [] }) : body,
  });

  for (const path of ['/webhook/events', '/webhook/batch']) {
    test(`${path} is 401 without a signature`, async () => {
      assert.equal((await post(path, {})).status, 401);
    });

    test(`${path} is 401 with a wrong signature`, async () => {
      assert.equal((await post(path, { 'X-Webhook-Signature': 'a'.repeat(64) })).status, 401);
    });
  }

  test('a valid signature is accepted', async () => {
    const res = await post('/webhook/events', { 'X-Webhook-Signature': sign(body) });
    assert.equal(res.status, 200);
    assert.equal((await res.json()).success, true);
  });

  test('a valid signature with trailing characters is refused', async () => {
    const res = await post('/webhook/events', { 'X-Webhook-Signature': sign(body) + 'zz' });
    assert.equal(res.status, 401);
  });

  test('a signature for a different body is refused', async () => {
    const res = await post('/webhook/events', { 'X-Webhook-Signature': sign(body + ' ') });
    assert.equal(res.status, 401);
  });
});
