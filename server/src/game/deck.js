// Deck helpers. Pure: no clock, no I/O, no randomness unless injected.

import { shuffle } from '../utils/prng.js';

export { shuffle };

// Split an already-shuffled pile into a hand plus the rest.
export function deal(pile, count) {
  return { hand: pile.slice(0, count), rest: pile.slice(count) };
}

export function hasDuplicateIds(cards) {
  const seen = new Set();
  for (const card of cards) {
    if (seen.has(card.id)) return true;
    seen.add(card.id);
  }
  return false;
}
