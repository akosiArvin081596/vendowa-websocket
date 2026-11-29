const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { ADMIN_TOKEN, startServer } = require('./helpers');
const logger = require('../src/utils/logger');

const ADMIN_PATHS = ['/webhook/debug', '/webhook/logs'];
const ALL_DEBUG_PATHS = [...ADMIN_PATHS, '/webhook/logs/ui'];

describe('debug routes disabled (default)', () => {
  let server;
  before(async () => { server = await startServer(); });
  after(() => server.close());

  for (const path of ALL_DEBUG_PATHS) {
    test(`${path} is 404 without a token`, async () => {
      const res = await fetch(server.baseUrl + path);
      assert.equal(res.status, 404);
    });

    test(`${path} is 404 even with the right token`, async () => {
      const res = await fetch(server.baseUrl + path, { headers: { 'X-Admin-Token': ADMIN_TOKEN } });
      assert.equal(res.status, 404);
    });
  }
});

describe('debug routes enabled without a usable ADMIN_TOKEN', () => {
  for (const [label, adminToken] of [['empty', ''], ['too short', 'short-token'], ['weak', 'a'.repeat(40)]]) {
    test(`stay 404 when ADMIN_TOKEN is ${label}`, async () => {
      const server = await startServer({ debugRoutesEnabled: true, adminToken });
      try {
        for (const path of ALL_DEBUG_PATHS) {
          const res = await fetch(server.baseUrl + path, { headers: { 'X-Admin-Token': adminToken } });
          assert.equal(res.status, 404, path);
        }
      } finally {
        await server.close();
      }
    });
  }
});

describe('debug routes enabled', () => {
  let server;
  before(async () => { server = await startServer({ debugRoutesEnabled: true }); });
  after(() => server.close());

  for (const path of ADMIN_PATHS) {
    test(`${path} is 401 without the token`, async () => {
      const res = await fetch(server.baseUrl + path);
      assert.equal(res.status, 401);
      assert.deepEqual(await res.json(), { success: false, error: 'Unauthorized' });
    });

    test(`${path} is 401 with a wrong token`, async () => {
      for (const token of ['wrong', ADMIN_TOKEN.slice(0, -1) + 'x', ADMIN_TOKEN + 'x']) {
        const res = await fetch(server.baseUrl + path, { headers: { 'X-Admin-Token': token } });
        assert.equal(res.status, 401);
      }
    });

    test(`${path} is 200 with the token in X-Admin-Token`, async () => {
      const res = await fetch(server.baseUrl + path, { headers: { 'X-Admin-Token': ADMIN_TOKEN } });
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('cache-control'), 'no-store');
    });

    test(`${path} is 200 with the token as a Bearer token`, async () => {
      const res = await fetch(server.baseUrl + path, { headers: { Authorization: `Bearer ${ADMIN_TOKEN}` } });
      assert.equal(res.status, 200);
    });
  }

  test('/webhook/logs/ui serves a page that holds no log data', async () => {
    logger.info('[TEST] marker-in-log-store');
    const res = await fetch(server.baseUrl + '/webhook/logs/ui');
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.match(html, /Admin token/);
    assert.doesNotMatch(html, /marker-in-log-store/);
  });

  test('/webhook/logs never returns secrets or tokens', async () => {
    logger.logWithContext(
      'INFO',
      'Request with Authorization: Bearer 12|abcdefghijklmnopqrstuvwxyz0123456789 and token=plain-secret-value',
      {
        userEmail: 'person@example.com',
        token: 'context-token-value',
        nested: { password: 'context-password', note: 'jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig_part-1' },
      },
    );
    const res = await fetch(server.baseUrl + '/webhook/logs', { headers: { 'X-Admin-Token': ADMIN_TOKEN } });
    const body = JSON.stringify(await res.json());
    for (const secret of [
      'abcdefghijklmnopqrstuvwxyz0123456789',
      'plain-secret-value',
      'context-token-value',
      'context-password',
      'eyJhbGciOiJIUzI1NiJ9',
      ADMIN_TOKEN,
    ]) {
      assert.ok(!body.includes(secret), `logs leaked ${secret}`);
    }
    assert.ok(body.includes('[REDACTED]'));
  });
});

describe('health route', () => {
  let server;
  before(async () => { server = await startServer(); });
  after(() => server.close());

  test('is public and returns only status and version', async () => {
    const res = await fetch(server.baseUrl + '/webhook/health');
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.deepEqual(Object.keys(body).sort(), ['status', 'version']);
    assert.equal(body.status, 'ok');
    assert.equal(body.version, require('../package.json').version);
  });
});

describe('wrong-token limit', () => {
  let server;
  before(async () => { server = await startServer({ debugRoutesEnabled: true, adminFailureLimit: { maxFailures: 3 } }); });
  after(() => server.close());

  test('answers 429 after too many wrong tokens, even for the right one', async () => {
    for (let i = 0; i < 3; i += 1) {
      const res = await fetch(server.baseUrl + '/webhook/logs', { headers: { 'X-Admin-Token': `wrong-${i}` } });
      assert.equal(res.status, 401);
    }
    const blocked = await fetch(server.baseUrl + '/webhook/logs', { headers: { 'X-Admin-Token': ADMIN_TOKEN } });
    assert.equal(blocked.status, 429);
  });
});

describe('failure limiter window', () => {
  const { createFailureLimiter } = require('../src/utils/admin-auth');

  test('unblocks once the window has passed', () => {
    let clock = 0;
    const limiter = createFailureLimiter({ maxFailures: 2, windowMs: 1000, now: () => clock });
    limiter.recordFailure('a');
    limiter.recordFailure('a');
    assert.equal(limiter.isBlocked('a'), true);
    assert.equal(limiter.isBlocked('b'), false);
    clock = 1000;
    assert.equal(limiter.isBlocked('a'), false);
  });
});
