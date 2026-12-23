// End-to-end: 2v2 with four real sockets.
//
// The engine unit tests already cover teammate summing. What only shows up
// online is: four seats, team balancing on join, a team switch that must be
// refused when that team is full, and a round that waits for ALL FOUR seats
// before it resolves.

import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer, waitFor, player, autoPlay, resetAll } from './socketHarness.js';

test('2v2: four seats, team rules, and teammate totals in every reveal', async (t) => {
  resetAll();
  const server = await startServer();
  t.after(async () => {
    await server.close();
    resetAll();
  });

  const tabs = [player(server.url), player(server.url), player(server.url), player(server.url)];
  t.after(() => tabs.forEach((tab) => tab.socket.disconnect()));
  await Promise.all(tabs.map((tab) => tab.ready));
  const [host, p2, p3, p4] = tabs;

  // --- room and team balancing on join ---
  const created = await host.ack('createRoom', { name: 'Alice', mode: '2v2', theme: 'naruto' });
  assert.equal(created.ok, true, 'host created a 2v2 room');
  const code = created.roomCode;

  const j2 = await p2.ack('joinRoom', { roomCode: code, name: 'Bob' });
  const j3 = await p3.ack('joinRoom', { roomCode: code, name: 'Cara' });
  assert.equal(j2.ok, true);
  assert.equal(j3.ok, true);

  // Mode rules arrive from the server, so the UI never hardcodes them.
  // NOTE: the lobby view exposes `members` as an ARRAY; the match view uses a
  // `players` map. Different phases, different shapes on purpose.
  const teamOf = (view, id) => view.members.find((m) => m.id === id)?.team;
  await waitFor(() => host.state.view?.members?.length === 3);
  assert.equal(host.state.view.teamSize, 2);
  assert.equal(host.state.view.capacity, 4);
  assert.deepEqual(host.state.view.teams, ['A', 'B']);

  // Teams fill themselves: host on A, Bob on B, Cara back onto A.
  assert.equal(teamOf(host.state.view, created.playerId), 'A');
  assert.equal(teamOf(host.state.view, j2.playerId), 'B');
  assert.equal(teamOf(host.state.view, j3.playerId), 'A');

  // Cara moves to B: B had one seat open, so this is allowed.
  const moved = await p3.ack('chooseTeam', { team: 'B' });
  assert.equal(moved.ok, true, 'switching to a team with room is allowed');
  await waitFor(() => teamOf(host.state.view, j3.playerId) === 'B');

  // Fourth player fills the gap on A, making it 2 and 2.
  const j4 = await p4.ack('joinRoom', { roomCode: code, name: 'Dan' });
  assert.equal(j4.ok, true);
  await waitFor(() => host.state.view?.phase === 'building');
  assert.equal(teamOf(host.state.view, j4.playerId), 'A', 'the open seat was the one on team A');

  const members = host.state.view.members;
  const teamA = members.filter((m) => m.team === 'A').map((m) => m.id);
  const teamB = members.filter((m) => m.team === 'B').map((m) => m.id);
  assert.equal(teamA.length, 2, 'team A holds two players');
  assert.equal(teamB.length, 2, 'team B holds two players');

  // Both teams are full now: a switch must be refused, not silently overfill.
  const blocked = await host.ack('chooseTeam', { team: 'B' });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.code, 'TEAM_FULL');

  // And an invented team is not a team.
  const bogus = await host.ack('chooseTeam', { team: 'Z' });
  assert.equal(bogus.ok, false);
  assert.equal(bogus.code, 'BAD_TEAM');

  // A fifth player is refused: the room is full at four.
  const extra = player(server.url);
  t.after(() => extra.socket.disconnect());
  await extra.ready;
  const fifth = await extra.ack('joinRoom', { roomCode: code, name: 'Eve' });
  assert.equal(fifth.ok, false);
  assert.equal(fifth.code, 'ROOM_FULL');

  // --- play it out ---
  tabs.forEach(autoPlay);
  await waitFor(() => host.state.view.you.picks.every((p) => p.status === 'ready'));

  // A non-host cannot start.
  const notHost = await p2.ack('startMatch', {});
  assert.equal(notHost.ok, false);
  assert.equal(notHost.code, 'NOT_HOST');

  const started = await host.ack('startMatch', {});
  assert.equal(started.ok, true, 'host started the 2v2');
  await waitFor(() => tabs.every((tab) => tab.state.view?.kind === 'match'));

  const ended = await waitFor(() => tabs.every((tab) => tab.state.ended), { timeoutMs: 20000 });
  const result = host.state.ended;
  assert.equal(result.view.phase, 'finished');
  assert.ok(['A', 'B', 'draw'].includes(result.winner));

  // Collect the reveals once per round (the last one rides on matchEnded).
  const reveals = new Map();
  for (const ev of host.state.events) {
    if ((ev.event === 'roundRevealed' || ev.event === 'matchEnded') && ev.payload.reveal) {
      reveals.set(ev.payload.reveal.round, ev.payload.reveal);
    }
  }
  const all = [...reveals.values()];
  assert.ok(all.length >= 6, `regulation is six rounds, saw ${all.length}`);

  for (const reveal of all) {
    // ALL FOUR seats reveal together: a 2v2 round waits for every seat.
    assert.equal(reveal.plays.length, 4, `round ${reveal.round}: four seats must reveal`);

    // Teammate values are ADDED, and that sum is what scores.
    for (const team of ['A', 'B']) {
      const sum = reveal.plays
        .filter((play) => play.team === team)
        .reduce((total, play) => total + play.card[reveal.arenaStat], 0);
      assert.equal(reveal.totals[team], sum, `round ${reveal.round}: ${team} total is the sum of its two cards`);
    }

    // The point goes to the higher total, or to nobody on a tie.
    const { A, B } = reveal.totals;
    if (A === B) assert.equal(reveal.winnerTeam, null, `round ${reveal.round}: a tie awards nothing`);
    else assert.equal(reveal.winnerTeam, A > B ? 'A' : 'B', `round ${reveal.round}: higher total wins`);
  }

  // Final scores must equal the points actually handed out.
  const scoredA = all.filter((r) => r.winnerTeam === 'A').length;
  const scoredB = all.filter((r) => r.winnerTeam === 'B').length;
  assert.equal(result.scores.A, scoredA, 'team A score matches its reveals');
  assert.equal(result.scores.B, scoredB, 'team B score matches its reveals');

  // Every player saw the same reveals: scoring is broadcast, not per-socket.
  for (const tab of tabs.slice(1)) {
    const theirRounds = new Set(
      tab.state.events
        .filter((ev) => ev.payload?.reveal) // any event carrying a reveal
        .map((ev) => ev.payload.reveal.round),
    );
    for (const reveal of all) {
      assert.ok(theirRounds.has(reveal.round), `a teammate missed round ${reveal.round}`);
    }
  }
});

