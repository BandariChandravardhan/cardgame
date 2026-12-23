// End-to-end: the round timer, and the disconnect grace period.
//
// Both are time-based, and a test that sleeps for 30 real seconds is a test
// nobody runs. So this file shortens the timers BEFORE the server modules are
// loaded. That works because `node --test` gives every test file its own child
// process, and because the harness is imported dynamically below - a static
// import would be hoisted above the env assignment and config.js would read the
// defaults.

process.env.TURN_MS = '300'; // 30s in production, 300ms here
process.env.RECONNECT_MS = '300'; // 60s in production, 300ms here

const { startServer, waitFor, player, resetAll } = await import('./socketHarness.js');
const test = (await import('node:test')).default;
const assert = (await import('node:assert/strict')).default;

// Set up a 1v1 room that is already in the "choosing" phase.
async function startMatch(t) {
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
  assert.equal(joined.ok, true);
  await waitFor(() => a.state.view?.phase === 'building');

  await a.ack('startMatch', {});
  await waitFor(() => a.state.view?.kind === 'match' && b.state.view?.kind === 'match');

  return { server, a, b, created, joined };
}

test('the round timer plays a random card for every idle seat, once per round', async (t) => {
  const { a, b } = await startMatch(t);

  // NOBODY calls playCard. The match must still reach a result.
  const startedAt = Date.now();
  const ended = await waitFor(() => a.state.ended && b.state.ended, { timeoutMs: 15000 });
  const elapsed = Date.now() - startedAt;

  // Proof that the SERVER drove it: six rounds at 300ms cannot finish faster
  // than ~1.2s. If the round resolved on the start click, this would be ~0ms.
  assert.ok(elapsed >= 1200, `match finished in ${elapsed}ms, which is too fast to be timer driven`);

  assert.equal(ended.view.phase, 'finished');
  assert.ok(['A', 'B', 'draw'].includes(ended.winner));

  // One reveal per round, no round scored twice.
  const reveals = a.state.events
    .filter((e) => e.event === 'roundRevealed' || e.event === 'matchEnded')
    .map((e) => e.payload.reveal)
    .filter(Boolean);
  const rounds = reveals.map((r) => r.round);
  assert.equal(new Set(rounds).size, rounds.length, `a round was scored twice: ${rounds.join(',')}`);
  assert.ok(rounds.length >= 6, `expected at least 6 reveals, saw ${rounds.length}`);

  // Every card was auto-played by the server, and every seat played.
  for (const reveal of reveals) {
    assert.equal(reveal.plays.length, 2, 'both seats reveal together');
    for (const play of reveal.plays) {
      assert.equal(play.auto, true, `round ${reveal.round}: card was not auto-played`);
      assert.ok(play.card?.id, 'auto-play needs a real card');
      assert.equal(play.card.power + play.card.speed + play.card.brain, 15);
    }
  }

  // Scores still equal the points awarded, even with no human input.
  const allReveals = [...new Map(reveals.map((r) => [r.round, r])).values()];
  const expectedA = allReveals.filter((r) => r.winnerTeam === 'A').length;
  const expectedB = allReveals.filter((r) => r.winnerTeam === 'B').length;
  assert.equal(ended.scores.A, expectedA, 'team A score matches its reveals');
  assert.equal(ended.scores.B, expectedB, 'team B score matches its reveals');
});

test('the timer and a late playCard converge on exactly one resolution', async (t) => {
  const { a, b } = await startMatch(t);

  // Alice plays immediately. Bob never does, so the timer plays for him.
  const card = a.state.view.you.hand[0];
  const played = await a.ack('playCard', { cardId: card.id });
  assert.equal(played.ok, true, 'Alice locked in before the timer');

  // Round 1 resolves when the 300ms timer fires (or instantly if both lock in).
  await waitFor(() => a.state.view.round > 1 || a.state.ended, { timeoutMs: 5000 });

  const afterRound1 = a.state.events.filter(
    (e) => (e.event === 'roundRevealed' || e.event === 'matchEnded') && e.payload.reveal?.round === 1,
  );
  assert.equal(afterRound1.length, 1, 'round 1 resolved exactly once');

  // Alice's real pick was kept, and Bob's was filled in by the server.
  const reveal = afterRound1[0].payload.reveal;
  const alicePlay = reveal.plays.find((p) => p.playerId === created(a));
  assert.ok(alicePlay, 'Alice appears in the reveal');
  assert.equal(alicePlay.auto, false, 'a real pick is never overwritten by the timer');
  const bobPlay = reveal.plays.find((p) => p.playerId !== created(a));
  assert.equal(bobPlay.auto, true, 'the idle seat was auto-played');
});

// The player id Alice got from createRoom, as recorded on her own view.
function created(a) {
  return a.state.events.find((e) => e.event === 'roomUpdated' && e.payload.view?.you?.id)?.payload.view.you.id
    ?? a.state.view?.you?.id;
}

test('a seat that never comes back forfeits when the grace period expires', async (t) => {
  const { a, b, joined } = await startMatch(t);

  // Bob vanishes and never rejoins.
  b.socket.disconnect();

  // Alice sees the seat drop, then the match is ended for her - not left frozen.
  await waitFor(() => a.state.view.players[joined.playerId]?.connected === false, { timeoutMs: 5000 });
  const ended = await waitFor(() => a.state.ended, { timeoutMs: 10000 });

  assert.equal(ended.reason, 'disconnected', 'ended because a seat left the grace period');
  assert.equal(ended.forfeitBy, joined.playerId, 'the absent seat is named as the forfeiter');
  assert.equal(ended.winner, 'A', 'the remaining team wins by forfeit');
  assert.equal(ended.view.phase, 'finished');

  // Bob is the only player on team B, so Alice's side is the winner.
  assert.notEqual(ended.winner, 'draw');
});

test('rejoining inside the grace period cancels the forfeit', async (t) => {
  const { server, a, b, joined } = await startMatch(t);

  b.socket.disconnect();
  await waitFor(() => a.state.view.players[joined.playerId]?.connected === false, { timeoutMs: 5000 });

  // Back before the 300ms grace expires.
  const bob2 = player(server.url);
  t.after(() => bob2.socket.disconnect());
  await bob2.ready;
  const rejoined = await bob2.ack('rejoinRoom', { token: joined.token });
  assert.equal(rejoined.ok, true, 'rejoined inside the grace window');

  // The grace timer was cleared, so no forfeit fires afterwards.
  await waitFor(() => a.state.view.players[joined.playerId]?.connected === true, { timeoutMs: 5000 });
  await new Promise((resolve) => setTimeout(resolve, 600));
  assert.equal(a.state.ended, null, 'no forfeit after a successful rejoin');
});
