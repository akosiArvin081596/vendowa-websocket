const REDACTED = '[REDACTED]';
const MAX_DEPTH = 6;
// Long strings are cut before any pattern runs, so redaction stays fast
// whatever a request puts into a log line.
const MAX_STRING_LENGTH = 4000;

// Field names whose values are never kept in the log store.
const SENSITIVE_KEY = /(token|secret|password|passwd|authorization|api[_-]?key|signature|cookie|session|credential|private[_-]?key)|(^|[_-])(pwd|otp)([_-]|$)/i;

// All patterns are anchored so each match attempt is linear in its input.
// Authorization: Bearer <token>, Basic <creds>, Token <token>
const AUTH_SCHEME = /\b(Bearer|Basic|Token)\s+[A-Za-z0-9\-._~+/=|]+/gi;
// Laravel Sanctum personal access tokens: "<id>|<40+ chars>"
const SANCTUM = /\b\d+\|[A-Za-z0-9_-]{20,}/g;
// JWTs, unsigned ones included
const JWT = /(?<![\w-])eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g;
// key=value, key: value, "key":"value", \"key\":\"value\" (key checked in the replacer)
const KEY_VALUE = /(?<![\w-])([\w-]+)(\\?["']?\s*[:=]\s*)(?:"([^"\\\n]*)"|'([^'\\\n]*)'|(\\?["']?)([^"'\s,;&}\\]+))/g;

function truncate(value) {
  return value.length > MAX_STRING_LENGTH
    ? `${value.slice(0, MAX_STRING_LENGTH)}…[truncated]`
    : value;
}

function redactString(value) {
  return value
    .replace(AUTH_SCHEME, `$1 ${REDACTED}`)
    .replace(SANCTUM, REDACTED)
    .replace(JWT, REDACTED)
    .replace(KEY_VALUE, (match, key, sep, dq, sq, pre) => {
      if (!SENSITIVE_KEY.test(key)) {
        return match;
      }
      if (dq !== undefined) {
        return `${key}${sep}"${REDACTED}"`;
      }
      if (sq !== undefined) {
        return `${key}${sep}'${REDACTED}'`;
      }
      return `${key}${sep}${pre}${REDACTED}`;
    });
}

function redact(value, depth = 0) {
  if (typeof value === 'string') {
    return redactString(truncate(value));
  }
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (depth >= MAX_DEPTH) {
    return '[Truncated]';
  }
  if (Array.isArray(value)) {
    return value.map((item) => redact(item, depth + 1));
  }
  const out = {};
  for (const [key, item] of Object.entries(value)) {
    out[key] = SENSITIVE_KEY.test(key) ? REDACTED : redact(item, depth + 1);
  }
  return out;
}

module.exports = { redact, redactString, REDACTED, MAX_STRING_LENGTH };
