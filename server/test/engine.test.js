import test from 'node:test';
import assert from 'node:assert/strict';
import {
  allLocked,
  autoPlayCard,
  createMatchState,
  lockIn,
  resolveRound,
} from '../src/game/engine.js';
import { CONFIG } from '../src/config.js';
import { flatDeck, lockAllFirstCard, seats1v1, seats2v2, seededRng } from './helpers.js';

const NOW = 1_700_000_000_000;

function oneVsOne({ p1 = [9, 5, 1], p2 = [4, 6, 5], seed = 99 } = {}) {
  const rng = seededRng(seed);
  const state = createMatchState({
    roomCode: 'TEST01',
    mode: '1v1',
    theme: 'generic',
    hostId: 'p1',
    seats: seats1v1(),
    decks: { p1: flatDeck('p1', ...p1), p2: flatDeck('p2', ...p2) },
    now: NOW,
    rng,
  });
  return { state, rng };
}

test('match setup: 10-card decks, 5 dealt, 5 left, round 1 open', () => {
  const { state } = oneVsOne();
  for (const player of Object.values(state.players)) {
    assert.equal(player.hand.length, CONFIG.handSize);
    assert.equal(player.deck.length, CONFIG.deckSize - CONFIG.handSize);
    assert.equal(player.picks.length, 0);
  }
  assert.equal(state.phase, 'choosing');
  assert.equal(state.round, 1);
  assert.equal(state.deadline, NOW + CONFIG.turnMs);
  assert.ok(CONFIG.stats.includes(state.arenaStat));
  assert.deepEqual(state.scores, { A: 0, B: 0 });
});

test('stat schedule tests every stat exactly twice in regulation', () => {
  const { state } = oneVsOne();
  const regulation = state.statSequence.slice(0, CONFIG.rounds);
  for (const stat of CONFIG.stats) {
    assert.equal(regulation.filter((s) => s === stat).length, 2, `${stat} should appear twice`);
  }
});

test('rejects a deck that is the wrong size or has duplicate cards', () => {
  assert.throws(() => createMatchState({
    roomCode: 'X',
    mode: '1v1',
    theme: 'generic',
    hostId: 'p1',
    seats: seats1v1(),
    decks: { p1: flatDeck('p1', 5, 5, 5).slice(0, 9), p2: flatDeck('p2', 5, 5, 5) },
    now: NOW,
    rng: seededRng(1),
  }), /exactly 10 cards/);

  const dupes = flatDeck('p1', 5, 5, 5);
  dupes[1] = dupes[0];
  assert.throws(() => createMatchState({
    roomCode: 'X',
    mode: '1v1',
    theme: 'generic',
    hostId: 'p1',
    seats: seats1v1(),
    decks: { p1: dupes, p2: flatDeck('p2', 5, 5, 5) },
    now: NOW,
    rng: seededRng(1),
  }), /duplicate card ids/);
});

test('lockIn validates phase, seat, ownership and duplicate submissions', () => {
  const { state } = oneVsOne();
  const ownCard = state.players.p1.hand[0].id;
  const enemyCard = state.players.p2.hand[0].id;

  assert.deepEqual(lockIn(state, 'ghost', ownCard), { ok: false, code: 'NOT_SEATED' });
  assert.deepEqual(lockIn(state, 'p1', enemyCard), { ok: false, code: 'CARD_NOT_IN_HAND' });
  assert.deepEqual(lockIn(state, 'p1', 'nope'), { ok: false, code: 'CARD_NOT_IN_HAND' });
  assert.deepEqual(lockIn(state, 'p1', ownCard), { ok: true });
  assert.deepEqual(lockIn(state, 'p1', state.players.p1.hand[1].id), { ok: false, code: 'ALREADY_LOCKED' });

  state.phase = 'reveal';
  assert.deepEqual(lockIn(state, 'p2', state.players.p2.hand[0].id), { ok: false, code: 'WRONG_PHASE' });
});

test('resolveRound waits until every seat has locked in', () => {
  const { state } = oneVsOne();
  lockIn(state, 'p1', state.players.p1.hand[0].id);
  const early = resolveRound(state, { now: NOW, rng: seededRng(5) });
  assert.equal(early.resolved, false);
  assert.equal(early.reason, 'WAITING_FOR_PICKS');
  assert.equal(state.phase, 'choosing', 'a refused resolve must not change the phase');
});

