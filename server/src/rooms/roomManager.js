// Room and seat management. Knows about rooms, seats, tokens and pick lists.
// Knows NOTHING about sockets (no io/socket objects here) and nothing about
// scoring (that is the engine's job).

import { CONFIG } from '../config.js';
import { cardCache } from '../cards/cache.js';
import { defaultPool, getTheme, isKnownTheme } from '../cards/themes.js';
import { validateName, validatePlayerName } from '../cards/sanitize.js';
import { newPlayerId, newRoomCode, newSessionToken } from '../utils/ids.js';
import { createMatchState } from '../game/engine.js';

const fail = (code) => ({ ok: false, code });

const rooms = new Map(); // roomCode -> room
const sessions = new Map(); // sessionToken -> { roomCode, playerId }

export function roomCount() {
  return rooms.size;
}

export function getRoom(code) {
  if (typeof code !== 'string') return null;
  return rooms.get(code.trim().toUpperCase()) ?? null;
}

export function resolveSession(token) {
  if (typeof token !== 'string' || token.length !== 64) return null;
  const entry = sessions.get(token);
  if (!entry) return null;
  const room = rooms.get(entry.roomCode);
  if (!room || !room.members[entry.playerId]) {
    sessions.delete(token);
    return null;
  }
  return { room, playerId: entry.playerId };
}

function teamsFor(mode) {
  return CONFIG.modes[mode]?.teams ?? [];
}

function capacityFor(mode) {
  const config = CONFIG.modes[mode];
  return config ? config.teams.length * config.teamSize : 0;
}

// ---------------------------------------------------------------- creating

