// Socket event handlers: thin adapters only.
// Pattern for every event: validate shape -> resolve identity from the socket
// binding (never from the payload) -> call rooms/engine -> broadcast views.
// No game rules are implemented here.

import { CONFIG } from '../config.js';
import { getTheme, isKnownTheme, THEMES } from '../cards/themes.js';
import { sanitizeChat } from '../cards/sanitize.js';
import * as rooms from '../rooms/roomManager.js';
import { buildLobbyView, buildMatchView } from '../game/view.js';
import { allLocked, autoPlayCard, lockIn, resolveRound, setConnected } from '../game/engine.js';
import { timers } from '../game/timers.js';
import { log } from '../utils/logger.js';

// Client-facing messages. Deliberately vague about internals: no stack
// traces, no file paths, no ids.
const ERROR_MESSAGES = {
  BAD_MODE: 'Unknown game mode.',
  BAD_THEME: 'Unknown theme.',
  BAD_TEAM: 'Unknown team.',
  TEAM_FULL: 'That team is already full.',
  BAD_TOKEN: 'Session expired. Please join the room again.',
  ROOM_NOT_FOUND: 'That room code does not exist.',
  ROOM_FULL: 'That room is already full.',
  ROOM_NOT_JOINABLE: 'That room can no longer be joined.',
  MATCH_IN_PROGRESS: 'A match is already running in that room.',
  MATCH_NOT_STARTED: 'The match has not started yet.',
  WRONG_PHASE: 'That action is not allowed right now.',
  NOT_SEATED: 'You are not seated in this room.',
  NOT_IN_ROOM: 'You are not in a room.',
  NOT_HOST: 'Only the host can do that.',
  NOT_IN_LIST: 'That card is not in your list.',
  ALREADY_LOCKED: 'You already locked in this round.',
  STALE_ROUND: 'That round has already moved on.',
  ALREADY_STARTED: 'The match already started.',
  ALREADY_STARTING: 'The match is already starting.',
  CARD_NOT_IN_HAND: 'You do not have that card.',
  PICK_LIMIT: `You can pick at most ${CONFIG.maxPicksPerPlayer} cards.`,
  DUPLICATE_PICK: 'That card is already in your list.',
  SEATS_NOT_FULL: 'All seats must be filled first.',
  INVALID_CARD: 'Invalid card.',
  INVALID_NAME: 'That name is not valid.',
  EMPTY_NAME: 'Please type a name.',
  NAME_TOO_LONG: `Names are limited to ${CONFIG.maxNameLength} characters.`,
  NAME_CHARSET: 'Names may only contain letters, numbers, spaces and . \' - ( )',
  DECK_BUILD_FAILED: 'Could not build a deck. Please try again.',
  START_FAILED: 'Could not start the match. Please try again.',
  SERVER_FULL: 'The server is busy. Please try again shortly.',
  RATE_LIMITED: 'Slow down a little.',
  INTERNAL: 'Something went wrong on the server.',
};

function fail(socket, ack, code) {
  const message = ERROR_MESSAGES[code] ?? ERROR_MESSAGES.INTERNAL;
  socket.emit('errorMessage', { code, message });
  if (ack) ack({ ok: false, code, message });
  return { ok: false, code };
}

// ---------------------------------------------------------------- broadcast

// Every player receives THEIR OWN projection of the state. This is why we
// cannot use io.to(roomCode).emit(...) for game data: the payload differs
// per recipient.
function sendLobbyViews(io, room) {
  for (const member of Object.values(room.members)) {
    if (!member.connected || !member.socketId) continue;
    io.to(member.socketId).emit('roomUpdated', { view: buildLobbyView({ room, forPlayerId: member.id }) });
  }
}

function sendMatchViews(io, room, event, extra = {}) {
  const state = room.game;
  if (!state) return;
  const serverNow = Date.now();
  for (const member of Object.values(room.members)) {
    if (!member.connected || !member.socketId) continue;
    if (!state.players[member.id]) continue;
    io.to(member.socketId).emit(event, {
      ...extra,
      view: buildMatchView({ state, forPlayerId: member.id, serverNow }),
    });
  }
}

// ---------------------------------------------------------------- round flow

