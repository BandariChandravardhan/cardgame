// End-to-end test: real Socket.IO clients against a real server.
//
// The unit tests cover the pure engine. This file covers the part that only
// shows up when several sockets talk to one process at the same time:
//   - each player receives THEIR OWN view (no opponent hand, no secret pick)
//   - a round resolves once, after the last seat locks in
//   - a full match reaches matchEnded with a coherent score
//   - a disconnected seat can be reclaimed with the session token
//
// Transport is forced to websocket: the polling fallback would add timing noise
// without testing anything extra.

import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer, waitFor, player, autoPlay, resetAll } from './socketHarness.js';

// ---------------------------------------------------------------- tests

test('two clients play a full 1v1 match: personal views, one reveal per round, a winner', async (t) => {
  resetAll();
  const server = await startServer();
  t.after(async () => {
    await server.close();
    resetAll();
  });

  const a = player(server.url);
  const b = player(server.url);
  t.after(() => {
    a.socket.disconnect();
    b.socket.disconnect();
  });
  await Promise.all([a.ready, b.ready]);

  // --- lobby ---
  const created = await a.ack('createRoom', { name: 'Alice', mode: '1v1', theme: 'generic' });
  assert.equal(created.ok, true, 'room created');
  const code = created.roomCode;
  assert.equal(code.length, 6);

  const joined = await b.ack('joinRoom', { roomCode: code, name: 'Bob' });
  assert.equal(joined.ok, true, 'second player joined');

  // Once both seats are filled the server flips the room to "building" (the
  // Card Builder). Give it a moment: the phase change is broadcast.
  await waitFor(() => a.state.view?.phase === 'building' && b.state.view?.phase === 'building');

  // The lobby view must carry the mode rules so the UI never hardcodes them.
  assert.equal(a.state.view.teamSize, 1);
  assert.equal(a.state.view.capacity, 2);
  assert.equal(a.state.view.maxPicks, 10);
  assert.deepEqual(a.state.view.teams, ['A', 'B']);

  // --- card builder ---
  const added = await a.ack('addCardName', { name: 'Rook' });
  assert.equal(added.ok, true);
  const dup = await a.ack('addCardName', { name: '  rook  ' });
  assert.equal(dup.ok, false, 'duplicate names are rejected case-insensitively');
  assert.equal(dup.code, 'DUPLICATE_PICK');

  // The catalog the builder UI reads: theme objects, not bare strings.
  const catalog = await a.ack('listCardCatalog', { theme: 'generic' });
  assert.equal(catalog.ok, true);
  assert.equal(catalog.theme, 'generic');
  assert.ok(Array.isArray(catalog.themes) && catalog.themes.length > 0);
  assert.ok(catalog.themes.every((th) => th.id && th.label && th.color));
  assert.ok(catalog.catalog.includes('Rook'));

  // --- start ---
  // Attach the auto-player BEFORE startMatch. The server broadcasts
  // matchStarted and round 1 back to back, so a listener attached after the
  // start ack would miss round 1 completely.
  autoPlay(a);
  autoPlay(b);

  await waitFor(() => a.state.view.you.picks.every((p) => p.status === 'ready'));
  const started = await a.ack('startMatch', {});
  assert.equal(started.ok, true, 'host started the match');

  // A non-host cannot start a second match, and neither can the host now.
  const again = await b.ack('startMatch', {});
  assert.equal(again.ok, false);

  await waitFor(() => a.state.view?.kind === 'match' && b.state.view?.kind === 'match');

  // --- match ---
  const ended = await waitFor(() => a.state.ended && b.state.ended, { timeoutMs: 15000 });

  assert.equal(ended.view.phase, 'finished');
  assert.ok(['A', 'B', 'draw'].includes(ended.winner), `unexpected winner ${ended.winner}`);

  const roundsPlayed = a.state.events.filter((e) => e.event === 'roundRevealed').length;
  assert.ok(roundsPlayed >= 5, `expected at least 5 reveals, saw ${roundsPlayed}`);

  // Every round award is visible to both players and identical to both.
  const revealsA = a.state.events.filter((e) => e.event === 'roundRevealed').map((e) => e.payload.reveal);
  const revealsB = b.state.events.filter((e) => e.event === 'roundRevealed').map((e) => e.payload.reveal);
  assert.equal(revealsA.length, revealsB.length, 'both clients saw the same number of reveals');

  // Each reveal must show every seat's card: that is the only moment cards are public.
  for (const reveal of revealsA) {
    assert.equal(reveal.plays.length, 2, 'both seats are revealed together');
    for (const play of reveal.plays) {
      assert.ok(play.card?.id, 'revealed card present');
      assert.equal(play.card.power + play.card.speed + play.card.brain, 15, 'card stats always total 15');
    }
  }

  // The decisive round is delivered as matchEnded.reveal, not roundRevealed,
  // so the tally has to include it or it misses the last point awarded.
  const allReveals = [...revealsA];
  if (ended.reveal && !allReveals.some((r) => r.round === ended.reveal.round)) {
    allReveals.push(ended.reveal);
  }

  // The score at the end must equal the points actually awarded in the reveals.
  let expectedA = 0;
  let expectedB = 0;
  for (const reveal of allReveals) {
    if (reveal.winnerTeam === 'A') expectedA += 1;
    if (reveal.winnerTeam === 'B') expectedB += 1;
  }
  assert.equal(ended.scores.A, expectedA, 'team A score matches its reveals');
  assert.equal(ended.scores.B, expectedB, 'team B score matches its reveals');

  assert.ok(allReveals.length >= 6, `regulation is six rounds, saw ${allReveals.length}`);
  const cardsPlayed = allReveals.flatMap((r) => r.plays).length;
  assert.ok(cardsPlayed >= 12, 'six rounds means twelve cards played');
});

