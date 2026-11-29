const crypto = require('crypto');

const MIN_ADMIN_TOKEN_LENGTH = 32;
// Rejects obviously weak tokens such as 32 copies of one character.
const MIN_DISTINCT_CHARACTERS = 10;
const MAX_FAILURES = 10;
const FAILURE_WINDOW_MS = 15 * 60 * 1000;

function isStrongToken(token) {
  return typeof token === 'string'
    && token.length >= MIN_ADMIN_TOKEN_LENGTH
    && new Set(token).size >= MIN_DISTINCT_CHARACTERS;
}

/**
 * Debug routes are on only when explicitly enabled and a long enough admin
 * token is configured. Anything else keeps them off.
 */
function isDebugEnabled(cfg) {
  return cfg.debugRoutesEnabled === true && isStrongToken(cfg.adminToken);
}

/**
 * Wrong-token attempts per client address (HTTP and socket together): after
 * MAX_FAILURES in FAILURE_WINDOW_MS the client gets 429 until the window ends.
 * Behind nginx every client shares one address, so this is a global limit.
 */
function createFailureLimiter({ maxFailures = MAX_FAILURES, windowMs = FAILURE_WINDOW_MS, now = Date.now } = {}) {
  const failures = new Map();

  const current = (key) => {
    const entry = failures.get(key);
    if (entry && now() - entry.start >= windowMs) {
      failures.delete(key);
      return null;
    }
    return entry || null;
  };

  return {
    isBlocked(key) {
      const entry = current(key);
      return Boolean(entry && entry.count >= maxFailures);
    },
    recordFailure(key) {
      const entry = current(key);
      if (entry) {
        entry.count += 1;
      } else {
        if (failures.size >= 10000) {
          failures.clear();
        }
        failures.set(key, { start: now(), count: 1 });
      }
    },
  };
}

const limiters = new WeakMap();

function getFailureLimiter(cfg) {
  if (!limiters.has(cfg)) {
    limiters.set(cfg, createFailureLimiter(cfg.adminFailureLimit));
  }
  return limiters.get(cfg);
}

/**
 * Constant-time token comparison. Both sides are hashed first so the
 * comparison takes the same time whatever the provided token's length.
 */
function tokensMatch(provided, expected) {
  if (typeof provided !== 'string' || typeof expected !== 'string' || !provided || !expected) {
    return false;
  }
  const a = crypto.createHash('sha256').update(provided).digest();
  const b = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

/**
 * Read the admin token from X-Admin-Token or Authorization: Bearer.
 */
function extractAdminToken(req) {
  const header = req.headers['x-admin-token'];
  if (typeof header === 'string' && header) {
    return header;
  }
  const auth = req.headers.authorization;
  if (typeof auth === 'string') {
    const match = auth.match(/^Bearer\s+(.+)$/i);
    if (match) {
      return match[1].trim();
    }
  }
  return null;
}

/**
 * Disabled: fall through to the normal 404, as for any unknown path.
 */
function requireDebugEnabled(cfg) {
  return (req, res, next) => {
    if (!isDebugEnabled(cfg)) {
      return next('route');
    }
    res.set('Cache-Control', 'no-store');
    next();
  };
}

/**
 * Disabled: 404. Enabled: 401 unless the admin token matches.
 */
function requireAdminToken(cfg, logger) {
  return (req, res, next) => {
    if (!isDebugEnabled(cfg)) {
      return next('route');
    }
    res.set('Cache-Control', 'no-store');
    const limiter = getFailureLimiter(cfg);
    const clientKey = req.socket.remoteAddress || 'unknown';
    if (limiter.isBlocked(clientKey)) {
      return res.status(429).json({ success: false, error: 'Too many attempts' });
    }
    if (!tokensMatch(extractAdminToken(req), cfg.adminToken)) {
      limiter.recordFailure(clientKey);
      if (logger) {
        logger.warn(`[ADMIN] Rejected unauthenticated request to ${req.baseUrl}${req.path}`);
      }
      res.set('WWW-Authenticate', 'Bearer');
      return res.status(401).json({ success: false, error: 'Unauthorized' });
    }
    next();
  };
}

module.exports = {
  MIN_ADMIN_TOKEN_LENGTH,
  MIN_DISTINCT_CHARACTERS,
  isStrongToken,
  isDebugEnabled,
  createFailureLimiter,
  getFailureLimiter,
  tokensMatch,
  extractAdminToken,
  requireDebugEnabled,
  requireAdminToken,
};
