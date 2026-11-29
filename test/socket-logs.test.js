const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { io: connect } = require('socket.io-client');
const { ADMIN_TOKEN, startServer } = require('./helpers');

function guest(baseUrl) {
  return connect(baseUrl, { auth: { guest: true }, transports: ['websocket'], reconnection: false, forceNew: true });
}

function connected(socket) {
  return new Promise((resolve, reject) => {
    socket.once('connect', resolve);
    socket.once('connect_error', reject);
  });
}

function subscribe(socket, payload) {
  return new Promise((resolve) => socket.emit('logs:subscribe', payload, resolve));
}

for (const [label, overrides] of [['disabled', {}], ['enabled', { debugRoutesEnabled: true }]]) {
  describe(`socket log stream (${label})`, () => {
    let server;
    before(async () => { server = await startServer(overrides); });
    after(() => server.close());

    test('a guest without the token gets no logs', async () => {
      const socket = guest(server.baseUrl);
      let received = false;
      socket.on('logs:initial', () => { received = true; });
      try {
        await connected(socket);
        const reply = await subscribe(socket, undefined);
        assert.equal(reply.ok, false);
        assert.equal(reply.error, label === 'disabled' ? 'Not found' : 'Unauthorized');
        socket.emit('logs:request');
        await new Promise((r) => setTimeout(r, 100));
        assert.equal(received, false);
      } finally {
        socket.close();
      }
    });

    test(label === 'disabled' ? 'the right token gets nothing while disabled' : 'the right token gets the logs', async () => {
      const socket = guest(server.baseUrl);
      const initial = new Promise((resolve) => socket.once('logs:initial', resolve));
      try {
        await connected(socket);
        const reply = await subscribe(socket, { token: ADMIN_TOKEN });
        if (label === 'disabled') {
          assert.deepEqual(reply, { ok: false, error: 'Not found' });
        } else {
          assert.deepEqual(reply, { ok: true });
          const payload = await initial;
          assert.ok(Array.isArray(payload.logs));
        }
      } finally {
        socket.close();
      }
    });
  });
}

describe('socket log stream wrong token', () => {
  let server;
  before(async () => { server = await startServer({ debugRoutesEnabled: true }); });
  after(() => server.close());

  test('disconnects the socket', async () => {
    const socket = guest(server.baseUrl);
    try {
      await connected(socket);
      const disconnected = new Promise((resolve) => socket.once('disconnect', resolve));
      const reply = await subscribe(socket, { token: 'wrong' });
      assert.deepEqual(reply, { ok: false, error: 'Unauthorized' });
      await disconnected;
    } finally {
      socket.close();
    }
  });
});
