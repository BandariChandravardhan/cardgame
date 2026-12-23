// Card cache: key = "theme:nameKey".
//
// Two things matter here:
//  1. A name is generated once per process, not once per player or per room.
//  2. In-flight dedupe. If two players add "Naruto" at the same moment we
//     must not fire two LLM calls; both callers await the same promise.

import { generateDescription } from './ai.js';
import { buildCard, validateCard } from './buildCard.js';
import { fallbackDescription } from './fallback.js';
import { nameKey } from './sanitize.js';

export class CardCache {
  // `generate` is injectable so tests can count calls without a network.
  constructor({ generate = generateDescription } = {}) {
    this.generate = generate;
    this.cards = new Map(); // key -> card
    this.inflight = new Map(); // key -> Promise<card>
  }

  static key(theme, key) {
    return `${theme}:${key}`;
  }

  // Synchronous read, used for readiness checks and gap filling.
  peek(theme, name) {
    return this.cards.get(CardCache.key(theme, nameKey(name))) ?? null;
  }

  // Always resolves to a valid card. With the LLM disabled or failing this
  // returns a deterministic card immediately.
  async resolve(theme, name, { allowAi = true } = {}) {
    const key = nameKey(name);
    const cacheKey = CardCache.key(theme, key);
    const cached = this.cards.get(cacheKey);
    if (cached) return cached;

    // Another resolve for the same card is already running: share it.
    const running = this.inflight.get(cacheKey);
    if (running) return running;

    const promise = (async () => {
      // A provider that throws must never break a match. Catch here, not at the
      // caller: resolve() is documented to ALWAYS produce a valid card.
      let description = null;
      if (allowAi) {
        try {
          description = await this.generate({ themeId: theme, name });
        } catch {
          description = null; // buildCard() substitutes the deterministic text
        }
      }
      let card = buildCard({ theme, name, description });
      let check = validateCard(card);
      if (!check.ok) {
        // Defensive: a rejected card never reaches a deck.
        card = buildCard({ theme, name, description: fallbackDescription(theme, name) });
        check = validateCard(card);
      }
      this.cards.set(cacheKey, card);
      return card;
    })().finally(() => {
      this.inflight.delete(cacheKey);
    });

    this.inflight.set(cacheKey, promise);
    return promise;
  }

  // Deterministic, no network. Used to fill deck gaps at startMatch.
  resolveSync(theme, name) {
    const key = nameKey(name);
    const cacheKey = CardCache.key(theme, key);
    const cached = this.cards.get(cacheKey);
    if (cached) return cached;
    const card = buildCard({ theme, name, description: '' });
    this.cards.set(cacheKey, card);
    return card;
  }
}

export const cardCache = new CardCache();
