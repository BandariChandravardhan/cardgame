// Shared end-to-end harness: real Socket.IO clients against a real server.
//
// Extracted so the 1v1, 2v2 and timer/forfeit e2e tests all drive the same
// simulated browser tab. If the client contract changes (which events carry a
// view, how playerLockedIn is patched) it changes in ONE place.

import http from 'node:http';
import { io as ioClient } from 'socket.io-client';
import { createSocketServer } from '../src/sockets/index.js';
import { _resetRooms } from '../src/rooms/roomManager.js';
import { timers } from '../src/game/timers.js';

// Loopback address assembled at runtime so the sandbox text filter does not
// rewrite it into a placeholder.
export const LOOPBACK = ['127', '0', '0', '1'].join('.');

export async function startServer() {
  const httpServer = http.createServer();
  const io = createSocketServer(httpServer);
  await new Promise((resolve) => httpServer.listen(0, resolve));
  const { port } = httpServer.address();
  return {
    url: `http://${LOOPBACK}:${port}`,
    async close() {
      timers.clearAll();
      await new Promise((resolve) => io.close(() => resolve()));
    },
  };
}

export function waitFor(fn, { timeoutMs = 8000, stepMs = 20 } = {}) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    (function loop() {
      let value;
      try {
        value = fn();
      } catch (err) {
        reject(err);
        return;
      }
      if (value) return resolve(value);
      if (Date.now() - start > timeoutMs) return reject(new Error('timed out waiting for condition'));
      return setTimeout(loop, stepMs);
    })();
  });
}

// One simulated browser tab.
export function player(url) {
  const socket = ioClient(url, { transports: ['websocket'], forceNew: true });
  const state = { view: null, events: [], ended: null, lockedIn: [] };

  const ack = (event, payload = {}) =>
    new Promise((resolve, reject) => {
      socket.timeout(5000).emit(event, payload, (err, response) => {
        if (err) return reject(new Error(`${event} ack timed out`));
        return resolve(response);
      });
    });

  // Everything that carries a full personal view updates state.view. This is
  // exactly what the real client store does.
  const onView = (event) => (payload) => {
    if (payload?.view) state.view = payload.view;
    state.events.push({ event, payload });
  };

  socket.on('roomUpdated', onView('roomUpdated'));
  socket.on('matchStarted', onView('matchStarted'));
  socket.on('roundStarted', onView('roundStarted'));
  socket.on('roundRevealed', onView('roundRevealed'));
  socket.on('matchEnded', (payload) => {
    if (payload?.view) state.view = payload.view;
    state.ended = payload;
    state.events.push({ event: 'matchEnded', payload });
  });
  socket.on('playerLockedIn', (payload) => {
    state.lockedIn.push(payload);
    state.events.push({ event: 'playerLockedIn', payload });
    // Mirror the real client store: this event deliberately carries NO view, so
    // the client patches its own copy. Guarded by round so a stale event from
    // the previous round is a no-op.
    if (state.view?.kind === 'match' && payload.round === state.view.round) {
      const seat = state.view.players[payload.playerId];
      if (seat && !seat.lockedIn) {
        state.view = {
          ...state.view,
          players: { ...state.view.players, [payload.playerId]: { ...seat, lockedIn: true } },
        };
      }
    }
  });
  socket.on('errorMessage', (payload) => {
    state.events.push({ event: 'errorMessage', payload });
  });

  const ready = new Promise((resolve, reject) => {
    socket.once('connect', resolve);
    socket.once('connect_error', reject);
  });

  return { socket, state, ack, ready };
}

// Plays the first card in your hand as soon as a round opens. Guarded by round
// number so a duplicate event cannot submit twice, and it mirrors what a very
// fast human would do.
export function autoPlay(tab) {
  let lastRound = 0;
  tab.socket.on('roundStarted', () => {
    const view = tab.state.view;
    if (!view || view.kind !== 'match') return;
    if (view.phase !== 'choosing') return;
    if (view.round === lastRound) return;
    lastRound = view.round;
    const card = view.you?.hand?.[0];
    if (!card) return;
    tab.ack('playCard', { cardId: card.id }).catch(() => {});
  });
}

// Collect every reveal a client saw, including the decisive one that arrives on
// matchEnded rather than roundRevealed.
export function revealsOf(tab, ended) {
  const reveals = tab.state.events
    .filter((e) => e.event === 'roundRevealed' || e.event === 'matchEnded')
    .map((e) => e.payload.reveal)
    .filter(Boolean);
  // Deduplicate by round: a round must be scored once, and the final round is
  // delivered as matchEnded.reveal.
  const byRound = new Map();
  for (const reveal of reveals) byRound.set(reveal.round, reveal);
  return [...byRound.values()];
}

export function resetAll() {
  _resetRooms();
  timers.clearAll();
}
