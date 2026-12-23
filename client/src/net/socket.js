import { io } from 'socket.io-client';

// One socket per browser tab. No URL is passed on purpose: the client always
// connects to the origin it was served from. In dev that is Vite (which
// proxies /socket.io to the game server); in production it is the game server
// itself. Same code, no environment branching.
export const socket = io({ autoConnect: true });

// ---- identity -------------------------------------------------------------
// The session token IS the player's identity. It is issued by the server when
// you create or join a room, and it is the only thing that lets you rejoin a
// seat you dropped from. The socket id is just a delivery address and changes
// on every reconnect, so it can never be an identity.
//
// sessionStorage (not localStorage) so two tabs in the same browser are two
// DIFFERENT players. That is exactly what you need to test a 1v1 locally.
const TOKEN_KEY = 'arena-clash.token';

export function saveToken(token) {
  try {
    sessionStorage.setItem(TOKEN_KEY, token);
  } catch {
    /* private mode / storage disabled: the game still works, rejoin just won't */
  }
}

export function loadToken() {
  try {
    return sessionStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function clearToken() {
  try {
    sessionStorage.removeItem(TOKEN_KEY);
  } catch {
    /* ignore */
  }
}

// Promise wrapper around Socket.IO acknowledgements, so a screen can `await` a
// server reply instead of juggling callbacks. Every server action answers with
// { ok: true, ... } or { ok: false, code, message }.
export function emitAck(event, payload = {}) {
  return new Promise((resolve) => {
    socket.timeout(8000).emit(event, payload, (err, response) => {
      if (err) {
        resolve({ ok: false, code: 'TIMEOUT', message: 'The server did not answer. Please try again.' });
        return;
      }
      resolve(response ?? { ok: false, code: 'NO_RESPONSE', message: 'No response from the server.' });
    });
  });
}
