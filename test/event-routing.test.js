const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { io: connect } = require('socket.io-client');
const { startServer, startFakeApi, postEvent } = require('./helpers');

// Users as the API's /auth/me returns them. Vendor A (id 1) owns store 10,
// vendor B (id 2) owns store 20. Staff rows carry assigned_stores[].vendor_id.
const USERS = {
  'token-a': { id: 1, user_type: 'vendor', stores: [{ id: 10 }], assigned_stores: [] },
  'token-b': { id: 2, user_type: 'vendor', stores: [{ id: 20 }], assigned_stores: [] },
  'token-sa': { id: 3, user_type: 'staff', stores: [], assigned_stores: [{ id: 10, role: 'cashier', vendor_id: 1 }] },
  'token-sb': { id: 4, user_type: 'staff', stores: [], assigned_stores: [{ id: 20, role: 'manager', vendor_id: 2 }] },
  'token-buyer': { id: 5, user_type: 'buyer', stores: [], assigned_stores: [] },
  'token-buyer2': { id: 6, user_type: 'buyer', stores: [], assigned_stores: [] },
};

const NAMES = { a: 'token-a', b: 'token-b', sa: 'token-sa', sb: 'token-sb', buyer: 'token-buyer', buyer2: 'token-buyer2' };
const NOBODY = { guest: [], a: [], b: [], sa: [], sb: [], buyer: [], buyer2: [] };
const only = (recipients) => ({ ...NOBODY, ...recipients });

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
    clients = { guest: await open(server.baseUrl, { guest: true }) };
    for (const [name, token] of Object.entries(NAMES)) {
      // storeId in the handshake is a spoof attempt: it must grant nothing.
      clients[name] = await open(server.baseUrl, { token, storeId: 10 });
    }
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
  async function deliver(events) {
    for (const { received } of Object.values(clients)) {
      received.length = 0;
    }
    const results = [];
    for (const payload of events) {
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
    const payloads = {};
    for (const [name, { received }] of Object.entries(clients)) {
      const events = received.filter((r) => r.event !== SENTINEL);
      got[name] = events.map((r) => r.event);
      payloads[name] = events.map((r) => r.payload);
    }
    return { got, payloads, results };
  }

  test('a notification reaches only its user, never a guest or another user', async () => {
    const { got } = await deliver([{
      event: 'notification:created',
      data: { id: 5, user_id: 1, store_id: 10, title: 'Low stock', _target: { userId: 1 } },
    }]);
    assert.deepEqual(got, only({ a: ['notification:created'] }));
  });

  test('user-targeted money and customer events follow _target.userId', async () => {
    const events = ['payment:created', 'customer:updated', 'credit_account:created', 'cash_transaction:created'];
    const { got } = await deliver(events.map((event) => ({
      event,
      data: { id: 7, user_id: 2, store_id: 20, _target: { userId: 2 } },
    })));
    assert.deepEqual(got, only({ b: events }));
  });

  test('store A staff get store A product and stock events; store B staff and guests never do', async () => {
    const events = ['product:created', 'product:updated', 'product:deleted', 'stock:updated'];
    const { got } = await deliver([
      { event: 'product:created', data: { id: 3, user_id: 1, cost: 40, vendor: { id: 1 } } },
      { event: 'product:updated', data: { id: 3, user_id: 1, cost: 40, vendor: { id: 1 } } },
      { event: 'product:deleted', data: { id: 3, vendor_id: 1 } },
      { event: 'stock:updated', data: { productId: 3, newStock: 2, vendor_id: 1 } },
    ]);
    assert.deepEqual(got, only({ a: events, sa: events }));
  });

  test('an inactive product reaches staff only as { id, is_active }; its owner gets it in full', async () => {
    const { got, payloads } = await deliver([{
      event: 'product:updated',
      data: { id: 8, user_id: 1, is_active: false, cost: 55, vendor: { id: 1 } },
    }]);
    assert.deepEqual(got, only({ a: ['product:updated'], sa: ['product:updated'] }));
    assert.equal(payloads.a[0].cost, 55);
    assert.deepEqual(Object.keys(payloads.sa[0]).sort(), ['_serverTimestamp', 'id', 'is_active']);
  });

  test('store events without a vendor id are dropped', async () => {
    const { got, results } = await deliver([
      { event: 'stock:updated', data: { productId: 3, newStock: 4 } },
      { event: 'product:deleted', data: { id: 3 } },
    ]);
    assert.deepEqual(got, NOBODY);
    assert.deepEqual(results.map((r) => r.body.delivered), [false, false]);
  });

  test('an order rung up by store A staff reaches that staff member, never store B or guests', async () => {
    const { got } = await deliver([{ event: 'order:created', data: { id: 9, user_id: 3, store_id: 10, total: 100 } }]);
    assert.deepEqual(got, only({ sa: ['order:created'] }));
  });

  test('an order reaches only the users the API lets read it (its user and its buyer)', async () => {
    const { got } = await deliver([{
      event: 'order:updated',
      data: { id: 10, user_id: 1, store_id: 10, buyer_id: 5, buyer_email: 'buyer@example.com', status: 'paid' },
    }]);
    assert.deepEqual(got, only({ a: ['order:updated'], buyer: ['order:updated'] }));
  });

  test('a buyer gets only their own orders', async () => {
    const { got, payloads } = await deliver([
      { event: 'order:created', data: { id: 11, user_id: 2, store_id: 20, buyer_id: 6 } },
      { event: 'order:created', data: { id: 12, user_id: 1, store_id: 10, buyer_id: 5 } },
    ]);
    assert.deepEqual(payloads.buyer.map((p) => p.id), [12]);
    assert.deepEqual(payloads.buyer2.map((p) => p.id), [11]);
    assert.deepEqual(got.guest, []);
  });

  test('a store id in the payload or the handshake grants nothing', async () => {
    const { got } = await deliver([{ event: 'order:updated', data: { id: 9, store_id: 10, status: 'paid' } }]);
    assert.deepEqual(got, NOBODY);
  });

  test('unknown events and invalid targets are dropped', async () => {
    const { got, results } = await deliver([
      { event: 'something:new', data: { secret_note: 'x', user_id: 1 } },
      { event: 'notification:created', data: { id: 1, _target: { userId: 'not a valid id!' } } },
      { event: 'notification:created', data: { id: 1, _target: { role: 'vendor' } } },
    ]);
    assert.deepEqual(got, NOBODY);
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
    for (const name of Object.keys(NOBODY)) {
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

  test('a staff member removed from a store doesn\'t join its room on the next connection', async () => {
    const users = { 'token-staff': { id: 7, user_type: 'staff', stores: [], assigned_stores: [{ id: 10, role: 'cashier', vendor_id: 1 }] } };
    const api = await startFakeApi(users);
    const server = await startServer({ laravelApiUrl: api.url });
    const stockFor = (received) => received.filter((r) => r.event === 'stock:updated').length;
    try {
      const before = await open(server.baseUrl, { token: 'token-staff' });
      await postEvent(server.baseUrl, { event: 'stock:updated', data: { productId: 1, newStock: 3, vendor_id: 1 } });
      await new Promise((r) => setTimeout(r, 100));
      assert.equal(stockFor(before.received), 1);
      before.socket.close();

      users['token-staff'].assigned_stores = [];
      const after = await open(server.baseUrl, { token: 'token-staff' });
      const guest = await open(server.baseUrl, { guest: true });
      await postEvent(server.baseUrl, { event: 'stock:updated', data: { productId: 1, newStock: 2, vendor_id: 1 } });
      await postEvent(server.baseUrl, { event: 'category:updated', data: { id: 1 } });
      await new Promise((resolve) => {
        const check = () => (after.received.some((r) => r.event === 'category:updated') ? resolve() : setTimeout(check, 5));
        check();
      });
      assert.equal(stockFor(after.received), 0);
      after.socket.close();
      guest.socket.close();
    } finally {
      await server.close();
      await api.close();
    }
  });
});
