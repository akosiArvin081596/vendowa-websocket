# Vendora WebSocket Server

Real-time WebSocket server for Vendora POS synchronization across multiple devices.

## Quick Start

```bash
# Install dependencies
npm install

# Copy environment file and configure
cp .env.example .env

# Start server
npm start

# Or for development with auto-reload
npm run dev
```

## Configuration

Edit `.env` file with your settings:

```env
PORT=3001
JWT_SECRET=<your-laravel-jwt-secret>
WEBHOOK_SECRET=<shared-secret-with-laravel>
```

**Important**: `JWT_SECRET` must match your Laravel JWT secret for authentication to work.

### Debug and logs routes

| Variable | Purpose |
|----------|---------|
| `DEBUG_ROUTES_ENABLED` | Turns on `/webhook/debug`, `/webhook/logs` and `/webhook/logs/ui`. Off unless set to `true`; keep it off in production. |
| `ADMIN_TOKEN` | Shared admin token those routes require, at least 32 characters (e.g. `openssl rand -hex 32`). It needs at least 10 different characters; if it is missing, shorter or weaker, the routes stay off. Ten wrong tokens from one address in 15 minutes answer 429 until the window ends. |

- Off: the routes answer 404, like any unknown path.
- On: `/webhook/debug` and `/webhook/logs` answer 401 unless the request sends the
  token as `X-Admin-Token: <token>` or `Authorization: Bearer <token>` (compared in
  constant time). `/webhook/logs/ui` is an empty page that asks for the token; its
  live log stream checks the token on the socket and disconnects on a wrong one.
- Log entries are redacted before they're stored: tokens, secrets, passwords,
  signatures and Bearer, Sanctum and JWT values never come back from the logs.

## Architecture

```
Laravel Backend ──webhook──> Node.js WebSocket Server ──socket.io──> Mobile Apps
```

1. Laravel triggers webhooks when data changes (products, orders, categories)
2. WebSocket server receives webhooks and broadcasts to connected clients
3. Mobile apps receive events and refresh their local data

## API Endpoints

### WebSocket
- `ws://localhost:3001` - Socket.io connection (a Sanctum token checked against the API's `/auth/me`; guests get public events only)

### REST
- `GET /` - Server info
- `GET /webhook/health` - Health check (public): status and version only
- `POST /webhook/events` - Receive events from Laravel (requires HMAC signature)
- `POST /webhook/batch` - Receive multiple events (requires HMAC signature)
- `GET /webhook/debug` - Connected sockets (needs `DEBUG_ROUTES_ENABLED` and `ADMIN_TOKEN`)
- `GET /webhook/logs` - Recent redacted logs (needs `DEBUG_ROUTES_ENABLED` and `ADMIN_TOKEN`)
- `GET /webhook/logs/ui` - Logs viewer page (needs `DEBUG_ROUTES_ENABLED`; asks for `ADMIN_TOKEN`)

## Event Routing

Each event goes only to the sockets it belongs to:

1. **`_target`** (sent by the API's `WebhookService`): `userId` goes to that user's room, `storeId`/`storeIds` to those stores' rooms. It is removed before the event is sent. A `role` target isn't supported (it would reach every vendor's users).
2. **No `_target`:** the payload's `user_id`/`vendor_id` (user rooms). A payload's `store_id` is never used, because the API lets only an order's own user read it.
3. **Neither:** only events on the public allow-list (`PUBLIC_EVENTS` in `src/socket/handlers.js`) go to every socket, guests included.
4. **Anything else is dropped** and logged, never broadcast.

Rooms are joined only after the token is checked against the API's `/auth/me`: the user's own room and a room for each store in its `stores` and `assigned_stores`. Rooms are set at connect, so a change of store access applies on the next connection. A store id the client sends in the handshake is ignored. Guests join no private room.

| Event | Routed to |
|-------|-----------|
| `notification:created` | `_target.userId` |
| `payment:created`, `payment:updated` | `_target.userId` |
| `customer:created`, `customer:updated`, `customer:deleted` | `_target.userId` |
| `credit_account:created`, `credit_account:updated`, `credit_account:deleted` | `_target.userId` |
| `cash_transaction:created` | `_target.userId` |
| `order:created`, `order:updated` | payload `user_id` |
| `product:created`, `product:updated` | payload `user_id` (the vendor) |
| `user:login`, `user:logout` | payload `user_id` (that user) |
| `category:created`, `category:updated`, `category:deleted` | everyone (public allow-list) |
| `stock:updated`, `product:deleted` | dropped: the API sends no owner or target |

## Testing

### Automated tests
```bash
npm test
```

### Test Health Endpoint
```bash
curl http://localhost:3001/webhook/health
```

### Test Webhook (generate signature first)
```bash
# Generate signature using your WEBHOOK_SECRET
PAYLOAD='{"event":"product:updated","data":{"id":1,"name":"Test Product"}}'
SIGNATURE=$(echo -n "$PAYLOAD" | openssl dgst -sha256 -hmac "your-webhook-secret" | cut -d' ' -f2)

# Send webhook
curl -X POST http://localhost:3001/webhook/events \
  -H "Content-Type: application/json" \
  -H "X-Webhook-Signature: $SIGNATURE" \
  -d "$PAYLOAD"
```

### Test Socket Connection
Use a Socket.io test client with JWT token in auth:
```javascript
const socket = io('http://localhost:3001', {
  auth: { token: 'your-jwt-token' }
});
```

## Laravel Integration

See the Laravel webhook integration files:
- `app/Services/WebhookService.php` - Dispatches webhooks
- `app/Observers/ProductObserver.php` - Triggers product events
- `app/Observers/OrderObserver.php` - Triggers order events
- `app/Observers/CategoryObserver.php` - Triggers category events

## Production Deployment

### Option A: Same Server as Laravel
```bash
# Use PM2 for process management
npm install -g pm2
pm2 start src/index.js --name vendora-websocket
pm2 save
```

### Option B: Separate Server
Deploy to Railway, Render, or any Node.js hosting:
1. Set environment variables
2. Ensure firewall allows inbound connections on port
3. Update Laravel `WEBSOCKET_SERVER_URL` to new server address

## Security Checklist

- [ ] Use strong, random `WEBHOOK_SECRET` (32+ characters)
- [ ] Keep `DEBUG_ROUTES_ENABLED` off in production; when it's on, set a random `ADMIN_TOKEN` (32+ characters)
- [ ] Ensure `JWT_SECRET` matches Laravel
- [ ] Use HTTPS/WSS in production
- [ ] Set appropriate CORS origins in production
- [ ] Consider rate limiting webhook endpoint
