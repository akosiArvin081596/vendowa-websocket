const { EventEmitter } = require('events');
const { redact } = require('./redact');

const MAX_LOGS = 200;
const logs = [];
const logEvents = new EventEmitter();

// Entries are redacted on the way in, so nothing that reads the store
// (the /webhook/logs route or the logs UI socket) can see secrets or tokens.
function addLog(level, message, context = null) {
  const entry = {
    timestamp: new Date().toISOString(),
    level,
    message: redact(String(message)),
    context: context === null ? null : redact(context),
  };

  logs.unshift(entry);

  if (logs.length > MAX_LOGS) {
    logs.pop();
  }

  logEvents.emit('log', entry);
}

function getRecentLogs() {
  return logs.slice(0, MAX_LOGS);
}

function onLog(listener) {
  logEvents.on('log', listener);

  return () => {
    logEvents.off('log', listener);
  };
}

module.exports = {
  addLog,
  getRecentLogs,
  onLog,
};
