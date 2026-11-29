const express = require('express');
const config = require('../config');
const { version } = require('../../package.json');
const { createVerifySignature } = require('./verify');
const { handleWebhookEvent } = require('./handlers');
const { getRecentLogs } = require('../utils/log-store');
const { requireAdminToken, requireDebugEnabled } = require('../utils/admin-auth');
const logger = require('../utils/logger');

const renderLogsUi = () => `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Vendora WebSocket Logs</title>
  <style>
    :root {
      color-scheme: light dark;
    }
    body {
      margin: 0;
      font-family: ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial, "Apple Color Emoji", "Segoe UI Emoji";
      background: #0b0f14;
      color: #e6edf3;
    }
    .wrap {
      max-width: 1100px;
      margin: 0 auto;
      padding: 24px;
      display: flex;
      flex-direction: column;
      gap: 16px;
    }
    header {
      display: flex;
      flex-wrap: wrap;
      gap: 12px;
      align-items: center;
      justify-content: space-between;
    }
    .title {
      font-size: 20px;
      font-weight: 600;
      letter-spacing: 0.2px;
    }
    .controls, #tokenForm {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      align-items: center;
    }
    select, input, button {
      background: #111826;
      border: 1px solid #1f2a37;
      color: inherit;
      padding: 8px 10px;
      border-radius: 8px;
      font-size: 14px;
    }
    button {
      cursor: pointer;
    }
    button[data-active="true"] {
      border-color: #22c55e;
      color: #22c55e;
    }
    .status {
      font-size: 13px;
      color: #94a3b8;
    }
    .log-list {
      background: #0f172a;
      border: 1px solid #1f2a37;
      border-radius: 12px;
      overflow: hidden;
    }
    .log-row {
      display: grid;
      grid-template-columns: 160px 64px 90px 200px 1fr;
      gap: 10px;
      padding: 10px 16px;
      border-bottom: 1px solid #1f2a37;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace;
      font-size: 13px;
      line-height: 1.4;
    }
    .log-header {
      font-weight: 600;
      letter-spacing: 0.2px;
      text-transform: uppercase;
      font-size: 11px;
      background: #0b1220;
    }
    .log-row:last-child {
      border-bottom: none;
    }
    .log-row[data-level="ERROR"] { background: rgba(239, 68, 68, 0.08); }
    .log-row[data-level="WARN"] { background: rgba(245, 158, 11, 0.08); }
    .log-row[data-level="INFO"] { background: rgba(59, 130, 246, 0.08); }
    .log-row[data-level="DEBUG"] { background: rgba(148, 163, 184, 0.06); }
    .level-badge {
      display: inline-block;
      padding: 1px 6px;
      border-radius: 4px;
      font-size: 11px;
      font-weight: 600;
      text-align: center;
    }
    .level-badge[data-level="ERROR"] { background: rgba(239, 68, 68, 0.25); color: #f87171; }
    .level-badge[data-level="WARN"]  { background: rgba(245, 158, 11, 0.25); color: #fbbf24; }
    .level-badge[data-level="INFO"]  { background: rgba(59, 130, 246, 0.25); color: #60a5fa; }
    .level-badge[data-level="DEBUG"] { background: rgba(148, 163, 184, 0.15); color: #94a3b8; }
    .event-tag {
      color: #a78bfa;
      font-weight: 600;
    }
    .actor-col {
      color: #67e8f9;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .empty {
      padding: 24px;
      text-align: center;
      color: #94a3b8;
    }
    @media (max-width: 820px) {
      .log-row {
        grid-template-columns: 1fr;
      }
    }
  </style>
</head>
<body>
  <div class="wrap">
    <header>
      <div class="title">Vendora WebSocket Logs</div>
      <div class="controls">
        <select id="levelFilter">
          <option value="">All Levels</option>
          <option value="ERROR">Error</option>
          <option value="WARN">Warn</option>
          <option value="INFO">Info</option>
          <option value="DEBUG">Debug</option>
        </select>
        <input id="searchInput" type="search" placeholder="Search logs">
        <form id="tokenForm" autocomplete="off">
          <input id="tokenInput" type="password" placeholder="Admin token" autocomplete="off">
          <button id="tokenBtn" type="submit">Unlock</button>
        </form>
        <button id="pauseBtn" type="button" data-active="false">Pause</button>
        <button id="refreshBtn" type="button">Refresh</button>
        <button id="clearBtn" type="button">Clear</button>
      </div>
    </header>
    <div class="status" id="statusText">Connecting…</div>
    <div class="log-list" id="logList">
      <div class="empty">Waiting for logs…</div>
    </div>
  </div>
  <script src="/socket.io/socket.io.js"></script>
  <script>
    const logList = document.getElementById('logList');
    const statusText = document.getElementById('statusText');
    const levelFilter = document.getElementById('levelFilter');
    const searchInput = document.getElementById('searchInput');
    const pauseBtn = document.getElementById('pauseBtn');
    const refreshBtn = document.getElementById('refreshBtn');
    const clearBtn = document.getElementById('clearBtn');
    const tokenForm = document.getElementById('tokenForm');
    const tokenInput = document.getElementById('tokenInput');

    // The admin token is kept in memory only, never in storage or the URL.
    let adminToken = '';

    let isPaused = false;
    let allLogs = [];

    const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (match) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#039;',
    }[match]));

    const applyFilters = (logs) => {
      const level = levelFilter.value;
      const term = searchInput.value.trim().toLowerCase();
      return logs.filter((log) => {
        if (level && log.level !== level) {
          return false;
        }
        if (term) {
          const context = log.context || {};
          const haystack = [
            log.timestamp,
            log.level,
            log.message,
            context.userName, context.name,
            context.userEmail, context.email,
            context.userId, context.role, context.userRole,
          ].join(' ').toLowerCase();
          return haystack.includes(term);
        }
        return true;
      });
    };

    /** Extract [TAG] prefix from message */
    const parseTag = (message) => {
      const match = (message || '').match(/^\\[([A-Z_]+)\\]\\s*/);
      if (match) {
        return { tag: match[1], details: message.slice(match[0].length) };
      }
      return { tag: '—', details: message || '' };
    };

    /** Resolve actor from context (handles both socket & webhook naming) */
    const formatActor = (context) => {
      if (!context || typeof context !== 'object') {
        return '—';
      }
      const name = context.userName || context.name;
      const email = context.userEmail || context.email;
      if (name && email) {
        return name + ' (' + email + ')';
      }
      if (name) {
        return name;
      }
      if (email) {
        return email;
      }
      if (context.userId) {
        return 'User #' + context.userId;
      }
      return '—';
    };

    const formatTimestamp = (value) => {
      if (!value) {
        return '—';
      }
      const date = value instanceof Date ? value : new Date(value);
      if (Number.isNaN(date.getTime())) {
        return String(value);
      }
      const pad = (segment) => String(segment).padStart(2, '0');
      return date.getFullYear() + '-' +
        pad(date.getMonth() + 1) + '-' +
        pad(date.getDate()) + ' ' +
        pad(date.getHours()) + ':' +
        pad(date.getMinutes()) + ':' +
        pad(date.getSeconds());
    };

    const renderLogs = (logs) => {
      if (!logs.length) {
        logList.innerHTML = '<div class="empty">No logs match your filters.</div>';
        return;
      }
      const rows = logs.map((log) => {
        const formattedTimestamp = formatTimestamp(log.timestamp);
        const { tag, details } = parseTag(log.message);
        const actor = formatActor(log.context);
        return '<div class="log-row" data-level="' + escapeHtml(log.level) + '">' +
          '<div title="' + escapeHtml(log.timestamp) + '">' + escapeHtml(formattedTimestamp) + '</div>' +
          '<div><span class="level-badge" data-level="' + escapeHtml(log.level) + '">' + escapeHtml(log.level) + '</span></div>' +
          '<div class="event-tag">' + escapeHtml(tag) + '</div>' +
          '<div class="actor-col" title="' + escapeHtml(actor) + '">' + escapeHtml(actor) + '</div>' +
          '<div>' + escapeHtml(details) + '</div>' +
        '</div>';
      }).join('');

      logList.innerHTML =
        '<div class="log-row log-header">' +
          '<div>Time</div>' +
          '<div>Level</div>' +
          '<div>Event</div>' +
          '<div>Actor</div>' +
          '<div>Details</div>' +
        '</div>' +
        rows;
    };

    const updateStatus = (filteredCount, totalCount) => {
      if (isPaused) {
        statusText.textContent = 'Paused';
        return;
      }
      statusText.textContent = 'Showing ' + filteredCount + ' of ' + totalCount + ' logs';
    };

    const renderFromAll = () => {
      const filtered = applyFilters(allLogs);
      updateStatus(filtered.length, allLogs.length);
      renderLogs(filtered);
    };

    const socket = io({
      auth: { guest: true },
      transports: ['websocket', 'polling'],
    });

    const subscribe = () => {
      if (!adminToken) {
        statusText.textContent = 'Enter the admin token to view logs.';
        return;
      }
      statusText.textContent = 'Connecting…';
      socket.emit('logs:subscribe', { token: adminToken }, (result) => {
        if (!result || !result.ok) {
          adminToken = '';
          statusText.textContent = 'Admin token rejected.';
        }
      });
    };

    socket.on('connect', subscribe);

    tokenForm.addEventListener('submit', (event) => {
      event.preventDefault();
      adminToken = tokenInput.value.trim();
      tokenInput.value = '';
      if (!socket.connected) {
        socket.connect();
      } else {
        subscribe();
      }
    });

    socket.on('disconnect', () => {
      statusText.textContent = 'Disconnected. Reconnecting…';
    });

    socket.on('logs:initial', (payload) => {
      allLogs = Array.isArray(payload.logs) ? payload.logs : [];
      if (!isPaused) {
        renderFromAll();
      }
    });

    socket.on('logs:new', (log) => {
      if (!log) {
        return;
      }
      allLogs.unshift(log);
      if (allLogs.length > 200) {
        allLogs.pop();
      }
      if (!isPaused) {
        renderFromAll();
      }
    });

    pauseBtn.addEventListener('click', () => {
      isPaused = !isPaused;
      pauseBtn.dataset.active = String(isPaused);
      pauseBtn.textContent = isPaused ? 'Resume' : 'Pause';
      statusText.textContent = isPaused ? 'Paused' : 'Resumed';
      if (!isPaused) {
        renderFromAll();
      }
    });

    refreshBtn.addEventListener('click', () => {
      socket.emit('logs:request');
      if (!isPaused) {
        renderFromAll();
      }
    });

    clearBtn.addEventListener('click', () => {
      allLogs = [];
      renderFromAll();
    });

    levelFilter.addEventListener('change', renderFromAll);
    searchInput.addEventListener('input', renderFromAll);
  </script>
</body>
</html>`;