test('mid-round: an opponent pick stays secret until both seats have locked in', async (t) => {
  resetAll();
  const server = await startServer();
  t.after(async () => {
    await server.close();
    resetAll();
  });

  const a = player(server.url);
  const b = player(server.url);
  t.after(() => {
    a.socket.disconnect();
    b.socket.disconnect();
  });
  await Promise.all([a.ready, b.ready]);

  const created = await a.ack('createRoom', { name: 'Alice', mode: '1v1', theme: 'marvel' });
  await b.ack('joinRoom', { roomCode: created.roomCode, name: 'Bob' });
  await waitFor(() => a.state.view?.phase === 'building');

  // Card ids are deterministic per theme+name, so two decks built from the
  // default pool share ids. To make "a card you do not own" an unambiguous
  // probe, Alice fills her whole deck with names Bob cannot possibly hold.
  for (let i = 1; i <= 10; i += 1) {
    const pick = await a.ack('addCardName', { name: `Alice Hero ${i}` });
    assert.equal(pick.ok, true, `pick ${i} accepted`);
  }
  await waitFor(() => a.state.view.you.picks.every((p) => p.status === 'ready'));

  await a.ack('startMatch', {});
  await waitFor(() => a.state.view?.kind === 'match' && b.state.view?.kind === 'match');

  // Alice locks in. Bob has not.
  const aView = a.state.view;
  const aCard = aView.you.hand[0];
  const played = await a.ack('playCard', { cardId: aCard.id });
  assert.equal(played.ok, true);

  // Bob is told SOMETHING is locked, but not WHAT.
  await waitFor(() => b.state.lockedIn.length > 0);
  const lockEvent = b.state.lockedIn.at(-1);
  assert.equal(lockEvent.playerId, created.playerId);
  assert.ok(!JSON.stringify(lockEvent).includes(aCard.id), 'the lock event must not carry the card');
  assert.ok(!JSON.stringify(lockEvent).includes(aCard.name), 'the lock event must not carry the name');

  // Bob's whole view must not contain Alice's card either.
  const bobView = JSON.stringify(b.state.view);
  assert.equal(b.state.view.players[created.playerId].lockedIn, true);
  assert.equal(b.state.view.players[created.playerId].revealedCard, null, 'not revealed yet');
  assert.ok(!bobView.includes(aCard.id), 'Alice card id leaked into Bob view');
  assert.ok(!bobView.includes(aCard.name), 'Alice card name leaked into Bob view');
  assert.equal(b.state.view.players[created.playerId].hand, undefined, 'no hand for other seats');

  // Alice cannot lock in twice for the same round.
  const twice = await a.ack('playCard', { cardId: aView.you.hand[1].id });
  assert.equal(twice.ok, false);
  assert.equal(twice.code, 'ALREADY_LOCKED');

  // A seat that has NOT locked in yet cannot play a card it does not own.
  // (This probe has to come from Bob: Alice is already locked, so for her the
  // server answers ALREADY_LOCKED before it ever looks at the card id.)
  const stolen = await b.ack('playCard', { cardId: 'c_does_not_exist' });
  assert.equal(stolen.ok, false);
  assert.equal(stolen.code, 'CARD_NOT_IN_HAND');

  // Nor a card that exists but sits in the opponent's hand.
  const opponentCard = aView.you.hand[2];
  const stolenReal = await b.ack('playCard', { cardId: opponentCard.id });
  assert.equal(stolenReal.ok, false, 'Bob cannot play Alice card');
  assert.equal(stolenReal.code, 'CARD_NOT_IN_HAND');

  // Now Bob locks in: the round resolves once, and the cards become public.
  const bCard = b.state.view.you.hand[0];
  await b.ack('playCard', { cardId: bCard.id });

  await waitFor(() => a.state.view.phase === 'reveal' || a.state.view.round > 1 || a.state.ended);
  const reveals = a.state.events.filter((e) => e.event === 'roundRevealed');
  assert.equal(reveals.length, 1, 'a round resolves exactly once');
  assert.equal(reveals[0].payload.reveal.plays.length, 2);
});