function scheduleRoundTimer(io, room, roundToken) {
  const state = room.game;
  if (!state) return;
  const delayMs = Math.max(0, state.deadline - Date.now()) + 10;
  // The callback carries the token it was scheduled for. If the round moved on
  // (or the room died) the callback becomes a no-op instead of resolving a
  // round it does not own.
  timers.setRound(room.code, {
    delayMs,
    onTimeout: () => onRoundTimeout(io, room.code, roundToken),
  });
}

function onRoundTimeout(io, roomCode, roundToken) {
  const room = rooms.getRoom(roomCode);
  if (!room) return;
  const state = room.game;
  if (!state || state.phase !== 'choosing' || state.roundToken !== roundToken) return;

  // Timer expired: play a random card for every seat that did not lock in.
  for (const playerId of Object.keys(state.players)) {
    if (!state.choices[playerId]) autoPlayCard(state, playerId);
  }
  // Same resolution entry point as the "everyone locked in" path.
  finishRound(io, room);
}

// The ONLY place that resolves a round. Called by playCard and by the timer.
function finishRound(io, room) {
  const state = room.game;
  if (!state) return;
  const result = resolveRound(state, { now: Date.now() });
  if (!result.resolved) return; // already resolved by the other caller - nothing to do

  timers.clearRound(room.code);
  room.phase = state.phase;

  if (result.finished) {
    sendMatchViews(io, room, 'matchEnded', {
      reveal: result.reveal,
      winner: result.winner,
      scores: { ...state.scores },
    });
    return;
  }

  sendMatchViews(io, room, 'roundRevealed', { reveal: result.reveal });
  sendMatchViews(io, room, 'roundStarted', {
    round: state.round,
    arenaStat: state.arenaStat,
    deadline: state.deadline,
  });
  scheduleRoundTimer(io, room, state.roundToken);
}

function startRoundBroadcast(io, room) {
  const state = room.game;
  sendMatchViews(io, room, 'matchStarted', {
    round: state.round,
    arenaStat: state.arenaStat,
    deadline: state.deadline,
    rounds: state.regulationRounds,
  });
  sendMatchViews(io, room, 'roundStarted', {
    round: state.round,
    arenaStat: state.arenaStat,
    deadline: state.deadline,
  });
  scheduleRoundTimer(io, room, state.roundToken);
}

// ---------------------------------------------------------------- helpers

// Identity comes from the socket binding set at create/join/rejoin time.
function seatOf(socket) {
  const { roomCode, playerId } = socket.data;
  if (!roomCode || !playerId) return null;
  const room = rooms.getRoom(roomCode);
  if (!room) return null;
  if (!room.members[playerId]) return null;
  return { room, playerId };
}

function bindSocket(socket, room, playerId) {
  socket.data.roomCode = room.code;
  socket.data.playerId = playerId;
  socket.join(room.code);
}

// A seat whose 60s grace period expired. In a live match that is a forfeit.
function onGraceExpired(io, roomCode, playerId) {
  const room = rooms.getRoom(roomCode);
  if (!room) return;
  const member = room.members[playerId];
  if (!member || member.connected) return;

  const state = room.game;
  if (state && state.phase !== 'finished') {
    forfeitMatch(io, room, member, 'disconnected');
    return;
  }
  if (state) return; // match already over, keep the seat so they can read the result

  rooms.leaveRoom({ room, playerId });
  if (rooms.getRoom(roomCode)) {
    sendLobbyViews(io, room);
    io.to(room.code).emit('chatMessage', { system: true, text: `${member.name} left the room.` });
  }
}

// Ends a running match because a seat is gone. The remaining players still get
// a clean result screen instead of a frozen round.
function forfeitMatch(io, room, member, reason) {
  const state = room.game;
  if (!state || state.phase === 'finished') return;
  timers.clearRound(room.code);
  state.phase = 'finished';
  state.deadline = 0;
  state.winner = Object.keys(state.scores).find((t) => t !== (member?.team ?? '')) ?? 'draw';
  state.forfeitBy = member?.id ?? null;
  state.forfeitReason = reason;
  room.phase = 'finished';
  sendMatchViews(io, room, 'matchEnded', {
    reason,
    winner: state.winner,
    scores: { ...state.scores },
    forfeitBy: state.forfeitBy,
  });
}

// ---------------------------------------------------------------- handlers

