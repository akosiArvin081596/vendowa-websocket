const config = require('../config');
const logger = require('../utils/logger');
const { getRecentLogs } = require('../utils/log-store');
const { isDebugEnabled, tokensMatch, getFailureLimiter } = require('../utils/admin-auth');
const { PUBLIC_ROOM, normalizeId, userRoom, storeRoom, vendorIdsFromUser } = require('./rooms');

/**
 * Validate Sanctum token via Laravel API
 * @param {string} token - The Sanctum token
 * @returns {Promise<object|null>} User data or null if invalid
 */
async function validateTokenWithLaravel(token, cfg = config) {
  try {
    const response = await fetch(`${cfg.laravelApiUrl}/auth/me`, {
      method: 'GET',
      headers: {
        'Authorization': `Bearer ${token}`,
        'Accept': 'application/json',
      },
    });

    if (!response.ok) {
      console.log(`[DEBUG] Laravel API returned ${response.status}`);
      return null;
    }

    const data = await response.json();
    return data.user || data;
  } catch (err) {
    // Never log err.message here: a malformed token can end up inside it.
    const code = err && err.cause && err.cause.code ? ` (${err.cause.code})` : '';
    logger.error(`Error validating token with Laravel: ${err && err.name ? err.name : 'Error'}${code}`);
    return null;
  }
}

/**
 * Socket.io authentication middleware
 * Validates Sanctum token via Laravel API
 * Allows guest connections for public events only (see PUBLIC_EVENTS)
 */
function createSocketAuthenticator(cfg = config) {
  return (socket, next) => authenticateSocket(socket, next, cfg);
}

async function authenticateSocket(socket, next, cfg = config) {
  const token = socket.handshake.auth.token;
  const isGuest = socket.handshake.auth.guest === true;

  // Allow guest connections
  if (!token && isGuest) {
    socket.userId = `guest_${socket.id}`;
    socket.userRole = 'guest';
    socket.isGuest = true;
    // Silent guest connection — no log entry
    return next();
  }

  if (!token) {
    console.warn('[WARN] Socket connection rejected: No token provided');
    return next(new Error('Authentication token required'));
  }

  try {
    const user = await validateTokenWithLaravel(token, cfg);

    if (!user) {
      console.warn('[WARN] Socket authentication failed: Invalid or expired token');
      return next(new Error('Invalid or expired token'));
    }

    const userId = normalizeId(user.id);
    if (!userId) {
      console.warn('[WARN] Socket authentication failed: API returned no usable user id');
      return next(new Error('Invalid or expired token'));
    }

    // Attach user info to socket (all from the API's /auth/me answer)
    socket.userId = user.id;
    socket.roomUserId = userId;
    socket.vendorIds = vendorIdsFromUser(user);
    socket.userRole = user.role || user.user_type;
    socket.userEmail = user.email;
    socket.userName = user.name;
    socket.isGuest = false;

    // Auth success — connection log handled in setupSocketAuth
    next();
  } catch (err) {
    console.warn(`[WARN] Socket authentication failed: ${err.message}`);
    next(new Error('Invalid or expired token'));
  }
}

/**
 * Setup socket authentication and connection handling
 */
function setupSocketAuth(io, cfg = config) {
  // Apply authentication middleware
  io.use(createSocketAuthenticator(cfg));

  io.on('connection', async (socket) => {
    const userType = socket.isGuest ? 'GUEST' : 'USER';
    const userContext = {
      userId: socket.userId,
      userName: socket.userName,
      userEmail: socket.userEmail,
      userRole: socket.userRole,
      isGuest: socket.isGuest,
    };

    // Everyone gets public events. Private rooms only for sockets the API
    // authenticated through /auth/me; guests join none. The handshake's own
    // storeId is ignored: store rooms come from the API's store lists.
    socket.join(PUBLIC_ROOM);
    if (!socket.isGuest) {
      socket.join(userRoom(socket.roomUserId));
      for (const vendorId of socket.vendorIds) {
        socket.join(storeRoom(vendorId));
      }
    }

    // Simple connection log for authenticated users only
    if (!socket.isGuest) {
      logger.logWithContext(
        'INFO',
        `[CONNECTED] ${socket.userName} (${socket.userEmail}) connected`,
        userContext,
      );
    }

    // Handle ping for connection health check
    socket.on('ping', () => {
      socket.emit('pong', { timestamp: Date.now() });
    });

    // Handle disconnect
    socket.on('disconnect', async (reason) => {
      if (!socket.isGuest) {
        logger.logWithContext(
          'INFO',
          `[DISCONNECTED] ${socket.userName} (${socket.userEmail}) disconnected`,
          userContext,
        );
      }
    });

    const sendLogsSnapshot = () => {
      const logs = getRecentLogs();
      socket.emit('logs:initial', {
        status: 'ok',
        count: logs.length,
        logs,
      });
    };

    // The log stream is the socket side of /webhook/logs: it needs
    // DEBUG_ROUTES_ENABLED and the admin token, sent as { token }.
    let logsAuthorized = false;

    socket.on('logs:subscribe', (payload, ack) => {
      const reply = typeof ack === 'function' ? ack : () => {};
      if (!isDebugEnabled(cfg)) {
        return reply({ ok: false, error: 'Not found' });
      }
      const limiter = getFailureLimiter(cfg);
      const clientKey = socket.handshake.address || 'unknown';
      if (limiter.isBlocked(clientKey)) {
        reply({ ok: false, error: 'Too many attempts' });
        return socket.disconnect(true);
      }
      const provided = payload && typeof payload === 'object' ? payload.token : undefined;
      if (!tokensMatch(provided, cfg.adminToken)) {
        limiter.recordFailure(clientKey);
        console.warn('[WARN] Logs subscription rejected: invalid admin token');
        reply({ ok: false, error: 'Unauthorized' });
        // One try per connection, so the token can't be guessed over one socket.
        return socket.disconnect(true);
      }
      logsAuthorized = true;
      socket.join('logs-ui');
      reply({ ok: true });
      sendLogsSnapshot();
    });

    socket.on('logs:request', () => {
      if (logsAuthorized && isDebugEnabled(cfg)) {
        sendLogsSnapshot();
      }
    });

    socket.on('logs:unsubscribe', () => {
      logsAuthorized = false;
      socket.leave('logs-ui');
    });

    // Handle errors
    socket.on('error', (error) => {
      const errorMessage = error instanceof Error ? error.message : String(error);
      logger.logWithContext(
        'ERROR',
        `Socket error for user ${socket.userId}: ${errorMessage || 'Unknown error'}`,
        {
          ...userContext,
          error: error instanceof Error ? error.stack || error.message : errorMessage,
        },
      );
    });
  });
}

module.exports = { setupSocketAuth, authenticateSocket, createSocketAuthenticator };
