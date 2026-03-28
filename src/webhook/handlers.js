const { broadcastEvent, sendToUser, sendToRole, sendToStore, SYNC_EVENTS } = require('../socket/handlers');
const logger = require('../utils/logger');

/**
 * Build a human-readable log message for known event types.
 * Returns null for unknown events (falls back to generic log).
 */
function formatEventLog(event, data) {
  const u = (val) => val || 'unknown';

  switch (event) {
    case SYNC_EVENTS.USER_LOGIN:
      return {
        tag: 'LOGIN',
        message: `User "${u(data.name)}" (${u(data.email)}) logged in [${u(data.user_type)}]`,
        context: { userId: data.user_id, email: data.email, name: data.name, role: data.user_type },
      };
    case SYNC_EVENTS.USER_LOGOUT:
      return {
        tag: 'LOGOUT',
        message: `User "${u(data.name)}" (${u(data.email)}) logged out`,
        context: { userId: data.user_id, email: data.email, name: data.name },
      };
    case SYNC_EVENTS.PRODUCT_CREATED:
      return {
        tag: 'PRODUCT',
        message: `Product created: "${u(data.name)}" (ID: ${u(data.id)})`,
        context: { productId: data.id, userId: data.user_id },
      };
    case SYNC_EVENTS.PRODUCT_UPDATED:
      return {
        tag: 'PRODUCT',
        message: `Product updated: "${u(data.name)}" (ID: ${u(data.id)})`,
        context: { productId: data.id, userId: data.user_id },
      };
    case SYNC_EVENTS.PRODUCT_DELETED:
      return {
        tag: 'PRODUCT',
        message: `Product deleted: ID ${u(data.id)}`,
        context: { productId: data.id, userId: data.user_id },
      };
    case SYNC_EVENTS.STOCK_UPDATED:
      return {
        tag: 'STOCK',
        message: `Stock updated for product ID ${u(data.product_id)}: ${data.old_quantity ?? '?'} -> ${data.new_quantity ?? data.quantity ?? '?'}`,
        context: { productId: data.product_id, userId: data.user_id },
      };
    case SYNC_EVENTS.ORDER_CREATED:
      return {
        tag: 'ORDER',
        message: `Order created: #${u(data.order_number || data.id)}`,
        context: { orderId: data.id, userId: data.user_id },
      };
    case SYNC_EVENTS.ORDER_UPDATED:
      return {
        tag: 'ORDER',
        message: `Order updated: #${u(data.order_number || data.id)} -> ${u(data.status)}`,
        context: { orderId: data.id, userId: data.user_id },
      };
    case SYNC_EVENTS.CATEGORY_CREATED:
      return {
        tag: 'CATEGORY',
        message: `Category created: "${u(data.name)}" (ID: ${u(data.id)})`,
        context: { categoryId: data.id, userId: data.user_id },
      };
    case SYNC_EVENTS.CATEGORY_UPDATED:
      return {
        tag: 'CATEGORY',
        message: `Category updated: "${u(data.name)}" (ID: ${u(data.id)})`,
        context: { categoryId: data.id, userId: data.user_id },
      };
    case SYNC_EVENTS.CATEGORY_DELETED:
      return {
        tag: 'CATEGORY',
        message: `Category deleted: ID ${u(data.id)}`,
        context: { categoryId: data.id, userId: data.user_id },
      };
    case SYNC_EVENTS.PAYMENT_CREATED:
      return {
        tag: 'PAYMENT',
        message: `Payment created: ID ${u(data.id)} (${u(data.payment_method)})`,
        context: { paymentId: data.id, userId: data.user_id },
      };
    case SYNC_EVENTS.PAYMENT_UPDATED:
      return {
        tag: 'PAYMENT',
        message: `Payment updated: ID ${u(data.id)} -> ${u(data.status)}`,
        context: { paymentId: data.id, userId: data.user_id },
      };
    case SYNC_EVENTS.CUSTOMER_CREATED:
      return {
        tag: 'CUSTOMER',
        message: `Customer created: "${u(data.name)}" (ID: ${u(data.id)})`,
        context: { customerId: data.id, userId: data.user_id },
      };
    case SYNC_EVENTS.CUSTOMER_UPDATED:
      return {
        tag: 'CUSTOMER',
        message: `Customer updated: "${u(data.name)}" (ID: ${u(data.id)})`,
        context: { customerId: data.id, userId: data.user_id },
      };
    case SYNC_EVENTS.CUSTOMER_DELETED:
      return {
        tag: 'CUSTOMER',
        message: `Customer deleted: ID ${u(data.id)}`,
        context: { customerId: data.id, userId: data.user_id },
      };
    case SYNC_EVENTS.CREDIT_ACCOUNT_CREATED:
      return {
        tag: 'CREDIT',
        message: `Credit account created: "${u(data.customer_name || data.name)}" (ID: ${u(data.id)})`,
        context: { creditAccountId: data.id, userId: data.user_id },
      };
    case SYNC_EVENTS.CREDIT_ACCOUNT_UPDATED:
      return {
        tag: 'CREDIT',
        message: `Credit account updated: ID ${u(data.id)}`,
        context: { creditAccountId: data.id, userId: data.user_id },
      };
    case SYNC_EVENTS.CREDIT_ACCOUNT_DELETED:
      return {
        tag: 'CREDIT',
        message: `Credit account deleted: ID ${u(data.id)}`,
        context: { creditAccountId: data.id, userId: data.user_id },
      };
    case SYNC_EVENTS.CASH_TRANSACTION_CREATED:
      return {
        tag: 'CASH',
        message: `Cash transaction: ${u(data.type)} of ${u(data.amount)}`,
        context: { transactionId: data.id, userId: data.user_id },
      };
    case SYNC_EVENTS.NOTIFICATION_CREATED:
      return {
        tag: 'NOTIFICATION',
        message: `[${u(data.type)}] ${u(data.title)} -> User ${u(data.user_id)}`,
        context: { userId: data.user_id, notificationType: data.type, severity: data.severity },
      };
    case SYNC_EVENTS.NOTIFICATION_READ:
      return {
        tag: 'NOTIFICATION',
        message: `Notification ${u(data.id)} marked as read -> User ${u(data.user_id)}`,
        context: { userId: data.user_id, notificationId: data.id },
      };
    case SYNC_EVENTS.NOTIFICATION_READ_ALL:
      return {
        tag: 'NOTIFICATION',
        message: `All notifications marked as read -> User ${u(data.user_id)}`,
        context: { userId: data.user_id },
      };
    case SYNC_EVENTS.NOTIFICATION:
      return {
        tag: 'NOTIFICATION',
        message: `System notification: ${u(data.title || data.message)}`,
        context: { userId: data.user_id },
      };
    default:
      return null;
  }
}

