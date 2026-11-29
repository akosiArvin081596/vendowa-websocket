const crypto = require('crypto');
const config = require('../config');
const logger = require('../utils/logger');

/**
 * HMAC signature verification middleware
 * Verifies that webhook requests come from authorized source (Laravel)
 */
function createVerifySignature(cfg = config) {
  return (req, res, next) => verify(cfg, req, res, next);
}

function verify(cfg, req, res, next) {
  const signature = req.headers['x-webhook-signature'];

  if (!signature) {
    logger.warn('Webhook rejected: Missing signature header');
    return res.status(401).json({
      success: false,
      error: 'Missing webhook signature'
    });
  }

  if (!cfg.webhookSecret) {
    logger.error('Webhook secret not configured');
    return res.status(500).json({
      success: false,
      error: 'Server configuration error'
    });
  }

  // Calculate expected signature using raw body (preserves exact JSON from Laravel)
  const payload = req.rawBody || JSON.stringify(req.body);
  const expectedSignature = crypto
    .createHmac('sha256', cfg.webhookSecret)
    .update(payload)
    .digest('hex');

  // Debug logging (console only — not shown in logs UI)
  console.log('[DEBUG] Webhook signature check:', {
    payloadLength: payload.length,
    hasRawBody: !!req.rawBody,
  });

  // Compare signatures (timing-safe). Only a full 64-character hex digest is
  // accepted, so trailing characters can't ride along on a valid prefix.
  const isHexDigest = typeof signature === 'string' && /^[0-9a-f]{64}$/i.test(signature);
  const signatureBuffer = Buffer.from(isHexDigest ? signature : '', 'hex');
  const expectedBuffer = Buffer.from(expectedSignature, 'hex');

  if (!isHexDigest ||
      signatureBuffer.length !== expectedBuffer.length ||
      !crypto.timingSafeEqual(signatureBuffer, expectedBuffer)) {
    logger.warn('Webhook rejected: Invalid signature');
    return res.status(401).json({
      success: false,
      error: 'Invalid webhook signature'
    });
  }

  // Silent — signature OK
  next();
}

/**
 * Generate signature for testing
 */
function generateSignature(payload) {
  const payloadString = typeof payload === 'string'
    ? payload
    : JSON.stringify(payload);

  return crypto
    .createHmac('sha256', config.webhookSecret)
    .update(payloadString)
    .digest('hex');
}

const verifySignature = createVerifySignature(config);

module.exports = { verifySignature, createVerifySignature, generateSignature };
