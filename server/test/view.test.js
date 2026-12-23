// Hidden information must never leave the server. This file checks the one
// rule that matters: buildMatchView() is the only egress, and it never leaks
// another player's hand or their current (unrevealed) pick.

import test from 'node:test';
import assert from 'node:assert/strict';
import { createMatchState, lockIn, resolveRound } from '../src/game/engine.js';
import { buildMatchView } from '../src/game/view.js';
import { flatDeck, seats1v1, seededRng } from './helpers.js';

const NOW = 1_700_000_000_000;

function freshMatch() {
  const rng = seededRng(31);
  const state = createMatchState({
    roomCode: 'VIEW01',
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

test('a player sees their own hand in full and only counts for the opponent', () => {
  const { state } = freshMatch();
  const view = buildMatchView({ state, forPlayerId: 'p1', serverNow: NOW });

  assert.equal(view.you.hand.length, 5);
  assert.ok(view.you.hand.every((c) => typeof c.power === 'number'));

  const opponent = view.players.p2;
  assert.equal(opponent.handCount, 5);
  assert.equal(opponent.hand, undefined, 'opponent hand must not be present');
  assert.equal(opponent.picks, undefined);

  // Belt and braces: no opponent card id or name anywhere in the payload.
  const serialised = JSON.stringify(view);
  for (const card of state.players.p2.hand) {
    assert.ok(!serialised.includes(card.id), `leaked opponent card id ${card.id}`);
    assert.ok(!serialised.includes(card.name), `leaked opponent card name ${card.name}`);
  }
  for (const card of state.players.p2.deck) {
    assert.ok(!serialised.includes(card.id), 'leaked an undealt opponent card');
  }
});

test('the raw state shape (choices, decks, tokens) never appears in the view', () => {
  const { state } = freshMatch();
  lockIn(state, 'p1', state.players.p1.hand[0].id, 1);
  const view = buildMatchView({ state, forPlayerId: 'p2', serverNow: NOW });

  assert.equal(view.choices, undefined);
  assert.equal(view.statSequence, undefined, 'the stat schedule is server-only');
  assert.equal(view.players.p1.deck, undefined);
  assert.equal(view.players.p1.deckCount, 5);

  // p1 locked in, but p2 must not learn which card it was.
  assert.equal(view.players.p1.lockedIn, true);
  assert.equal(view.players.p1.revealedCard, null);
  const serialised = JSON.stringify(view);
  assert.ok(!serialised.includes(state.players.p1.hand[0].id));
  assert.ok(!serialised.includes(state.choices.p1));
});

test('both players lock in: choices stay secret until the reveal resolves', () => {
  const { state, rng } = freshMatch();
  lockIn(state, 'p1', state.players.p1.hand[0].id, 1);
  lockIn(state, 'p2', state.players.p2.hand[0].id, 1);

  const beforeReveal = buildMatchView({ state, forPlayerId: 'p1', serverNow: NOW });
  assert.ok(!JSON.stringify(beforeReveal).includes(state.players.p2.hand[0].id));

  const result = resolveRound(state, { now: NOW, rng });
  assert.equal(result.resolved, true);

  const afterReveal = buildMatchView({ state, forPlayerId: 'p1', serverNow: NOW });
  const p2Play = afterReveal.reveal.plays.find((p) => p.playerId === 'p2');
  assert.equal(p2Play.card.id, state.players.p2.picks[0].id, 'the played card is public after reveal');
  assert.equal(afterReveal.reveal.round, 1);
  assert.equal(afterReveal.reveal.arenaStat, result.reveal.arenaStat);
});

test('an unknown player id gets no hand at all', () => {
  const { state } = freshMatch();
  const view = buildMatchView({ state, forPlayerId: 'intruder', serverNow: NOW });
  assert.equal(view.you, null);
  // The player list is public metadata, but no hand is attached to anyone.
  assert.equal(view.players.p1.hand, undefined);
  assert.equal(view.players.p1.handCount, 5);
  const serialised = JSON.stringify(view);
  for (const card of [...state.players.p1.hand, ...state.players.p2.hand]) {
    assert.ok(!serialised.includes(card.id), 'no hand cards for a non-seated caller');
  }
});

test('the view carries the deadline and server time so the client can count down', () => {
  const { state } = freshMatch();
  const view = buildMatchView({ state, forPlayerId: 'p1', serverNow: NOW + 1234 });
  assert.equal(view.deadline, NOW + 30_000);
  assert.equal(view.serverNow, NOW + 1234);
  assert.equal(view.kind, 'match');
});