test('scoring: higher total wins the point, tie awards nothing', () => {
  // p1 = 9/5/1, p2 = 4/6/5 -> power A, speed B, brain B
  const { state, rng } = oneVsOne();
  const expected = { power: 'A', speed: 'B', brain: 'B' };
  let checked = 0;

  while (state.phase === 'choosing' && state.round <= CONFIG.rounds) {
    const stat = state.arenaStat;
    const before = { ...state.scores };
    lockAllFirstCard(state);
    const result = resolveRound(state, { now: NOW, rng });
    assert.equal(result.resolved, true);
    assert.equal(result.reveal.winnerTeam, expected[stat]);
    const winner = expected[stat];
    assert.equal(state.scores[winner], before[winner] + 1);
    const loser = winner === 'A' ? 'B' : 'A';
    assert.equal(state.scores[loser], before[loser]);
    checked += 1;
  }
  assert.equal(checked, CONFIG.rounds, 'regulation should last exactly 6 rounds');
  assert.equal(state.phase, 'finished');
  assert.equal(state.winner, 'B');
  assert.deepEqual(state.scores, { A: 2, B: 4 });
});

test('a tie round gives no point to anyone', () => {
  const rng = seededRng(3);
  const state = createMatchState({
    roomCode: 'TIE',
    mode: '1v1',
    theme: 'generic',
    hostId: 'p1',
    seats: seats1v1(),
    decks: { p1: flatDeck('p1', 7, 4, 4), p2: flatDeck('p2', 7, 4, 4) },
    now: NOW,
    rng,
  });
  lockAllFirstCard(state);
  const result = resolveRound(state, { now: NOW, rng });
  assert.equal(result.reveal.winnerTeam, null);
  assert.deepEqual(state.scores, { A: 0, B: 0 });
});

test('a card leaves the hand forever and the draw refills it after rounds 1..5', () => {
  const { state, rng } = oneVsOne();
  for (let round = 1; round <= 5; round++) {
    const beforeHand = state.players.p1.hand.length;
    lockAllFirstCard(state);
    resolveRound(state, { now: NOW, rng });
    assert.equal(state.players.p1.picks.length, round);
    if (state.phase === 'choosing') {
      assert.equal(state.players.p1.hand.length, beforeHand, 'draw 1, play 1 -> hand size is stable');
      assert.equal(state.players.p1.deck.length, CONFIG.deckSize - CONFIG.handSize - round);
    }
  }
  // Before round 6 the draw window is closed: no refill after the last round.
  assert.equal(state.players.p1.deck.length, 0);
});

test('sudden death: tied after 6 rounds, decided by a later round', () => {
  // p1 = 9/5/1, p2 = 1/5/9 -> power A, speed tie, brain B -> 2-2 after regulation.
  const { state, rng } = oneVsOne({ p1: [9, 5, 1], p2: [1, 5, 9], seed: 2024 });
  while (state.phase === 'choosing' && state.round <= CONFIG.rounds) {
    lockAllFirstCard(state);
    resolveRound(state, { now: NOW, rng });
  }
  assert.deepEqual(state.scores, { A: 2, B: 2 });
  assert.equal(state.phase, 'choosing', 'a tie keeps the match alive');
  assert.equal(state.round, 7);

  let guard = 0;
  while (state.phase === 'choosing' && guard++ < 10) {
    lockAllFirstCard(state);
    resolveRound(state, { now: NOW, rng });
  }
  assert.equal(state.phase, 'finished');
  assert.ok(['A', 'B', 'draw'].includes(state.winner));
  assert.ok(state.round <= 10);
});

test('sudden death with no cards left is a draw', () => {
  const { state, rng } = oneVsOne({ p1: [9, 5, 1], p2: [1, 5, 9], seed: 2024 });
  // Force every sudden-death round to be a tie (speed 5 vs 5).
  for (let i = CONFIG.rounds; i < state.statSequence.length; i++) state.statSequence[i] = 'speed';

  while (state.phase === 'choosing') {
    lockAllFirstCard(state);
    resolveRound(state, { now: NOW, rng });
  }
  assert.equal(state.phase, 'finished');
  assert.equal(state.winner, 'draw');
  assert.deepEqual(state.scores, { A: 2, B: 2 });
  assert.equal(state.round, CONFIG.deckSize, 'all 10 cards were used');
  for (const player of Object.values(state.players)) {
    assert.equal(player.hand.length, 0);
    assert.equal(player.picks.length, CONFIG.deckSize);
  }
});