export function registerHandlers(io, socket) {
  const on = (event, handler) => {
    socket.on(event, (...args) => {
      const ack = typeof args[args.length - 1] === 'function' ? args.pop() : null;
      const payload = args[0] && typeof args[0] === 'object' ? args[0] : {};
      try {
        handler(payload, ack);
      } catch (err) {
        // A thrown handler must never take the process down, and the client
        // must not learn anything about the error internals.
        log.error('handler failed', { event, reason: err?.message });
        fail(socket, ack, 'INTERNAL');
      }
    });
  };

  // ---- room lifecycle ----

  on('createRoom', (payload, ack) => {
    const result = rooms.createRoom({
      name: payload.name,
      mode: payload.mode,
      theme: payload.theme,
      socketId: socket.id,
    });
    if (!result.ok) return fail(socket, ack, result.code);
    bindSocket(socket, result.room, result.playerId);
    // The session token is returned ONLY to the socket that created the room.
    if (ack) ack({ ok: true, token: result.token, playerId: result.playerId, roomCode: result.room.code });
    sendLobbyViews(io, result.room);
  });

  on('joinRoom', (payload, ack) => {
    const result = rooms.joinRoom({
      code: payload.roomCode,
      name: payload.name,
      socketId: socket.id,
    });
    if (!result.ok) return fail(socket, ack, result.code);
    bindSocket(socket, result.room, result.playerId);
    if (ack) ack({ ok: true, token: result.token, playerId: result.playerId, roomCode: result.room.code });
    sendLobbyViews(io, result.room);
    io.to(result.room.code).emit('chatMessage', {
      system: true,
      text: `${result.room.members[result.playerId].name} joined the room.`,
    });
  });

  on('rejoinRoom', (payload, ack) => {
    const result = rooms.rejoinRoom({ token: payload.token, socketId: socket.id });
    if (!result.ok) return fail(socket, ack, result.code);
    const { room, playerId } = result;

    bindSocket(socket, room, playerId);
    timers.clearGrace(room.code, playerId); // seat is claimed again
    rooms.setConnected(room, playerId, true, socket.id);
    if (room.game) setConnected(room.game, playerId, true);

    if (ack) ack({ ok: true, playerId, roomCode: room.code });

    if (room.game) {
      // Re-sync: the match view is enough to rebuild the whole screen.
      sendMatchViews(io, room, 'roomUpdated', { rejoined: playerId });
      const state = room.game;
      if (state.phase === 'choosing') {
        io.to(socket.id).emit('roundStarted', {
          round: state.round,
          arenaStat: state.arenaStat,
          deadline: state.deadline,
          view: buildMatchView({ state, forPlayerId: playerId, serverNow: Date.now() }),
        });
      }
    } else {
      sendLobbyViews(io, room);
    }
  });

  on('chooseTeam', (payload, ack) => {
    const seat = seatOf(socket);
    if (!seat) return fail(socket, ack, 'NOT_IN_ROOM');
    const result = rooms.chooseTeam({ room: seat.room, playerId: seat.playerId, team: payload.team });
    if (!result.ok) return fail(socket, ack, result.code);
    if (ack) ack({ ok: true });
    sendLobbyViews(io, seat.room);
  });

  // ---- card builder ----

  on('addCardName', (payload, ack) => {
    const seat = seatOf(socket);
    if (!seat) return fail(socket, ack, 'NOT_IN_ROOM');
    const result = rooms.addCardName({ room: seat.room, playerId: seat.playerId, rawName: payload.name });
    if (!result.ok) return fail(socket, ack, result.code);
    if (ack) ack({ ok: true, entry: { key: result.entry.key, name: result.entry.name, status: result.entry.status } });
    // Broadcast the pending state immediately, then refresh when the card is
    // ready. The slot is already reserved server-side, so no double add.
    sendLobbyViews(io, seat.room);
    if (result.entry.promise) {
      result.entry.promise.then(() => {
        if (rooms.getRoom(seat.room.code) === seat.room) sendLobbyViews(io, seat.room);
      });
    }
  });

  on('removeCardName', (payload, ack) => {
    const seat = seatOf(socket);
    if (!seat) return fail(socket, ack, 'NOT_IN_ROOM');
    const result = rooms.removeCardName({ room: seat.room, playerId: seat.playerId, rawName: payload.name });
    if (!result.ok) return fail(socket, ack, result.code);
    if (ack) ack({ ok: true });
    sendLobbyViews(io, seat.room);
  });

  on('listCardCatalog', (payload, ack) => {
    // Static theme info for the builder UI. No room state involved, and no
    // user input is echoed back except a validated theme id.
    if (!ack) return;
    const themeId = isKnownTheme(payload.theme) ? payload.theme : 'generic';
    ack({
      ok: true,
      theme: themeId, // echoed so the client can drop a stale response
      themes: Object.entries(THEMES).map(([id, t]) => ({ id, label: t.label, color: t.color })),
      catalog: getTheme(themeId).defaults,
    });
  });

  // ---- match ----

  on('startMatch', async (payload, ack) => {
    const seat = seatOf(socket);
    if (!seat) return fail(socket, ack, 'NOT_IN_ROOM');
    const result = await rooms.startMatch({ room: seat.room, playerId: seat.playerId, now: Date.now() });
    if (!result.ok) return fail(socket, ack, result.code);
    if (ack) ack({ ok: true });
    seat.room.phase = result.state.phase;
    startRoundBroadcast(io, seat.room);
  });

  on('playCard', (payload, ack) => {
    const seat = seatOf(socket);
    if (!seat) return fail(socket, ack, 'NOT_IN_ROOM');
    const state = seat.room.game;
    if (!state) return fail(socket, ack, 'MATCH_NOT_STARTED');

    // Authoritative lock-in: phase, seat, ownership and duplicates all checked
    // inside the engine, synchronously.
    const result = lockIn(state, seat.playerId, payload.cardId);
    if (!result.ok) return fail(socket, ack, result.code);
    if (ack) ack({ ok: true });

    // Tell everyone that a seat is locked - but not which card.
    for (const member of Object.values(seat.room.members)) {
      if (!member.connected || !member.socketId) continue;
      io.to(member.socketId).emit('playerLockedIn', { playerId: seat.playerId, round: state.round });
    }

    // Last card in -> resolve now. The round timer may fire in the same tick;
    // resolveRound() is synchronous and phase-guarded, so only one of them wins.
    if (allLocked(state)) finishRound(io, seat.room);
  });

  on('leaveRoom', (payload, ack) => {
    const seat = seatOf(socket);
    if (!seat) return fail(socket, ack, 'NOT_IN_ROOM');
    const { room, playerId } = seat;
    const member = room.members[playerId];

    if (room.game && room.game.phase !== 'finished') {
      // Leaving mid-match is a forfeit for your team.
      forfeitMatch(io, room, member, 'left');
    } else if (room.game) {
      rooms.leaveRoom({ room, playerId });
    } else {
      rooms.leaveRoom({ room, playerId });
      if (rooms.getRoom(room.code)) sendLobbyViews(io, room);
    }

    timers.clearGrace(room.code, playerId);
    socket.leave(room.code);
    socket.data.roomCode = null;
    socket.data.playerId = null;
    if (ack) ack({ ok: true });
  });

  // ---- chat (phase 1 leftover, still handy in the lobby) ----

  on('chat', (payload) => {
    const seat = seatOf(socket);
    if (!seat) return;
    const text = sanitizeChat(payload.text);
    if (!text) return;
    io.to(seat.room.code).emit('chatMessage', {
      from: seat.playerId,
      name: seat.room.members[seat.playerId].name,
      text,
      ts: Date.now(),
    });
  });

  // ---- disconnect ----

  socket.on('disconnect', () => {
    try {
      const seat = seatOf(socket);
      if (!seat) return;
      const { room, playerId } = seat;
      const member = room.members[playerId];

      // Only the socket that CURRENTLY owns the seat may mark it offline.
      // This is the rejoin race guard: if the player already rejoined on a new
      // socket, the old socket's close event must not undo that.
      if (member.socketId !== socket.id) return;

      member.connected = false;
      member.graceUntil = Date.now() + CONFIG.reconnectMs;
      if (room.game) setConnected(room.game, playerId, false);

      // 60s grace period: the seat is held, not deleted.
      timers.setGrace(room.code, playerId, {
        delayMs: CONFIG.reconnectMs,
        onTimeout: () => onGraceExpired(io, room.code, playerId),
      });

      if (room.game) sendMatchViews(io, room, 'roomUpdated', { disconnected: playerId });
      else sendLobbyViews(io, room);
    } catch (err) {
      log.error('disconnect handler failed', { reason: err?.message });
    }
  });
}
