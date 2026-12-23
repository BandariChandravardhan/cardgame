// Deterministic card stats.
//
// WHY NOT AI: if the model decided the numbers, someone typing "Superman"
// would out-rank someone typing "My Cousin Raj", and players could re-add
// near-duplicate names until they got a good roll. Instead the stats are a
// pure function of (theme, name) - same card for everyone, every time - and
// the LLM only writes flavour text. The luck stays in the arena stat roll.

import { CONFIG } from '../config.js';
import { hashString, mulberry32, shuffle } from '../utils/prng.js';
import { getTheme } from './themes.js';

function statSeed(theme, key) {
  // XOR with a constant so "theme:name" hashes spread across the whole space.
  return hashString(`${theme}:${key}`) ^ 0x9e3779b9;
}

export function deterministicStats(theme, key) {
  const rng = mulberry32(statSeed(theme, key));
  // Rejection sampling: draw two values, derive the third, keep the draw only
  // when all three land inside 1..9. Valid pairs are ~75% of draws, so the
  // loop normally ends on the first or second attempt.
  for (let attempt = 0; attempt < 64; attempt++) {
    const a = 1 + Math.floor(rng() * CONFIG.statMax);
    const b = 1 + Math.floor(rng() * CONFIG.statMax);
    const c = CONFIG.statTotal - a - b;
    if (c >= CONFIG.statMin && c <= CONFIG.statMax) {
      const order = shuffle(CONFIG.stats, rng); // which stat gets which value
      const values = [a, b, c];
      const out = {};
      order.forEach((stat, i) => {
        out[stat] = values[i];
      });
      return out;
    }
  }
  // Unreachable in practice; 5/5/5 is a valid total of 15.
  return { power: 5, speed: 5, brain: 5 };
}

export function fallbackDescription(theme, name) {
  return `${name} steps into the arena, carrying the colours of ${getTheme(theme).label}.`;
}