test('a disconnected seat is reclaimed with the session token, not the socket id', async (t) => {
  resetAll();
  const server = await startServer();
  t.after(async () => {
    await server.close();
    resetAll();
  });

  const a = player(server.url);
  const b = player(server.url);
  t.after(() => {
    a.socket.disconnect();
    b.socket.disconnect();
  });
  await Promise.all([a.ready, b.ready]);

  const created = await a.ack('createRoom', { name: 'Alice', mode: '1v1', theme: 'generic' });
  const joined = await b.ack('joinRoom', { roomCode: created.roomCode, name: 'Bob' });
  await waitFor(() => a.state.view?.phase === 'building');
  await a.ack('startMatch', {});
  await waitFor(() => a.state.view?.kind === 'match' && b.state.view?.kind === 'match');

  // Bob's tab dies mid-match.
  b.socket.disconnect();

  // Alice sees the seat go offline, but the seat is HELD (60s grace), not deleted.
  await waitFor(() => a.state.view.players[joined.playerId]?.connected === false);
  assert.ok(a.state.view.players[joined.playerId], 'seat still exists during grace period');

  // Bob comes back on a brand new socket with the same token.
  const bob2 = player(server.url);
  t.after(() => bob2.socket.disconnect());
  await bob2.ready;

  // The socket id alone is worthless: no token, no seat.
  const noToken = await bob2.ack('rejoinRoom', {});
  assert.equal(noToken.ok, false);
  assert.equal(noToken.code, 'BAD_TOKEN');

  const rejoined = await bob2.ack('rejoinRoom', { token: joined.token });
  assert.equal(rejoined.ok, true, 'the token reclaimed the seat');
  assert.equal(rejoined.playerId, joined.playerId, 'same seat, same player id');

  // Alice sees Bob connected again, and Bob got his hand back.
  await waitFor(() => a.state.view.players[joined.playerId]?.connected === true);
  await waitFor(() => bob2.state.view?.kind === 'match' && bob2.state.view.you.hand.length > 0);
  assert.equal(bob2.state.view.you.id, joined.playerId);

  // A forged token is refused.
  const forged = player(server.url);
  t.after(() => forged.socket.disconnect());
  await forged.ready;
  const bad = await forged.ack('rejoinRoom', { token: 'a'.repeat(64) });
  assert.equal(bad.ok, false);
  assert.equal(bad.code, 'BAD_TOKEN');
});
