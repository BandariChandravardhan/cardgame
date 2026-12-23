// Card assembly + validation. Every card that enters a deck passes through
// validateCard(), no matter where it came from.

import { CONFIG } from '../config.js';
import { hashString } from '../utils/prng.js';
import { deterministicStats, fallbackDescription } from './fallback.js';
import { nameKey, sanitizeDescription } from './sanitize.js';

export function buildCard({ theme, name, description }) {
  const key = nameKey(name);
  const stats = deterministicStats(theme, key);
  const cleanDescription = sanitizeDescription(description) || fallbackDescription(theme, name);
  return {
    // Deterministic id: the same name in the same theme is the same card,
    // which also makes the cache and client-side rendering stable.
    id: `c_${hashString(`${theme}:${key}`).toString(16).padStart(8, '0')}`,
    name,
    theme,
    power: stats.power,
    speed: stats.speed,
    brain: stats.brain,
    description: cleanDescription,
  };
}

export function validateCard(card) {
  const errors = [];
  if (!card || typeof card !== 'object') return { ok: false, errors: ['not-an-object'] };
  if (typeof card.id !== 'string' || card.id.length === 0) errors.push('bad-id');
  if (typeof card.name !== 'string' || card.name.length === 0) errors.push('bad-name');
  if (card.name && card.name.length > CONFIG.maxNameLength) errors.push('name-too-long');
  let total = 0;
  for (const stat of CONFIG.stats) {
    const value = card[stat];
    if (!Number.isInteger(value)) errors.push(`${stat}-not-integer`);
    else if (value < CONFIG.statMin || value > CONFIG.statMax) errors.push(`${stat}-out-of-range`);
    else total += value;
  }
  if (total !== CONFIG.statTotal) errors.push('total-not-15');
  if (typeof card.description !== 'string') errors.push('bad-description');
  return { ok: errors.length === 0, errors };
}
