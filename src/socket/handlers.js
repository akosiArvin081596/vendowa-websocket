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
 * Who may receive each event. It mirrors who can read the record through
 * the Vendora API (VendoraPH/vendora-api):
 *
 * - target: the API names the recipient in `_target.userId`
 *   (NotificationService and the payment, customer, credit and cash
 *   observers).
 * - order: OrderController reads orders only where user_id is the caller
 *   (the user who rang it up, or the vendor for an online order), and
 *   StoreController's my-orders only where buyer_id is the caller. So an
 *   order goes to user:<user_id> and user:<buyer_id>, never to the store's
 *   other staff.
 * - store: active products are readable by the vendor's owner and staff (POS
 *   reads them by store), so these go to store:<vendor id> and to the
 *   product's own user. The vendor id is `_target.vendorId`, else the
 *   payload's `vendor_id`, else for product payloads `vendor.id`. An
 *   inactive product (`is_active: false`) is readable only by its own user
 *   (/products/my), so the store room gets only { id, is_active }.
 * - self: the payload's user_id (login and logout of that user).
 * - public: every socket, guests included. Categories are global and public
 *   (GET /categories).
 *
 * An event with no recipient, or not listed here and with no
 * `_target.userId`, is dropped.
 */
const EVENT_ROUTES = {
  [SYNC_EVENTS.NOTIFICATION_CREATED]: 'target',
  [SYNC_EVENTS.PAYMENT_CREATED]: 'target',
  [SYNC_EVENTS.PAYMENT_UPDATED]: 'target',
  [SYNC_EVENTS.CUSTOMER_CREATED]: 'target',
  [SYNC_EVENTS.CUSTOMER_UPDATED]: 'target',
  [SYNC_EVENTS.CUSTOMER_DELETED]: 'target',
  [SYNC_EVENTS.CREDIT_ACCOUNT_CREATED]: 'target',
  [SYNC_EVENTS.CREDIT_ACCOUNT_UPDATED]: 'target',
  [SYNC_EVENTS.CREDIT_ACCOUNT_DELETED]: 'target',
  [SYNC_EVENTS.CASH_TRANSACTION_CREATED]: 'target',
  [SYNC_EVENTS.ORDER_CREATED]: 'order',
  [SYNC_EVENTS.ORDER_UPDATED]: 'order',
  [SYNC_EVENTS.PRODUCT_CREATED]: 'store',
  [SYNC_EVENTS.PRODUCT_UPDATED]: 'store',
  [SYNC_EVENTS.PRODUCT_DELETED]: 'store',
  [SYNC_EVENTS.STOCK_UPDATED]: 'store',
  [SYNC_EVENTS.USER_LOGIN]: 'self',
  [SYNC_EVENTS.USER_LOGOUT]: 'self',
  [SYNC_EVENTS.CATEGORY_CREATED]: 'public',
  [SYNC_EVENTS.CATEGORY_UPDATED]: 'public',
  [SYNC_EVENTS.CATEGORY_DELETED]: 'public',
};

const PUBLIC_EVENTS = new Set(
  Object.keys(EVENT_ROUTES).filter((event) => EVENT_ROUTES[event] === 'public'),
);

function targetOf(data) {
  return data && typeof data._target === 'object' && data._target !== null ? data._target : {};
}

function addUser(rooms, value) {
  const id = normalizeId(value);
  if (id) {
    rooms.add(userRoom(id));
  }
}

function vendorIdOf(data, target) {
  const vendor = data && typeof data.vendor === 'object' && data.vendor !== null ? data.vendor : {};
  return normalizeId(target.vendorId)
    || normalizeId(data && data.vendor_id)
    || normalizeId(vendor.id);
}

/**
 * Work out the rooms an event goes to (see EVENT_ROUTES).
 */
function resolveRooms(event, data) {
  const payload = data && typeof data === 'object' ? data : {};
  const target = targetOf(payload);
  const rule = EVENT_ROUTES[event] || 'target';
  const rooms = new Set();

  switch (rule) {
    case 'public':
      rooms.add(PUBLIC_ROOM);
      break;
    case 'order':
      addUser(rooms, target.userId);
      addUser(rooms, payload.user_id);
      addUser(rooms, payload.buyer_id);
      break;
    case 'store': {
      const vendorId = vendorIdOf(payload, target);
      if (vendorId) {
        addUser(rooms, payload.user_id);
        if (payload.is_active === false) {
          const limited = { id: payload.id, is_active: false, _serverTimestamp: payload._serverTimestamp };
          return { rooms: [...rooms], limitedRooms: [storeRoom(vendorId)], limitedPayload: limited, source: rule };
        }
        rooms.add(storeRoom(vendorId));
      }
      break;
    }
    case 'self':
      addUser(rooms, payload.user_id);
      break;
    default:
      addUser(rooms, target.userId);
  }

  return { rooms: [...rooms], source: rule };
}

/**
 * Deliver an event only to the rooms it belongs to. `_target` is routing
 * information and is never sent to clients.
 */
function routeEvent(io, event, data) {
  const { rooms, limitedRooms = [], limitedPayload, source } = resolveRooms(event, data);
  if (!rooms.length && !limitedRooms.length) {
    return { delivered: false, rooms: 0, source };
  }

  const { _target, ...payload } = data || {};
  // One emit to the union of rooms, so a socket in several gets it once.
  if (rooms.length) {
    io.to(rooms).emit(event, payload);
  }
  // Rooms that may know only that the record changed; sockets that already
  // got the full payload above are left out.
  if (limitedRooms.length) {
    let limited = io.to(limitedRooms);
    if (rooms.length) {
      limited = limited.except(rooms);
    }
    limited.emit(event, limitedPayload);
  }
  const total = rooms.length + limitedRooms.length;
  logger.debug(`Routed ${event} to ${total} room(s) by ${source}`);
  return { delivered: true, rooms: total, source };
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
  EVENT_ROUTES,
  PUBLIC_EVENTS,
  resolveRooms,
  routeEvent,
  sendToUser,
  getConnectedClients,
};
