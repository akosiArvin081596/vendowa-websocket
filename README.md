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

A socket gets an event only if its user could read that record through the Vendora API. The rules are `EVENT_ROUTES` in `src/socket/handlers.js`. Rooms:

- `user:<id>`: one platform user.
- `store:<vendor id>`: a vendor's owner and the staff of any of its stores.
- `broadcast`: every socket, guests included (public events only).

Sockets join rooms only after the token is checked against the API's `/auth/me`. They join their own `user:` room, `store:<own id>` if they own a store or are a vendor, and `store:<vendor_id>` for each entry in `assigned_stores` that carries a `vendor_id`. Staff removed from a store lose it on their next connection. A store id the client sends in the handshake is ignored, and guests join no private room.

| Event | Routed to | Why |
|-------|-----------|-----|
| `notification:created`, `payment:*`, `customer:*`, `credit_account:*`, `cash_transaction:created` | `user:<_target.userId>` | the API names the recipient |
| `order:created`, `order:updated` | `user:<user_id>` and `user:<buyer_id>` | the API reads orders only by `user_id` (who rang it up, or the vendor for online orders) and by `buyer_id` (my-orders) |
| `product:created`, `product:updated`, `product:deleted`, `stock:updated` | `store:<vendor id>` and `user:<user_id>` | the vendor id is `_target.vendorId`, else the payload's `vendor_id`, else `vendor.id`. An inactive product (`is_active: false`) goes in full to its own user only; the store room gets `{ id, is_active }` |
| `user:login`, `user:logout` | `user:<user_id>` | that user only |
| `category:created`, `category:updated`, `category:deleted` | `broadcast` | global, public catalogue (GET /categories) |

Anything else, and any event with no recipient (e.g. `stock:updated` or `product:deleted` without a `vendor_id`), is dropped and logged, never broadcast. `_target` is removed before an event is sent.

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
