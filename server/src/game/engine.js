// THE GAME ENGINE. Pure logic: no sockets, no timers, no I/O, no awaits.
//
// Everything that matters for correctness lives here. The single most
// important rule in this file:
//
//   **resolveRound() is fully synchronous, and it flips state.phase before it
//   mutates anything.**
//
// Why: the 30s timer and the last player's playCard can arrive in the same
// tick. Because there is no `await` between the guard and the mutation, Node's
// single thread cannot interleave a second caller in between. The second
// caller sees phase !== 'choosing' and returns { resolved: false }.
// Do not add an `await` inside resolveRound(). Ever.

import { CONFIG } from '../config.js';
import { deal, hasDuplicateIds, shuffle } from './deck.js';
import { arenaStatSequence, isTied, leadingTeam, roundWinner, teamTotals } from './rules.js';

const fail = (code) => ({ ok: false, code });

/**
 * Build the initial match state and open round 1.
 *
 * @param {object} args
 * @param {string} args.roomCode
 * @param {string} args.mode          key of CONFIG.modes
 * @param {string} args.theme
 * @param {string} args.hostId
 * @param {Array<{id:string,name:string,team:string}>} args.seats
 * @param {Record<string, Array<object>>} args.decks  10 cards per player id
 * @param {number} args.now          epoch ms
 * @param {Function} [args.rng]      injectable for deterministic tests
 */
export function createMatchState({ roomCode, mode, theme, hostId, seats, decks, now, rng = Math.random, turnMs = CONFIG.turnMs }) {
  const modeConfig = CONFIG.modes[mode];
  if (!modeConfig) throw new Error(`unknown mode: ${mode}`);
  if (!Array.isArray(seats) || seats.length === 0) throw new Error('no seats');

  const players = {};
  for (const seat of seats) {
    const deck = decks[seat.id];
    if (!Array.isArray(deck) || deck.length !== CONFIG.deckSize) {
      throw new Error(`deck for ${seat.id} must hold exactly ${CONFIG.deckSize} cards`);
    }
    if (hasDuplicateIds(deck)) throw new Error(`deck for ${seat.id} has duplicate card ids`);
    players[seat.id] = {
      id: seat.id,
      name: seat.name,
      team: seat.team,
      connected: true,
      hand: [],
      picks: [], // cards already played, in order - never returned to hand
      deck: shuffle(deck, rng), // server-side shuffle (Fisher-Yates)
    };
  }

  const state = {
    roomCode,
    mode,
    theme,
    hostId,
    phase: 'choosing',
    players,
    round: 0,
    regulationRounds: CONFIG.rounds,
    statSequence: arenaStatSequence(rng),
    arenaStat: null,
    choices: {}, // playerId -> cardId, cleared at the start of each round
    autoPicks: {}, // playerId -> true when the timer played for them
    scores: Object.fromEntries(modeConfig.teams.map((t) => [t, 0])),
    deadline: 0,
    roundToken: 0, // bumped every round; timers carry it so a stale timer is inert
    lastReveal: null,
    winner: null,
  };

  // Deal 5 cards to everybody.
  for (const player of Object.values(players)) {
    const { hand, rest } = deal(player.deck, CONFIG.handSize);
    player.hand = hand;
    player.deck = rest;
  }

  beginRound(state, { now, turnMs, rng });
  return state;
}

// Open the next round. Mutates in place; called only from createMatchState and
// resolveRound, both of which are synchronous.
export function beginRound(state, { now, turnMs = CONFIG.turnMs, rng = Math.random }) {
  state.round += 1;
  state.phase = 'choosing';
  state.choices = {};
  state.autoPicks = {};
  state.roundToken += 1;
  state.arenaStat = state.statSequence[state.round - 1]
    ?? CONFIG.stats[Math.floor(rng() * CONFIG.stats.length)];
  state.deadline = now + turnMs;
  return state;
}

// A player locks in a card. Validates: phase, seat, round, duplicate
// submission and card ownership. Synchronous, so two rapid clicks cannot both
// succeed. `expectedRound` is the client's view of the round: if a click was
// in flight while the round advanced, it is rejected instead of silently
// becoming a pick for the next round.
export function lockIn(state, playerId, cardId, expectedRound) {
  if (state.phase !== 'choosing') return fail('WRONG_PHASE');
  const player = state.players[playerId];
  if (!player) return fail('NOT_SEATED');
  if (Number.isInteger(expectedRound) && expectedRound !== state.round) return fail('STALE_ROUND');
  if (state.choices[playerId]) return fail('ALREADY_LOCKED');
  if (typeof cardId !== 'string') return fail('INVALID_CARD');
  const owns = player.hand.some((card) => card.id === cardId);
  if (!owns) return fail('CARD_NOT_IN_HAND');
  state.choices[playerId] = cardId;
  return { ok: true };
}