export function createRoom({ name, mode, theme, socketId }) {
  if (rooms.size >= CONFIG.maxRooms) return fail('SERVER_FULL');
  if (!CONFIG.modes[mode]) return fail('BAD_MODE');
  if (!isKnownTheme(theme)) return fail('BAD_THEME');

  const nameCheck = validatePlayerName(name);
  if (!nameCheck.ok) return nameCheck;

  let code = newRoomCode();
  let guard = 0;
  while (rooms.has(code) && guard++ < 50) code = newRoomCode();
  if (rooms.has(code)) return fail('CODE_COLLISION');

  const room = {
    code,
    mode,
    theme,
    hostId: null,
    capacity: capacityFor(mode),
    phase: 'lobby',
    members: {}, // playerId -> { id, name, team, connected, socketId, token }
    picks: {}, // playerId -> [{ key, name, status, card, promise }]
    game: null,
    starting: false, // mutex for startMatch (see startMatch)
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
  rooms.set(code, room);

  const seated = seatPlayer(room, { name: nameCheck.name, socketId });
  if (!seated.ok) {
    rooms.delete(code);
    return seated;
  }
  room.hostId = seated.playerId;
  return { ok: true, room, token: seated.token, playerId: seated.playerId };
}

// ---------------------------------------------------------------- joining

// Pick the emptiest team that still has space. Keeps 1v1 and 2v2 balanced
// without the host having to babysit.
function pickTeamFor(room) {
  const mode = CONFIG.modes[room.mode];
  const ordered = [...mode.teams].sort((a, b) => teamSize(room, a) - teamSize(room, b));
  for (const team of ordered) {
    if (teamSize(room, team) < mode.teamSize) return team;
  }
  return null;
}

function teamSize(room, team) {
  return Object.values(room.members).filter((m) => m.team === team).length;
}

function seatPlayer(room, { name, socketId }) {
  if (Object.keys(room.members).length >= room.capacity) return fail('ROOM_FULL');
  const team = pickTeamFor(room);
  if (!team) return fail('ROOM_FULL');

  const playerId = newPlayerId();
  const token = newSessionToken();
  room.members[playerId] = {
    id: playerId,
    name,
    team,
    connected: true,
    socketId: socketId ?? null,
    token,
    graceUntil: 0,
  };
  room.picks[playerId] = [];
  sessions.set(token, { roomCode: room.code, playerId });
  room.updatedAt = Date.now();
  syncPhase(room);
  return { ok: true, playerId, token, team };
}

export function joinRoom({ code, name, socketId }) {
  const room = getRoom(code);
  if (!room) return fail('ROOM_NOT_FOUND');
  if (room.phase !== 'lobby' && room.phase !== 'building') return fail('MATCH_IN_PROGRESS');
  const nameCheck = validatePlayerName(name);
  if (!nameCheck.ok) return nameCheck;

  const seated = seatPlayer(room, { name: nameCheck.name, socketId });
  if (!seated.ok) return seated;
  return { ok: true, room, token: seated.token, playerId: seated.playerId };
}

// 'lobby' while seats are open, 'building' once everybody is in.
function syncPhase(room) {
  if (room.game) return; // match phases are owned by the engine
  room.phase = Object.keys(room.members).length >= room.capacity ? 'building' : 'lobby';
}

export function chooseTeam({ room, playerId, team }) {
  const mode = CONFIG.modes[room.mode];
  if (!mode.teams.includes(team)) return fail('BAD_TEAM');
  if (room.phase !== 'lobby' && room.phase !== 'building') return fail('WRONG_PHASE');
  const member = room.members[playerId];
  if (!member) return fail('NOT_SEATED');
  if (member.team === team) return { ok: true, changed: false };
  if (teamSize(room, team) >= mode.teamSize) return fail('TEAM_FULL');
  member.team = team;
  room.updatedAt = Date.now();
  return { ok: true, changed: true };
}

// ---------------------------------------------------------------- pick list

// Adds a name to a player's pick list. The slot is reserved synchronously
// (before any await) so a double-click cannot create two entries.
// The returned entry.promise settles when the card is ready.
export function addCardName({ room, playerId, rawName }) {
  if (room.phase !== 'lobby' && room.phase !== 'building') return fail('WRONG_PHASE');
  if (!room.members[playerId]) return fail('NOT_SEATED');

  const check = validateName(rawName);
  if (!check.ok) return check;

  const list = room.picks[playerId] ?? (room.picks[playerId] = []);
  if (list.length >= CONFIG.maxPicksPerPlayer) return fail('PICK_LIMIT');
  if (list.some((p) => p.key === check.key)) return fail('DUPLICATE_PICK');

  const entry = { key: check.key, name: check.name, status: 'pending', card: null, promise: null };
  list.push(entry);

  entry.promise = cardCache
    .resolve(room.theme, check.name)
    .then((card) => {
      entry.card = card;
      entry.status = 'ready';
    })
    .catch(() => {
      // Never leave a pick stuck in 'pending'.
      entry.card = cardCache.resolveSync(room.theme, check.name);
      entry.status = 'ready';
    })
    .finally(() => {
      entry.promise = null;
      room.updatedAt = Date.now();
    });

  return { ok: true, entry };
}

export function removeCardName({ room, playerId, rawName }) {
  if (room.phase !== 'lobby' && room.phase !== 'building') return fail('WRONG_PHASE');
  const list = room.picks[playerId];
  if (!list) return fail('NOT_SEATED');
  const check = validateName(rawName);
  if (!check.ok) return check;
  const index = list.findIndex((p) => p.key === check.key);
  if (index === -1) return fail('NOT_IN_LIST');
  list.splice(index, 1);
  room.updatedAt = Date.now();
  return { ok: true };
}

// ---------------------------------------------------------------- match start

// Build a 10-card deck: the player's own picks first, gaps filled with the
// theme defaults (deterministic, no network), then synthetic names if a theme
// pool is ever exhausted.
export function buildDeckCards(room, playerId) {
  const list = room.picks[playerId] ?? [];
  const cards = [];
  const taken = new Set();

  for (const entry of list) {
    if (cards.length >= CONFIG.deckSize) break;
    const card = entry.card ?? cardCache.resolveSync(room.theme, entry.name);
    if (taken.has(card.id)) continue;
    taken.add(card.id);
    cards.push(card);
  }

  for (const name of defaultPool(room.theme, new Set(cards.map((c) => c.name.toLowerCase())))) {
    if (cards.length >= CONFIG.deckSize) break;
    const card = cardCache.resolveSync(room.theme, name);
    if (taken.has(card.id)) continue;
    taken.add(card.id);
    cards.push(card);
  }

  let filler = 1;
  while (cards.length < CONFIG.deckSize) {
    const name = `${getTheme(room.theme).label} Recruit ${filler++}`;
    const card = cardCache.resolveSync(room.theme, name);
    if (taken.has(card.id)) continue;
    taken.add(card.id);
    cards.push(card);
  }

  return cards;
}

// startMatch has an await (the card readiness barrier), so it needs its own
// mutex: room.starting. Without it a double host-click would start two matches.
export async function startMatch({ room, playerId, now, rng }) {
  if (room.hostId !== playerId) return fail('NOT_HOST');
  if (room.game) return fail('ALREADY_STARTED');
  if (room.phase !== 'lobby' && room.phase !== 'building') return fail('WRONG_PHASE');
  if (room.starting) return fail('ALREADY_STARTING');
  if (Object.keys(room.members).length !== room.capacity) return fail('SEATS_NOT_FULL');

  room.starting = true; // set BEFORE the first await
  try {
    // Readiness barrier: wait until every pending card generation has settled.
    // Each promise already contains a timeout + deterministic fallback, so this
    // cannot hang the match.
    const pending = Object.values(room.picks).flat().map((p) => p.promise).filter(Boolean);
    if (pending.length > 0) await Promise.all(pending);

    balanceTeams(room);

    const seats = Object.values(room.members).map((m) => ({ id: m.id, name: m.name, team: m.team }));
    const decks = {};
    for (const seat of seats) {
      const cards = buildDeckCards(room, seat.id);
      if (cards.length !== CONFIG.deckSize) return fail('DECK_BUILD_FAILED');
      decks[seat.id] = cards;
    }

    room.game = createMatchState({
      roomCode: room.code,
      mode: room.mode,
      theme: room.theme,
      hostId: room.hostId,
      seats,
      decks,
      now,
      rng,
    });
    room.phase = room.game.phase;
    room.updatedAt = Date.now();
    return { ok: true, state: room.game };
  } catch (err) {
    return { ok: false, code: 'START_FAILED', detail: err?.message };
  } finally {
    room.starting = false;
  }
}

// If the host never picked teams, move players until every team is full.
function balanceTeams(room) {
  const mode = CONFIG.modes[room.mode];
  const members = Object.values(room.members);
  for (const team of mode.teams) {
    while (teamSize(room, team) < mode.teamSize) {
      const donor = members.find((m) => m.team !== team && teamSize(room, m.team) > mode.teamSize);
      if (!donor) break;
      donor.team = team;
    }
  }
}

// ---------------------------------------------------------------- rejoin / leave

// Rebinds a seat to a new socket using the session token. The socket id is
// only a delivery address; the token is the identity.
export function rejoinRoom({ token, socketId }) {
  const resolved = resolveSession(token);
  if (!resolved) return fail('BAD_TOKEN');
  const { room, playerId } = resolved;
  const member = room.members[playerId];
  member.socketId = socketId ?? null;
  member.connected = true;
  member.graceUntil = 0;
  room.updatedAt = Date.now();
  return { ok: true, room, playerId };
}

export function setConnected(room, playerId, connected, socketId) {
  const member = room.members[playerId];
  if (!member) return false;
  member.connected = Boolean(connected);
  if (connected && socketId) member.socketId = socketId;
  if (connected) member.graceUntil = 0;
  room.updatedAt = Date.now();
  return true;
}

export function leaveRoom({ room, playerId }) {
  const member = room.members[playerId];
  if (!member) return fail('NOT_SEATED');
  sessions.delete(member.token);
  delete room.members[playerId];
  delete room.picks[playerId];
  if (room.game) {
    delete room.game.players[playerId];
    delete room.game.choices[playerId];
  }
  // Host migration: the next connected player takes over.
  if (room.hostId === playerId) {
    const next = Object.values(room.members).find((m) => m.connected) ?? Object.values(room.members)[0];
    room.hostId = next ? next.id : null;
    if (room.game) room.game.hostId = room.hostId;
  }
  room.updatedAt = Date.now();
  const empty = Object.keys(room.members).length === 0;
  if (empty) destroyRoom(room.code);
  else if (!room.game) syncPhase(room);
  return { ok: true, empty };
}

export function destroyRoom(code) {
  const room = rooms.get(code);
  if (!room) return;
  for (const member of Object.values(room.members)) sessions.delete(member.token);
  rooms.delete(code);
}

export function touch(room) {
  room.updatedAt = Date.now();
  syncPhase(room);
}

// Test helper only - keeps unit tests independent of each other.
export function _resetRooms() {
  rooms.clear();
  sessions.clear();
}
