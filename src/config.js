require('dotenv').config();

module.exports = {
  port: process.env.PORT || 3001,
  laravelApiUrl: process.env.LARAVEL_API_URL || 'http://localhost:8000/api',
  webhookSecret: process.env.WEBHOOK_SECRET,
  corsOrigins: process.env.CORS_ORIGINS || '*',
  // /webhook/debug and /webhook/logs stay off unless this is exactly "true".
  debugRoutesEnabled: process.env.DEBUG_ROUTES_ENABLED === 'true',
  // Shared admin token for the debug routes (at least 32 characters).
  adminToken: process.env.ADMIN_TOKEN || '',
};
