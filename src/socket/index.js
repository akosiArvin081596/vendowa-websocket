const { Server } = require('socket.io');
const config = require('../config');
const { setupSocketAuth } = require('./auth');
const logger = require('../utils/logger');
const { onLog } = require('../utils/log-store');

/**
 * Initialize Socket.io server
 */
function initializeSocketServer(httpServer, cfg = config) {
  const corsOrigins = cfg.corsOrigins === '*'
    ? '*'
    : cfg.corsOrigins.split(',').map(o => o.trim());

  const io = new Server(httpServer, {
    cors: {
      origin: corsOrigins,
      methods: ['GET', 'POST'],
      credentials: true,
    },
    pingTimeout: 60000,
    pingInterval: 25000,
    transports: ['websocket', 'polling'],
  });

  // Setup authentication and handlers
  setupSocketAuth(io, cfg);

  const stopLogStream = onLog((entry) => {
    io.to('logs-ui').emit('logs:new', entry);
  });
  httpServer.on('close', stopLogStream);

  console.log('[INFO] Socket.io server initialized');

  return io;
}

module.exports = { initializeSocketServer };
