// All setTimeout usage lives here, deliberately outside the engine.
//
// Concurrency note: a timer callback is just another callback on the event
// loop. It can fire in the same tick as a socket event. We never trust a
// timer blindly - every callback carries the `roundToken` it was created for
// and the caller re-checks it against the live state before acting.

export class RoomTimers {
  constructor() {
    this.round = new Map(); // roomCode -> timeout handle
    this.grace = new Map(); // `${roomCode}:${playerId}` -> timeout handle
  }

  // One round timer per room. Scheduling a new one always cancels the old one,
  // so a room can never accumulate duplicate timers.
  setRound(roomCode, { delayMs, onTimeout }) {
    this.clearRound(roomCode);
    const handle = setTimeout(() => {
      this.round.delete(roomCode);
      onTimeout();
    }, Math.max(0, delayMs));
    if (typeof handle.unref === 'function') handle.unref(); // never block process exit
    this.round.set(roomCode, handle);
    return handle;
  }

  clearRound(roomCode) {
    const handle = this.round.get(roomCode);
    if (handle) clearTimeout(handle);
    this.round.delete(roomCode);
  }

  // Disconnect grace timer, keyed per seat so two players dropping at once
  // do not cancel each other.
  setGrace(roomCode, playerId, { delayMs, onTimeout }) {
    const key = `${roomCode}:${playerId}`;
    this.clearGrace(roomCode, playerId);
    const handle = setTimeout(() => {
      this.grace.delete(key);
      onTimeout();
    }, Math.max(0, delayMs));
    if (typeof handle.unref === 'function') handle.unref();
    this.grace.set(key, handle);
    return handle;
  }

  clearGrace(roomCode, playerId) {
    const key = `${roomCode}:${playerId}`;
    const handle = this.grace.get(key);
    if (handle) clearTimeout(handle);
    this.grace.delete(key);
  }

  clearRoom(roomCode) {
    this.clearRound(roomCode);
    for (const key of [...this.grace.keys()]) {
      if (key.startsWith(`${roomCode}:`)) {
        clearTimeout(this.grace.get(key));
        this.grace.delete(key);
      }
    }
  }

  clearAll() {
    for (const handle of this.round.values()) clearTimeout(handle);
    for (const handle of this.grace.values()) clearTimeout(handle);
    this.round.clear();
    this.grace.clear();
  }
}

export const timers = new RoomTimers();
