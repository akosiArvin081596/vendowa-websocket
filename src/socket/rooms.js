/**
 * Room names and id checks shared by socket auth and event routing.
 *
 * - user:<user id>    one platform user.
 * - store:<vendor id> a vendor's owner and the staff of any of its stores.
 * - broadcast         every socket, guests included (public events only).
 */
const PUBLIC_ROOM = 'broadcast';

// A room id is a positive integer or a short token-safe string.
function normalizeId(value) {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) {
    return String(value);
  }
  if (typeof value === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(value)) {
    return value;
  }
  return null;
}

const userRoom = (id) => `user:${id}`;
const storeRoom = (vendorId) => `store:${vendorId}`;

/**
 * Vendor ids whose store room the user may join, read only from the API's
 * /auth/me answer (never from the client):
 * - the user's own id when they own a store or are a vendor (stores.user_id
 *   is the owner);
 * - `assigned_stores[].vendor_id` for each store they're staff of. Staff
 *   removed from a store no longer have it in assigned_stores, so their next
 *   connection doesn't join.
 */
function vendorIdsFromUser(user) {
  const ids = new Set();
  if (!user || typeof user !== 'object') {
    return [];
  }
  const ownId = normalizeId(user.id);
  const ownsStores = Array.isArray(user.stores) && user.stores.length > 0;
  if (ownId && (ownsStores || user.user_type === 'vendor')) {
    ids.add(ownId);
  }
  if (Array.isArray(user.assigned_stores)) {
    for (const store of user.assigned_stores) {
      const vendorId = normalizeId(store && store.vendor_id);
      if (vendorId) {
        ids.add(vendorId);
      }
    }
  }
  return [...ids];
}

module.exports = {
  PUBLIC_ROOM,
  normalizeId,
  userRoom,
  storeRoom,
  vendorIdsFromUser,
};
