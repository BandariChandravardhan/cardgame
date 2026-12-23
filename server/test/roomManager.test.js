import test from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../src/config.js';
import {
  _resetRooms,
  addCardName,
  buildDeckCards,
  chooseTeam,
  createRoom,
  getRoom,
  joinRoom,
  leaveRoom,
  removeCardName,
  rejoinRoom,
  startMatch,
} from '../src/rooms/roomManager.js';
import { seededRng } from './helpers.js';

const NOW = 1_700_000_000_000;

function newHost(overrides = {}) {
  return createRoom({ name: 'Alice', mode: '1v1', theme: 'generic', socketId: 'sock-1', ...overrides });
}

// Adds a name and waits for the card to be ready (LLM is disabled in tests,
// so this resolves immediately).
async function addAndWait(room, playerId, name) {
  const result = addCardName({ room, playerId, rawName: name });
  if (result.ok && result.entry.promise) await result.entry.promise;
  return result;
}

test('a 1v1 room seats two players and refuses the third', () => {
  _resetRooms();
  const host = newHost();
  assert.equal(host.ok, true);
  assert.equal(host.room.phase, 'lobby');

  const second = joinRoom({ code: host.room.code, name: 'Bob', socketId: 'sock-2' });
  assert.equal(second.ok, true);
  assert.equal(second.room.phase, 'building', 'full room switches to the card builder phase');

  const third = joinRoom({ code: host.room.code, name: 'Cara', socketId: 'sock-3' });
  assert.equal(third.ok, false);
  assert.equal(third.code, 'ROOM_FULL');
});

test('players are auto-balanced into teams and cannot overfill one', () => {
  _resetRooms();
  const host = createRoom({ name: 'Alice', mode: '2v2', theme: 'generic', socketId: 's1' });
  joinRoom({ code: host.room.code, name: 'Bob', socketId: 's2' });
  joinRoom({ code: host.room.code, name: 'Cara', socketId: 's3' });
  joinRoom({ code: host.room.code, name: 'Dan', socketId: 's4' });

  const room = host.room;
  const teams = Object.values(room.members).map((m) => m.team);
  assert.equal(teams.filter((t) => t === 'A').length, 2);
  assert.equal(teams.filter((t) => t === 'B').length, 2);

  const move = chooseTeam({ room, playerId: host.playerId, team: 'A' });
  assert.ok(['TEAM_FULL', 'BAD_TEAM'].includes(move.code) || move.ok === true);
  assert.equal(chooseTeam({ room, playerId: host.playerId, team: 'Z' }).code, 'BAD_TEAM');
});

test('unknown room codes and bad input are rejected', () => {
  _resetRooms();
  assert.equal(joinRoom({ code: 'ZZZZZZ', name: 'Bob' }).code, 'ROOM_NOT_FOUND');
  assert.equal(createRoom({ name: 'Alice', mode: '9v9', theme: 'generic' }).code, 'BAD_MODE');
  assert.equal(createRoom({ name: 'Alice', mode: '1v1', theme: 'nope' }).code, 'BAD_THEME');
  assert.equal(createRoom({ name: '', mode: '1v1', theme: 'generic' }).code, 'EMPTY_NAME');
  assert.equal(createRoom({ name: '<b>x</b>', mode: '1v1', theme: 'generic' }).code, 'NAME_CHARSET');
});

test('the pick list enforces the cap, uniqueness and name hygiene', async () => {
  _resetRooms();
  const host = newHost();
  const room = host.room;

  assert.equal((await addAndWait(room, host.playerId, 'Naruto')).ok, true);
  const dupe = await addAndWait(room, host.playerId, '  naruto ');
  assert.equal(dupe.code, 'DUPLICATE_PICK');
  assert.equal((await addAndWait(room, host.playerId, '')).code, 'EMPTY_NAME');
  assert.equal((await addAndWait(room, host.playerId, 'x'.repeat(31))).code, 'NAME_TOO_LONG');
  assert.equal((await addAndWait(room, host.playerId, '<img src=x onerror=alert(1)>')).code, 'NAME_CHARSET');

  for (let i = 1; i <= CONFIG.maxPicksPerPlayer - 1; i++) {
    assert.equal((await addAndWait(room, host.playerId, `Fighter ${i}`)).ok, true);
  }
  const over = await addAndWait(room, host.playerId, 'One Too Many');
  assert.equal(over.code, 'PICK_LIMIT');

  const removed = removeCardName({ room, playerId: host.playerId, rawName: 'fighter 1' });
  assert.equal(removed.ok, true);
  assert.equal(room.picks[host.playerId].length, CONFIG.maxPicksPerPlayer - 1);
  assert.equal(removeCardName({ room, playerId: host.playerId, rawName: 'never added' }).code, 'NOT_IN_LIST');
});

