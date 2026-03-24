const logger = require('../utils/logger');

const rateLimits = new Map();
const WINDOW_MS = 60000; // 1 minute
const MAX_REQUESTS = 300; // 300 requests per minute per IP

/**
 * Simple in-memory rate limiting middleware for webhook endpoints.
 * Limits requests per IP address within a sliding time window.
 */
function rateLimit(req, res, next) {
  const ip = req.ip || req.connection.remoteAddress;
  const now = Date.now();

  if (!rateLimits.has(ip)) {
    rateLimits.set(ip, { count: 1, resetTime: now + WINDOW_MS });
    return next();
  }

  const entry = rateLimits.get(ip);

  // Reset window if expired
  if (now > entry.resetTime) {
    entry.count = 1;
    entry.resetTime = now + WINDOW_MS;
    return next();
  }

  entry.count++;

  if (entry.count > MAX_REQUESTS) {
    logger.warn(`Rate limit exceeded for IP: ${ip} (${entry.count} requests in window)`);
    return res.status(429).json({
      success: false,
      error: 'Rate limit exceeded. Please try again later.',
    });
  }

  next();
}

// Periodic cleanup to prevent memory leaks from stale entries
setInterval(() => {
  const now = Date.now();
  for (const [ip, entry] of rateLimits) {
    if (now > entry.resetTime) {
      rateLimits.delete(ip);
    }
  }
}, 5 * 60 * 1000); // Every 5 minutes

module.exports = { rateLimit };