/**
 * Handle incoming webhook event and broadcast to connected clients
 */
function handleWebhookEvent(io, event, data) {
  // Validate event type
  const validEvents = Object.values(SYNC_EVENTS);

  if (!validEvents.includes(event)) {
    logger.warn(`Unknown event type received: ${event}`);
  }

  // Log a descriptive message for the event
  const formatted = formatEventLog(event, data);
  if (formatted) {
    logger.logWithContext('INFO', `[${formatted.tag}] ${formatted.message}`, formatted.context);
  } else {
    logger.info(`[WEBHOOK] Event: ${event}`, JSON.stringify(data).substring(0, 300));
  }

  // Add server timestamp to event data
  const enrichedData = {
    ...data,
    _serverTimestamp: Date.now(),
  };

  // Extract and remove internal routing metadata before sending to clients
  const { _target, ...clientData } = enrichedData;

  // Route based on target metadata from Laravel
  if (_target?.userId) {
    sendToUser(io, _target.userId, event, clientData);
  } else if (_target?.storeId) {
    sendToStore(io, _target.storeId, event, clientData);
  } else if (_target?.role) {
    sendToRole(io, _target.role, event, clientData);
  } else {
    // Default: broadcast to all (existing behavior)
    broadcastEvent(io, event, clientData);
  }

  return {
    broadcasted: true,
    event,
    timestamp: enrichedData._serverTimestamp
  };
}

module.exports = { handleWebhookEvent };
