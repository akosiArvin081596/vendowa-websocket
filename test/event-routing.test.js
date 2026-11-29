const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { io: connect } = require('socket.io-client');
const { startServer, startFakeApi, postEvent } = require('./helpers');

// Users as the API's /auth/me returns them.
const USERS = {
  'token-a': { id: 1, name: 'Vendor A', email: 'a@example.com', user_type: 'vendor', stores: [{ id: 10 }], assigned_stores: [] },
  'token-b': { id: 2, name: 'Vendor B', email: 'b@example.com', user_type: 'vendor', stores: [{ id: 20 }], assigned_stores: [] },
  'token-c': { id: 3, name: 'Staff C', email: 'c@example.com', user_type: 'staff', stores: [], assigned_stores: [{ id: 10, role: 'cashier' }] },
};

const SENTINEL = 'category:updated';

function open(baseUrl, auth) {
  const socket = connect(baseUrl, { auth, transports: ['websocket'], reconnection: false, forceNew: true });
  const received = [];
  socket.onAny((event, payload) => received.push({ event, payload }));
  return new Promise((resolve, reject) => {
    socket.once('connect', () => resolve({ socket, received }));
    socket.once('connect_error', reject);
  });
}

describe('event routing', () => {
  let api;
  let server;
  let clients;

  before(async () => {
    api = await startFakeApi(USERS);
    server = await startServer({ laravelApiUrl: api.url });
    clients = {
      guest: await open(server.baseUrl, { guest: true }),
      a: await open(server.baseUrl, { token: 'token-a' }),
      b: await open(server.baseUrl, { token: 'token-b', storeId: 10 }), // spoofed store id
      c: await open(server.baseUrl, { token: 'token-c' }),
    };
  });

  after(async () => {
    for (const { socket } of Object.values(clients || {})) {
      socket.close();
    }
    await server.close();
    await api.close();
  });

  // Send events, then a public sentinel. Emits reach each socket in order, so
  // once every client has the sentinel, anything else it was sent has arrived.
  async function deliver(payloads) {
    for (const { received } of Object.values(clients)) {
      received.length = 0;
    }
    const results = [];
    for (const payload of payloads) {
      results.push(await postEvent(server.baseUrl, payload));
    }
    const marker = `marker-${Date.now()}-${Math.random()}`;
    await postEvent(server.baseUrl, { event: SENTINEL, data: { id: 1, name: marker } });
    await Promise.all(Object.values(clients).map(({ received }) => new Promise((resolve) => {
      const check = () => (received.some((r) => r.event === SENTINEL && r.payload.name === marker)
        ? resolve()
        : setTimeout(check, 5));
      check();
    })));
    const got = {};
    for (const [name, { received }] of Object.entries(clients)) {
      got[name] = received.filter((r) => r.event !== SENTINEL).map((r) => r.event);
    }
    return { got, results };
  }

  test('a notification reaches only its user, never a guest or another user', async () => {
    const { got } = await deliver([{
      event: 'notification:created',
      data: { id: 5, user_id: 1, store_id: 10, title: 'Low stock', _target: { userId: 1 } },
    }]);
    assert.deepEqual(got, { guest: [], a: ['notification:created'], b: [], c: [] });
  });

  test('user-targeted money and customer events follow _target.userId', async () => {
    const events = ['payment:created', 'customer:updated', 'credit_account:created', 'cash_transaction:created'];
    const { got } = await deliver(events.map((event) => ({
      event,
      data: { id: 7, user_id: 2, store_id: 20, _target: { userId: 2 } },
    })));
    assert.deepEqual(got, { guest: [], a: [], b: events, c: [] });
  });

  test('an order goes only to its user, never to the store\'s other staff', async () => {
    const { got } = await deliver([{
      event: 'order:created',
      data: { id: 9, user_id: 1, store_id: 10, buyer_email: 'buyer@example.com', total: 100 },
    }]);
    assert.deepEqual(got, { guest: [], a: ['order:created'], b: [], c: [] });
  });

  test('a payload store_id alone reaches nobody', async () => {
    const { got } = await deliver([{ event: 'order:updated', data: { id: 9, store_id: 10, status: 'paid' } }]);
    assert.deepEqual(got, { guest: [], a: [], b: [], c: [] });
  });

  test('_target.storeId reaches the store\'s owner and assigned staff only', async () => {
    const { got } = await deliver([{ event: 'order:updated', data: { id: 9, _target: { storeId: 10 } } }]);
    assert.deepEqual(got, { guest: [], a: ['order:updated'], b: [], c: ['order:updated'] });
  });

  test('a store id sent by the client in the handshake grants nothing', async () => {
    const { got } = await deliver([{ event: 'order:updated', data: { id: 9, _target: { storeId: 10 } } }]);
    assert.equal(got.b.length, 0);
  });

  test('a role target reaches nobody', async () => {
    const { got } = await deliver([{ event: 'notification:created', data: { id: 9, _target: { role: 'vendor' } } }]);
    assert.deepEqual(got, { guest: [], a: [], b: [], c: [] });
  });

  test('a product event goes only to its vendor', async () => {
    const { got } = await deliver([{ event: 'product:updated', data: { id: 3, user_id: 2, name: 'Rice', cost: 40 } }]);
    assert.deepEqual(got, { guest: [], a: [], b: ['product:updated'], c: [] });
  });

  test('events with no target that are not public are dropped', async () => {
    const { got, results } = await deliver([
      { event: 'stock:updated', data: { productId: 3, newStock: 4 } },
      { event: 'product:deleted', data: { id: 3 } },
      { event: 'something:new', data: { secret_note: 'x' } },
      { event: 'notification:created', data: { id: 1, _target: { userId: 'not a valid id!' } } },
    ]);
    assert.deepEqual(got, { guest: [], a: [], b: [], c: [] });
    for (const { status, body } of results) {
      assert.equal(status, 200);
      assert.equal(body.delivered, false);
    }
  });

  test('allow-listed public events still reach everyone', async () => {
    const { got } = await deliver([
      { event: 'category:created', data: { id: 4, name: 'Drinks' } },
      { event: 'category:deleted', data: { id: 4 } },
    ]);
    for (const name of ['guest', 'a', 'b', 'c']) {
      assert.deepEqual(got[name], ['category:created', 'category:deleted'], name);
    }
  });

  test('routing data is not sent to clients', async () => {
    clients.a.received.length = 0;
    await deliver([{ event: 'notification:created', data: { id: 6, user_id: 1, _target: { userId: 1 } } }]);
    const delivered = clients.a.received.find((r) => r.event === 'notification:created');
    assert.ok(delivered);
    assert.equal(delivered.payload._target, undefined);
  });

  test('a batch is routed event by event', async () => {
    const body = { events: [
      { event: 'notification:created', data: { id: 8, _target: { userId: 2 } } },
      { event: 'stock:updated', data: { productId: 1, newStock: 0 } },
    ] };
    const json = JSON.stringify(body);
    const { sign } = require('./helpers');
    const res = await fetch(`${server.baseUrl}/webhook/batch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Webhook-Signature': sign(json) },
      body: json,
    });
    const out = await res.json();
    assert.deepEqual(out.results.map((r) => r.delivered), [true, false]);
  });
});

describe('socket sign-in', () => {
  test('a token the API rejects gets no connection', async () => {
    const api = await startFakeApi(USERS);
    const server = await startServer({ laravelApiUrl: api.url });
    try {
      await assert.rejects(open(server.baseUrl, { token: 'unknown' }));
    } finally {
      await server.close();
      await api.close();
    }
  });
});
