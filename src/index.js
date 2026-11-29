require('dotenv').config();

process.env.TZ = process.env.TZ || 'Asia/Manila';

const config = require('./config');
const { createApp } = require('./app');
const { isDebugEnabled, MIN_ADMIN_TOKEN_LENGTH, MIN_DISTINCT_CHARACTERS } = require('./utils/admin-auth');
const logger = require('./utils/logger');

// Validate required config
if (!config.webhookSecret) {
  logger.error('WEBHOOK_SECRET is required. Check your .env file.');
  process.exit(1);
}

if (config.debugRoutesEnabled && !isDebugEnabled(config)) {
  logger.warn(`DEBUG_ROUTES_ENABLED is true but ADMIN_TOKEN is missing or weak (it needs at least ${MIN_ADMIN_TOKEN_LENGTH} characters, ${MIN_DISTINCT_CHARACTERS} of them different), so the debug and logs routes stay off.`);
} else if (isDebugEnabled(config)) {
  logger.warn('Debug and logs routes are ON (DEBUG_ROUTES_ENABLED=true). They require ADMIN_TOKEN.');
}

console.log(`[INFO] Laravel API URL: ${config.laravelApiUrl}`);

// Create Express app and HTTP server
const { httpServer } = createApp(config);

// Start server
httpServer.listen(config.port, () => {
  console.log(`[INFO] Vendora WebSocket Server running on port ${config.port}`);
  console.log(`[INFO] WebSocket endpoint: ws://localhost:${config.port}`);
  console.log(`[INFO] Webhook endpoint: http://localhost:${config.port}/webhook/events`);
});

// Graceful shutdown
process.on('SIGTERM', () => {
  logger.info('SIGTERM received. Shutting down...');
  httpServer.close(() => {
    logger.info('Server closed');
    process.exit(0);
  });
});

process.on('SIGINT', () => {
  logger.info('SIGINT received. Shutting down...');
  httpServer.close(() => {
    logger.info('Server closed');
    process.exit(0);
  });
});
