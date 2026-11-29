const logger = require('../utils/logger');
const { PUBLIC_ROOM, normalizeId, userRoom, storeRoom } = require('./rooms');

/**
 * Event types the Vendora API sends (app/Observers, AuthController,
 * NotificationService).
 */
const SYNC_EVENTS = {
  // User events
  USER_LOGIN: 'user:login',
  USER_LOGOUT: 'user:logout',

  // Product events
  PRODUCT_CREATED: 'product:created',
  PRODUCT_UPDATED: 'product:updated',
  PRODUCT_DELETED: 'product:deleted',
  STOCK_UPDATED: 'stock:updated',

  // Order events
  ORDER_CREATED: 'order:created',
  ORDER_UPDATED: 'order:updated',

  // Category events
  CATEGORY_CREATED: 'category:created',
  CATEGORY_UPDATED: 'category:updated',
  CATEGORY_DELETED: 'category:deleted',

  // Payment, customer, credit and cash events
  PAYMENT_CREATED: 'payment:created',
  PAYMENT_UPDATED: 'payment:updated',
  CUSTOMER_CREATED: 'customer:created',
  CUSTOMER_UPDATED: 'customer:updated',
  CUSTOMER_DELETED: 'customer:deleted',
  CREDIT_ACCOUNT_CREATED: 'credit_account:created',
  CREDIT_ACCOUNT_UPDATED: 'credit_account:updated',
  CREDIT_ACCOUNT_DELETED: 'credit_account:deleted',
  CASH_TRANSACTION_CREATED: 'cash_transaction:created',

  // Notifications
  NOTIFICATION_CREATED: 'notification:created',
};

/**
 * Events every socket may receive, guests included. Only events whose
 * payload is public catalogue data belong here: categories are global and
 * readable without sign-in (GET /categories).
 */
const PUBLIC_EVENTS = new Set([
  SYNC_EVENTS.CATEGORY_CREATED,
  SYNC_EVENTS.CATEGORY_UPDATED,
  SYNC_EVENTS.CATEGORY_DELETED,
]);

/**
 * Work out the rooms an event goes to.
 * 1. An explicit `_target` ({ userId, storeId, storeIds }) wins.
 * 2. Otherwise the payload's owner fields user_id and vendor_id (user rooms).
 *    A payload's store_id is never used: the API lets only an order's own
 *    user read it, so store rooms are reached only through `_target`.
 * 3. Otherwise an allow-listed public event goes to everyone.
 * 4. Otherwise nobody: the event is dropped.
 */
function resolveRooms(event, data) {
  const rooms = new Set();
  const target = data && typeof data._target === 'object' && data._target !== null
    ? data._target
    : null;

  if (target) {
    const userId = normalizeId(target.userId);
    if (userId) {
      rooms.add(userRoom(userId));
    }
    const storeIds = [target.storeId, ...(Array.isArray(target.storeIds) ? target.storeIds : [])];
    for (const value of storeIds) {
      const storeId = normalizeId(value);
      if (storeId) {
        rooms.add(storeRoom(storeId));
      }
    }
    return { rooms: [...rooms], source: 'target' };
  }

  if (data && typeof data === 'object') {
    for (const field of ['user_id', 'userId', 'vendor_id', 'vendorId']) {
      const id = normalizeId(data[field]);
      if (id) {
        rooms.add(userRoom(id));
      }
    }
  }
  if (rooms.size) {
    return { rooms: [...rooms], source: 'payload' };
  }

  if (PUBLIC_EVENTS.has(event)) {
    return { rooms: [PUBLIC_ROOM], source: 'public' };
  }

  return { rooms: [], source: 'none' };
}

/**
 * Deliver an event only to the rooms it belongs to. `_target` is routing
 * information and is never sent to clients.
 */
function routeEvent(io, event, data) {
  const { rooms, source } = resolveRooms(event, data);
  if (!rooms.length) {
    return { delivered: false, rooms: 0, source };
  }

  const { _target, ...payload } = data || {};
  // One emit to the union of rooms, so a socket in several gets it once.
  io.to(rooms).emit(event, payload);
  logger.debug(`Routed ${event} to ${rooms.length} room(s) by ${source}`);
  return { delivered: true, rooms: rooms.length, source };
}

/**
 * Send event to specific user
 */
function sendToUser(io, userId, event, data) {
  logger.debug(`Sending ${event} to user ${userId}`);
  io.to(userRoom(userId)).emit(event, data);
}

/**
 * Get connected clients count
 */
async function getConnectedClients(io) {
  const sockets = await io.fetchSockets();
  return {
    total: sockets.length,
    users: [...new Set(sockets.map(s => s.userId))],
  };
}

module.exports = {
  SYNC_EVENTS,
  PUBLIC_EVENTS,
  resolveRooms,
  routeEvent,
  sendToUser,
  getConnectedClients,
};
