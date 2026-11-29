const crypto = require('crypto');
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

module.exports = { ADMIN_TOKEN, WEBHOOK_SECRET, startServer, sign };