// The timer expired: play a random card from that player's hand for them.
// Same code path as lockIn, so the round still resolves exactly once.
export function autoPlayCard(state, playerId, rng = Math.random) {
  if (state.phase !== 'choosing') return fail('WRONG_PHASE');
  if (state.choices[playerId]) return { ok: true, auto: false, cardId: state.choices[playerId] };
  const player = state.players[playerId];
  if (!player) return fail('NOT_SEATED');
  if (player.hand.length === 0) return fail('NO_CARDS');
  const card = player.hand[Math.floor(rng() * player.hand.length)];
  const result = lockIn(state, playerId, card.id);
  if (result.ok) {
    state.autoPicks[playerId] = true;
    return { ok: true, auto: true, cardId: card.id };
  }
  return result;
}

export function allLocked(state) {
  return Object.keys(state.players).every((id) => Boolean(state.choices[id]));
}

export function setConnected(state, playerId, connected) {
  const player = state.players[playerId];
  if (!player) return false;
  player.connected = Boolean(connected);
  return true;
}

/**
 * Resolve the current round: reveal, score, advance.
 * Returns { resolved: false, reason } if the round is not ready or a previous
 * caller already resolved it. Safe to call from several places at once.
 */
export function resolveRound(state, { now, turnMs = CONFIG.turnMs, rng = Math.random } = {}) {
  // ---- START OF SYNCHRONOUS CRITICAL SECTION (no awaits below this line) ----
  if (state.phase !== 'choosing') return { resolved: false, reason: 'NOT_CHOOSING' };

  const ids = Object.keys(state.players);
  if (!ids.every((id) => Boolean(state.choices[id]))) {
    return { resolved: false, reason: 'WAITING_FOR_PICKS' };
  }

  // Validate everything BEFORE changing anything, so a bad state can never
  // leave the round half-resolved.
  const chosen = {};
  for (const id of ids) {
    const player = state.players[id];
    const card = player.hand.find((c) => c.id === state.choices[id]);
    if (!card) return { resolved: false, reason: 'INCONSISTENT_STATE' };
    chosen[id] = card;
  }

  // THE MUTEX: phase flips here, synchronously. Any second caller now hits the
  // guard above and returns { resolved: false }.
  state.phase = 'reveal';

  // Move cards out of hands into `picks` (used pile). Cards are never recycled,
  // which is what makes sudden death finite.
  for (const id of ids) {
    const player = state.players[id];
    const card = chosen[id];
    const index = player.hand.findIndex((c) => c.id === card.id);
    player.hand.splice(index, 1);
    player.picks.push(card);
  }

  // ---- score ----
  const totals = teamTotals(state, chosen);
  const winnerTeam = roundWinner(totals); // null on a tie -> nobody scores
  if (winnerTeam) state.scores[winnerTeam] += 1;

  const reveal = {
    round: state.round,
    arenaStat: state.arenaStat,
    totals,
    winnerTeam,
    scores: { ...state.scores },
    plays: ids.map((id) => ({
      playerId: id,
      team: state.players[id].team,
      name: state.players[id].name,
      card: chosen[id],
      auto: Boolean(state.autoPicks[id]),
    })),
  };

  // ---- decide whether the match is over ----
  let finished = false;
  let winner = null;
  const regulationDone = state.round >= state.regulationRounds;
  const tied = isTied(state.scores);

  // Someone leads at/after the end of regulation -> match over.
  if (regulationDone && !tied) {
    finished = true;
    winner = leadingTeam(state.scores);
  }

  if (!finished) {
    if (state.round < state.regulationRounds) {
      // Refill 1 card per player after rounds 1..(rounds-1). Done here, inside
      // the same resolution, so a hand can never change while it is choosing.
      for (const id of ids) {
        const player = state.players[id];
        if (player.deck.length > 0) player.hand.push(player.deck.shift());
      }
    } else {
      // Sudden death: no refills. If nobody can play, the match is a draw.
      if (ids.some((id) => state.players[id].hand.length === 0)) {
        finished = true;
        winner = 'draw';
      }
    }
  }

  state.lastReveal = { ...reveal, finished, winner };

  if (finished) {
    state.phase = 'finished';
    state.winner = winner;
    state.deadline = 0;
    state.choices = {};
    return { resolved: true, reveal: state.lastReveal, finished: true, winner };
  }

  beginRound(state, { now, turnMs, rng });
  return {
    resolved: true,
    reveal: state.lastReveal,
    finished: false,
    winner: null,
    nextRound: {
      round: state.round,
      arenaStat: state.arenaStat,
      deadline: state.deadline,
      roundToken: state.roundToken,
    },
  };
  // ---- END OF SYNCHRONOUS CRITICAL SECTION ----
}
