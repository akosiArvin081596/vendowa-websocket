const logger = require('../utils/logger');

/**
 * Event types that can be broadcast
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

  // Payment events
  PAYMENT_CREATED: 'payment:created',
  PAYMENT_UPDATED: 'payment:updated',

  // Customer events
  CUSTOMER_CREATED: 'customer:created',
  CUSTOMER_UPDATED: 'customer:updated',
  CUSTOMER_DELETED: 'customer:deleted',

  // Credit account events
  CREDIT_ACCOUNT_CREATED: 'credit_account:created',
  CREDIT_ACCOUNT_UPDATED: 'credit_account:updated',
  CREDIT_ACCOUNT_DELETED: 'credit_account:deleted',

  // Cash transaction events
  CASH_TRANSACTION_CREATED: 'cash_transaction:created',

  // Persistent notification events
  NOTIFICATION_CREATED: 'notification:created',
  NOTIFICATION_READ: 'notification:read',
  NOTIFICATION_READ_ALL: 'notification:read_all',

  // System notification (legacy transient)
  NOTIFICATION: 'notification',
};

/**
 * Broadcast an event to all connected clients
 */
async function broadcastEvent(io, event, data) {
  // Get clients in broadcast room
  const broadcastRoom = io.sockets.adapter.rooms.get('broadcast');
  const clientCount = broadcastRoom ? broadcastRoom.size : 0;

  // Console-only debug for broadcast internals
  console.log(`[BROADCAST] ${event} -> ${clientCount} clients`);

  io.to('broadcast').emit(event, data);
}

/**
 * Send event to specific user
 */
function sendToUser(io, userId, event, data) {
  logger.debug(`Sending ${event} to user ${userId}`);
  io.to(`user:${userId}`).emit(event, data);
}

/**
 * Send event to users with specific role
 */
function sendToRole(io, role, event, data) {
  logger.debug(`Sending ${event} to role ${role}`);
  io.to(`role:${role}`).emit(event, data);
}

/**
 * Send event to users in a specific store
 */
function sendToStore(io, storeId, event, data) {
  logger.debug(`Sending ${event} to store ${storeId}`);
  io.to(`store:${storeId}`).emit(event, data);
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
  broadcastEvent,
  sendToUser,
  sendToRole,
  sendToStore,
  getConnectedClients,
};