test('2v2: a seat that leaves mid-match forfeits the whole team', async (t) => {
  resetAll();
  const server = await startServer();
  t.after(async () => {
    await server.close();
    resetAll();
  });

  const tabs = [player(server.url), player(server.url), player(server.url), player(server.url)];
  t.after(() => tabs.forEach((tab) => tab.socket.disconnect()));
  await Promise.all(tabs.map((tab) => tab.ready));
  const [host, p2, p3, p4] = tabs;

  const created = await host.ack('createRoom', { name: 'Alice', mode: '2v2', theme: 'marvel' });
  const code = created.roomCode;
  await p2.ack('joinRoom', { roomCode: code, name: 'Bob' });
  await p3.ack('joinRoom', { roomCode: code, name: 'Cara' });
  await p4.ack('joinRoom', { roomCode: code, name: 'Dan' });
  await waitFor(() => host.state.view?.phase === 'building');

  await host.ack('startMatch', {});
  await waitFor(() => tabs.every((tab) => tab.state.view?.kind === 'match'));

  // Bob walks out mid-match. His whole team (B) loses, not just his seat.
  const leaving = await p2.ack('leaveRoom', {});
  assert.equal(leaving.ok, true);

  const ended = await waitFor(() => host.state.ended, { timeoutMs: 8000 });
  assert.equal(ended.view.phase, 'finished');
  assert.equal(ended.winner, 'A', 'the other team wins when a player abandons the match');
  assert.equal(ended.reason, 'left');
});
