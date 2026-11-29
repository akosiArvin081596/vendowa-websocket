const express = require('express');
const { createServer } = require('http');
const config = require('./config');
const { version } = require('../package.json');
const { initializeSocketServer } = require('./socket');
const createWebhookRoutes = require('./webhook/routes');
const logger = require('./utils/logger');

/**
 * Build the Express app, HTTP server and Socket.io server (not listening yet).
 */
function createApp(cfg = config) {
  const app = express();
  const httpServer = createServer(app);

  // Initialize Socket.io
  const io = initializeSocketServer(httpServer, cfg);

  // Basic middleware - capture raw body for webhook signature verification
  app.use(express.json({
    verify: (req, res, buf) => {
      req.rawBody = buf.toString();
    }
  }));

  // CORS for REST endpoints
  app.use((req, res, next) => {
    res.header('Access-Control-Allow-Origin', '*');
    res.header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.header('Access-Control-Allow-Headers', 'Content-Type, X-Webhook-Signature');
    if (req.method === 'OPTIONS') {
      return res.sendStatus(200);
    }
    next();
  });

  // Root endpoint
  app.get('/', (req, res) => {
    res.json({
      name: 'Vendora WebSocket Server',
      version,
      status: 'running',
      endpoints: {
        websocket: `ws://localhost:${cfg.port}`,
        health: '/webhook/health',
        events: '/webhook/events (POST)',
      },
    });
  });

  // Webhook routes
  app.use('/webhook', createWebhookRoutes(io, cfg));

  // Error handler
  app.use((err, req, res, next) => {
    logger.error('Unhandled error:', err);
    res.status(500).json({
      success: false,
      error: 'Internal server error'
    });
  });

  return { app, httpServer, io };
}

module.exports = { createApp };
