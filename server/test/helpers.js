// Shared test helpers. No dependencies - plain node:test + node:assert.
import { mulberry32 } from '../src/utils/prng.js';

// A card with exactly the stats we want, still a legal card (sum 15).
export function fixedCard(id, power, speed, brain) {
  return { id, name: id, theme: 'generic', power, speed, brain, description: 'test card' };
}

// 10 cards, all with the same stat line, so scoring is predictable no matter
// how the server shuffles or which arena stat it rolls.
export function flatDeck(prefix, power, speed, brain) {
  return Array.from({ length: 10 }, (_, i) => fixedCard(`${prefix}_${i + 1}`, power, speed, brain));
}

export function seats1v1() {
  return [
    { id: 'p1', name: 'Alice', team: 'A' },
    { id: 'p2', name: 'Bob', team: 'B' },
  ];
}

export function seats2v2() {
  return [
    { id: 'p1', name: 'Alice', team: 'A' },
    { id: 'p2', name: 'Bob', team: 'B' },
    { id: 'p3', name: 'Cara', team: 'A' },
    { id: 'p4', name: 'Dan', team: 'B' },
  ];
}

// Seeded rng so shuffles and stat rolls repeat exactly.
export function seededRng(seed = 12345) {
  return mulberry32(seed);
}

// Lock in the first card of every hand (used when the test does not care which).
export function lockAllFirstCard(state) {
  for (const player of Object.values(state.players)) {
    state.choices[player.id] = player.hand[0].id;
  }
}
