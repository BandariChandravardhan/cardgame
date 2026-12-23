// Scoring and round-shaping rules. Pure functions, no state mutation
// outside what is explicitly passed in.

import { CONFIG } from '../config.js';
import { shuffle } from '../utils/prng.js';

// Arena stat schedule for a whole match:
//   rounds 1-3 = a random permutation of the three stats
//   rounds 4-6 = another random permutation
//   later rounds (sudden death) = random picks
// Guarantee: every stat is tested exactly twice in regulation, and no stat
// can be starved. The schedule is fixed at match start, never re-rolled,
// so stalling can never fish for a better stat.
export function arenaStatSequence(rng = Math.random) {
  const [a, b, c] = CONFIG.stats;
  const first = shuffle([a, b, c], rng);
  const second = shuffle([a, b, c], rng);
  const suddenDeath = [];
  for (let i = 0; i < CONFIG.deckSize; i++) {
    suddenDeath.push(CONFIG.stats[Math.floor(rng() * CONFIG.stats.length)]);
  }
  return [...first, ...second, ...suddenDeath];
}

export function teamIds(state) {
  return Object.keys(state.scores);
}

// Sum of the chosen stat for every player on a team. This is where 2v2
// differs from 1v1 - nothing else in the engine cares about team size.
export function teamTotals(state, playedCards) {
  const totals = {};
  for (const team of teamIds(state)) {
    let sum = 0;
    for (const player of Object.values(state.players)) {
      if (player.team !== team) continue;
      const card = playedCards[player.id];
      if (card) sum += card[state.arenaStat];
    }
    totals[team] = sum;
  }
  return totals;
}

// Highest total wins 1 point; a tie awards nothing to anyone.
export function roundWinner(totals) {
  const teams = Object.keys(totals);
  const best = Math.max(...teams.map((t) => totals[t]));
  const leaders = teams.filter((t) => totals[t] === best);
  return leaders.length === 1 ? leaders[0] : null;
}

export function isTied(scores) {
  return new Set(Object.values(scores)).size === 1;
}

export function leadingTeam(scores) {
  const teams = Object.keys(scores);
  const best = Math.max(...teams.map((t) => scores[t]));
  const leaders = teams.filter((t) => scores[t] === best);
  return leaders.length === 1 ? leaders[0] : null;
}
