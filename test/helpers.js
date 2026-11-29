const crypto = require('crypto');
const http = require('http');
const { createApp } = require('../src/app');

const ADMIN_TOKEN = crypto.randomBytes(32).toString('hex');
const WEBHOOK_SECRET = crypto.randomBytes(32).toString('hex');

function makeConfig(overrides = {}) {
  return {
    port: 0,
    laravelApiUrl: 'http://127.0.0.1:9/api',
    webhookSecret: WEBHOOK_SECRET,
    corsOrigins: '*',
    debugRoutesEnabled: false,
    adminToken: ADMIN_TOKEN,
    adminFailureLimit: { maxFailures: 1000 },
    ...overrides,
  };
}

/**
 * A stand-in for the API's GET /auth/me: answers the user for a known
 * Bearer token, 401 otherwise.
 */
async function startFakeApi(usersByToken) {
  const server = http.createServer((req, res) => {
    const match = (req.headers.authorization || '').match(/^Bearer (.+)$/);
    const user = match && req.url === '/api/auth/me' ? usersByToken[match[1]] : undefined;
    if (!user) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      return res.end('{"message":"Unauthenticated."}');
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(user));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}/api`,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}

async function startServer(overrides = {}) {
  const cfg = makeConfig(overrides);
  const { httpServer, io } = createApp(cfg);
  await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  const { port } = httpServer.address();
  return {
    cfg,
    io,
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve) => {
      io.close();
      httpServer.close(() => resolve());
    }),
  };
}

function sign(body) {
  return crypto.createHmac('sha256', WEBHOOK_SECRET).update(body).digest('hex');
}

async function postEvent(baseUrl, payload) {
  const body = JSON.stringify(payload);
  const res = await fetch(`${baseUrl}/webhook/events`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Webhook-Signature': sign(body) },
    body,
  });
  return { status: res.status, body: await res.json() };
}

module.exports = { ADMIN_TOKEN, WEBHOOK_SECRET, startServer, startFakeApi, postEvent, sign };
