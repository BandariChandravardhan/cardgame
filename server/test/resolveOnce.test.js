// The most important test file in the project: a round must resolve EXACTLY
// ONCE, even when the last card and the 30s timer arrive at the same moment.

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  autoPlayCard,
  createMatchState,
  lockIn,
  resolveRound,
} from '../src/game/engine.js';
import { flatDeck, seats1v1, seededRng } from './helpers.js';

const NOW = 1_700_000_000_000;

function freshMatch(seed = 77) {
  const rng = seededRng(seed);
  const state = createMatchState({
    roomCode: 'RACE01',
    mode: '1v1',
    theme: 'generic',
    hostId: 'p1',
    seats: seats1v1(),
    decks: { p1: flatDeck('p1', 9, 5, 1), p2: flatDeck('p2', 4, 6, 5) },
    now: NOW,
    rng,
  });
  return { state, rng };
}

test('calling resolveRound twice only scores once', () => {
  const { state, rng } = freshMatch();
  lockIn(state, 'p1', state.players.p1.hand[0].id, 1);
  lockIn(state, 'p2', state.players.p2.hand[0].id, 1);

  const first = resolveRound(state, { now: NOW, rng });
  const scoresAfterFirst = { ...state.scores };
  const roundAfterFirst = state.round;
  const picksAfterFirst = state.players.p1.picks.length;

  const second = resolveRound(state, { now: NOW, rng });

  assert.equal(first.resolved, true);
  assert.equal(second.resolved, false, 'the second caller must be refused');
  assert.deepEqual(state.scores, scoresAfterFirst, 'no double scoring');
  assert.equal(state.round, roundAfterFirst, 'the round must not advance twice');
  assert.equal(state.players.p1.picks.length, picksAfterFirst, 'no card may be consumed twice');
});

test('a late playCard after the round resolved is rejected, not applied to the next round', () => {
  const { state, rng } = freshMatch();
  lockIn(state, 'p1', state.players.p1.hand[0].id, 1);

  // The timer fires first: it auto-plays for p2 and resolves round 1.
  autoPlayCard(state, 'p2', rng);
  const resolved = resolveRound(state, { now: NOW, rng });
  assert.equal(resolved.resolved, true);
  assert.equal(state.round, 2);

  // p2's click was already in flight from round 1.
  const late = lockIn(state, 'p2', state.players.p2.hand[0].id, 1);
  assert.deepEqual(late, { ok: false, code: 'STALE_ROUND' });
  assert.equal(state.choices.p2, undefined, 'a stale click must not lock the new round');
});

test('the timer path and the last-card path converge on one resolution', () => {
  const { state, rng } = freshMatch();
  lockIn(state, 'p1', state.players.p1.hand[0].id, 1);

  // Interleaving: the timer callback runs completely, then the last player's
  // handler checks `allLocked` and calls finishRound again.
  autoPlayCard(state, 'p2', rng);
  const fromTimer = resolveRound(state, { now: NOW, rng });
  const fromLastCard = resolveRound(state, { now: NOW, rng });

  assert.equal(fromTimer.resolved, true);
  assert.equal(fromLastCard.resolved, false);
  assert.equal(state.lastReveal.round, 1);
  // p1 = 9/5/1, p2 = 4/6/5 - so p1 wins on power and p2 wins on speed or brain.
  // Derive the expectation from the stat the server actually rolled rather than
  // hardcoding it, and assert the real point of this test: ONE point, total.
  const stat = state.lastReveal.arenaStat;
  const expectedWinner = stat === 'power' ? 'A' : 'B';
  assert.deepEqual(state.scores, {
    A: expectedWinner === 'A' ? 1 : 0,
    B: expectedWinner === 'B' ? 1 : 0,
  });
  assert.equal(state.scores.A + state.scores.B, 1, 'exactly one point is awarded');
});

test('after a resolution, a new pick is rejected until the next round opens', () => {
  const { state, rng } = freshMatch();
  lockIn(state, 'p1', state.players.p1.hand[0].id, 1);
  autoPlayCard(state, 'p2', rng);

  // Simulate the tiny window where phase === 'reveal' (set synchronously
  // inside resolveRound, before scoring finishes).
  state.phase = 'reveal';
  assert.deepEqual(lockIn(state, 'p1', state.players.p1.hand[0].id, 1), { ok: false, code: 'WRONG_PHASE' });
  state.phase = 'choosing';
  assert.equal(resolveRound(state, { now: NOW, rng }).resolved, true);
});

test('a timer scheduled for an old round is inert after the round advances', () => {
  const { state, rng } = freshMatch();
  const tokenWhenScheduled = state.roundToken;

  lockIn(state, 'p1', state.players.p1.hand[0].id, 1);
  lockIn(state, 'p2', state.players.p2.hand[0].id, 1);
  resolveRound(state, { now: NOW, rng });

  // This is exactly the check the socket layer does before acting on a timer.
  const staleIsIgnored = state.roundToken !== tokenWhenScheduled;
  assert.equal(staleIsIgnored, true, 'roundToken must move so stale timers can be detected');
});

test('a disconnected seat cannot stall the round: the timer plays for them', () => {
  const { state, rng } = freshMatch();
  state.players.p2.connected = false; // p2 dropped, so no real click can arrive
  lockIn(state, 'p1', state.players.p1.hand[0].id, 1);

  // Nothing resolves while p2 has not picked...
  assert.equal(resolveRound(state, { now: NOW, rng }).resolved, false);

  // ...then the timeout auto-plays p2's random card and the round resolves.
  const auto = autoPlayCard(state, 'p2', rng);
  assert.equal(auto.ok, true);
  const resolved = resolveRound(state, { now: NOW, rng });
  assert.equal(resolved.resolved, true);
  assert.equal(resolved.reveal.plays.find((p) => p.playerId === 'p2').auto, true);
});

test('resolveRound refuses to run on an inconsistent state instead of corrupting it', () => {
  const { state, rng } = freshMatch();
  // Hand-edit a pick to a card that is not in the hand (simulating a bug).
  state.choices.p1 = 'c_does_not_exist';
  state.choices.p2 = state.players.p2.hand[0].id;

  const result = resolveRound(state, { now: NOW, rng });
  assert.equal(result.resolved, false);
  assert.equal(result.reason, 'INCONSISTENT_STATE');
  assert.equal(state.phase, 'choosing', 'phase must be untouched when validation fails');
  assert.deepEqual(state.scores, { A: 0, B: 0 });
  assert.equal(state.players.p1.hand.length, 5);
});