test('2v2: teammates add up, and the better team takes the point', () => {
  const rng = seededRng(11);
  const state = createMatchState({
    roomCode: 'T2V2',
    mode: '2v2',
    theme: 'generic',
    hostId: 'p1',
    seats: seats2v2(),
    decks: {
      p1: flatDeck('p1', 9, 5, 1), // team A
      p3: flatDeck('p3', 6, 5, 4), // team A
      p2: flatDeck('p2', 4, 6, 5), // team B
      p4: flatDeck('p4', 4, 6, 5), // team B
    },
    now: NOW,
    rng,
  });

  // team A = p1 (9/5/1) + p3 (6/5/4) -> 15/10/5
  // team B = p2 (4/6/5) + p4 (4/6/5) ->  8/12/10
  // [winningTeam, its total, the other team's total]
  const expected = { power: ['A', 15, 8], speed: ['B', 12, 10], brain: ['B', 10, 5] };
  while (state.phase === 'choosing' && state.round <= CONFIG.rounds) {
    const stat = state.arenaStat;
    const [team, teamTotal, otherTotal] = expected[stat];
    lockAllFirstCard(state);
    const result = resolveRound(state, { now: NOW, rng });
    assert.equal(result.reveal.winnerTeam, team);
    assert.equal(result.reveal.totals[team], teamTotal);
    assert.equal(result.reveal.totals[team === 'A' ? 'B' : 'A'], otherTotal);
  }
  assert.equal(state.phase, 'finished');
  assert.equal(state.winner, 'B');
  assert.equal(state.scores.B, 4);
  assert.equal(state.scores.A, 2);
});

test('2v2 needs all four seats locked before resolving', () => {
  const rng = seededRng(11);
  const state = createMatchState({
    roomCode: 'T2V2B',
    mode: '2v2',
    theme: 'generic',
    hostId: 'p1',
    seats: seats2v2(),
    decks: {
      p1: flatDeck('p1', 5, 5, 5),
      p3: flatDeck('p3', 5, 5, 5),
      p2: flatDeck('p2', 5, 5, 5),
      p4: flatDeck('p4', 5, 5, 5),
    },
    now: NOW,
    rng,
  });
  for (const id of ['p1', 'p2', 'p3']) lockIn(state, id, state.players[id].hand[0].id);
  assert.equal(allLocked(state), false);
  assert.equal(resolveRound(state, { now: NOW, rng }).resolved, false);
  lockIn(state, 'p4', state.players.p4.hand[0].id);
  assert.equal(allLocked(state), true);
  assert.equal(resolveRound(state, { now: NOW, rng }).resolved, true);
});

test('autoPlayCard picks a random hand card and never overwrites a real pick', () => {
  const { state } = oneVsOne();
  const mine = state.players.p1.hand[0].id;
  lockIn(state, 'p1', mine);
  const already = autoPlayCard(state, 'p1');
  assert.deepEqual(already, { ok: true, auto: false, cardId: mine });

  const auto = autoPlayCard(state, 'p2', seededRng(4));
  assert.equal(auto.ok, true);
  assert.equal(auto.auto, true);
  assert.ok(state.players.p2.hand.some((c) => c.id === auto.cardId));
  assert.equal(state.autoPicks.p2, true);
});

test('the round deadline moves forward and the round token changes each round', () => {
  const { state, rng } = oneVsOne();
  const token1 = state.roundToken;
  lockAllFirstCard(state);
  const result = resolveRound(state, { now: NOW + 30_000, rng });
  assert.equal(state.round, 2);
  assert.ok(state.roundToken > token1, 'round token must change so stale timers are inert');
  assert.equal(result.nextRound.deadline, NOW + 30_000 + CONFIG.turnMs);
  assert.equal(state.deadline, NOW + 30_000 + CONFIG.turnMs);
});