/**
 * Create webhook routes
 */
function createWebhookRoutes(io, cfg = config) {
  const router = express.Router();
  const verifySignature = createVerifySignature(cfg);
  const adminOnly = requireAdminToken(cfg, logger);

  /**
   * Main webhook endpoint for Laravel events
   * POST /webhook/events
   */
  router.post('/events', verifySignature, (req, res) => {
    const { event, data } = req.body;

    if (!event) {
      return res.status(400).json({
        success: false,
        error: 'Event type is required'
      });
    }

    try {
      const result = handleWebhookEvent(io, event, data || {});

      res.json({
        success: true,
        ...result
      });
    } catch (err) {
      logger.error(`Error processing webhook: ${err.message}`);
      res.status(500).json({
        success: false,
        error: 'Failed to process webhook'
      });
    }
  });

  /**
   * Health check endpoint (public): status and version only
   * GET /webhook/health
   */
  router.get('/health', (req, res) => {
    res.json({ status: 'ok', version });
  });

  /**
   * Debug endpoint - shows detailed connection info
   * GET /webhook/debug (DEBUG_ROUTES_ENABLED + ADMIN_TOKEN)
   */
  router.get('/debug', adminOnly, async (req, res) => {
    try {
      const allSockets = await io.fetchSockets();
      const broadcastRoom = io.sockets.adapter.rooms.get('broadcast');

      const connections = allSockets.map(s => ({
        id: s.id,
        userId: s.userId,
        role: s.userRole,
        isGuest: s.isGuest,
        rooms: Array.from(s.rooms),
      }));

      res.json({
        status: 'ok',
        timestamp: new Date().toISOString(),
        stats: {
          total: allSockets.length,
          guests: allSockets.filter(s => s.isGuest).length,
          authenticated: allSockets.filter(s => !s.isGuest).length,
          inBroadcastRoom: broadcastRoom ? broadcastRoom.size : 0,
        },
        connections,
      });
    } catch (err) {
      logger.error(`Error building debug info: ${err.message}`);
      res.status(500).json({
        status: 'error',
        error: 'Internal server error'
      });
    }
  });

  /**
   * Batch events endpoint for multiple events
   * POST /webhook/batch
   */
  router.post('/batch', verifySignature, (req, res) => {
    const { events } = req.body;

    if (!Array.isArray(events)) {
      return res.status(400).json({
        success: false,
        error: 'Events array is required'
      });
    }

    const results = events.map(({ event, data }) => {
      try {
        return handleWebhookEvent(io, event, data || {});
      } catch (err) {
        return { error: err.message, event };
      }
    });

    logger.info(`Batch webhook processed: ${events.length} events`);

    res.json({
      success: true,
      processed: results.length,
      results
    });
  });

  /**
   * Logs endpoint for the UI
   * GET /webhook/logs (DEBUG_ROUTES_ENABLED + ADMIN_TOKEN)
   */
  router.get('/logs', adminOnly, (req, res) => {
    const logs = getRecentLogs();
    res.json({
      status: 'ok',
      count: logs.length,
      logs,
    });
  });

  /**
   * Simple UI for viewing logs
   * GET /webhook/logs/ui (DEBUG_ROUTES_ENABLED)
   * The page holds no data: it asks for the admin token, and the log
   * stream it opens checks that token on the socket.
   */
  router.get('/logs/ui', requireDebugEnabled(cfg), (req, res) => {
    res.type('html').send(renderLogsUi());
  });

  return router;
}

module.exports = createWebhookRoutes;