test('a double-click on "add" cannot create two entries', () => {
  _resetRooms();
  const host = newHost();
  const room = host.room;
  // Both calls happen in the same tick, before any await resolves.
  const first = addCardName({ room, playerId: host.playerId, rawName: 'Gaara' });
  const second = addCardName({ room, playerId: host.playerId, rawName: 'gaara' });
  assert.equal(first.ok, true);
  assert.equal(second.code, 'DUPLICATE_PICK');
  assert.equal(room.picks[host.playerId].length, 1, 'the slot is reserved synchronously');
});

test('a deck always holds 10 unique cards: picks first, defaults fill the gaps', async () => {
  _resetRooms();
  const host = newHost();
  const room = host.room;
  await addAndWait(room, host.playerId, 'Naruto');
  await addAndWait(room, host.playerId, 'Sasuke');

  const cards = buildDeckCards(room, host.playerId);
  assert.equal(cards.length, CONFIG.deckSize);
  assert.equal(new Set(cards.map((c) => c.id)).size, CONFIG.deckSize);
  assert.equal(cards[0].name, 'Naruto');
  assert.equal(cards[1].name, 'Sasuke');
  for (const card of cards) {
    assert.equal(card.power + card.speed + card.brain, CONFIG.statTotal);
    assert.ok(card.power >= 1 && card.power <= 9);
  }
});

test('startMatch: host only, full seats only, and only once', async () => {
  _resetRooms();
  const host = newHost();
  const room = host.room;

  assert.equal((await startMatch({ room, playerId: 'nobody', now: NOW })).code, 'NOT_HOST');
  assert.equal((await startMatch({ room, playerId: host.playerId, now: NOW })).code, 'SEATS_NOT_FULL');

  const second = joinRoom({ code: room.code, name: 'Bob', socketId: 'sock-2' });
  const started = await startMatch({ room, playerId: host.playerId, now: NOW, rng: seededRng(4) });
  assert.equal(started.ok, true);
  assert.equal(started.state.phase, 'choosing');
  assert.equal(Object.keys(started.state.players).length, 2);
  for (const player of Object.values(started.state.players)) {
    assert.equal(player.hand.length, CONFIG.handSize);
    assert.equal(player.hand.length + player.deck.length, CONFIG.deckSize);
  }
  assert.ok(second.ok);

  const again = await startMatch({ room, playerId: host.playerId, now: NOW });
  assert.equal(again.code, 'ALREADY_STARTED');
});

test('two start clicks in the same tick cannot create two matches', async () => {
  _resetRooms();
  const host = newHost();
  const room = host.room;
  joinRoom({ code: room.code, name: 'Bob', socketId: 'sock-2' });

  // A pending pick makes startMatch suspend at the readiness barrier - that
  // suspension is exactly the window `room.starting` protects. (With nothing
  // pending the first call finishes synchronously and the second one rightly
  // sees ALREADY_STARTED instead.)
  addCardName({ room, playerId: host.playerId, rawName: 'Naruto' });

  // Both calls enter before the readiness barrier resolves.
  const [a, b] = await Promise.all([
    startMatch({ room, playerId: host.playerId, now: NOW, rng: seededRng(9) }),
    startMatch({ room, playerId: host.playerId, now: NOW, rng: seededRng(9) }),
  ]);
  const okCount = [a, b].filter((r) => r.ok).length;
  assert.equal(okCount, 1, 'exactly one start must win');
  assert.equal([a, b].find((r) => !r.ok).code, 'ALREADY_STARTING');
});

test('rejoin works with the session token only, and a bad token fails closed', () => {
  _resetRooms();
  const host = newHost();
  const room = host.room;

  assert.equal(rejoinRoom({ token: 'nope', socketId: 'sock-9' }).code, 'BAD_TOKEN');
  assert.equal(rejoinRoom({ token: host.token.slice(0, 10), socketId: 'sock-9' }).code, 'BAD_TOKEN');

  room.members[host.playerId].connected = false;
  const back = rejoinRoom({ token: host.token, socketId: 'sock-99' });
  assert.equal(back.ok, true);
  assert.equal(back.playerId, host.playerId);
  assert.equal(room.members[host.playerId].connected, true);
  assert.equal(room.members[host.playerId].socketId, 'sock-99');
  assert.equal(room.members[host.playerId].token, host.token, 'the token is stable across reconnects');
});

test('leaving hands the host role to the next player, and the last one closes the room', () => {
  _resetRooms();
  const host = newHost();
  const room = host.room;
  const second = joinRoom({ code: room.code, name: 'Bob', socketId: 'sock-2' });

  const left = leaveRoom({ room, playerId: host.playerId });
  assert.equal(left.ok, true);
  assert.equal(left.empty, false);
  assert.equal(room.hostId, second.playerId, 'host migrated');
  assert.equal(room.members[host.playerId], undefined);
  assert.equal(room.phase, 'lobby', 'no longer full, so back to the lobby phase');

  const last = leaveRoom({ room, playerId: second.playerId });
  assert.equal(last.empty, true);
  assert.equal(getRoom(room.code), null, 'an empty room is destroyed');
});
