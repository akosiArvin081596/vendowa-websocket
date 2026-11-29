/**
 * Room names and id checks shared by socket auth and event routing.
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
const storeRoom = (id) => `store:${id}`;

/**
 * Store ids the API says the user may see: owned stores and assigned stores
 * from /auth/me. Never taken from the client's handshake.
 */
function storeIdsFromUser(user) {
  const ids = new Set();
  for (const list of [user && user.stores, user && user.assigned_stores]) {
    if (!Array.isArray(list)) {
      continue;
    }
    for (const store of list) {
      const id = normalizeId(store && store.id);
      if (id) {
        ids.add(id);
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
  storeIdsFromUser,
};
