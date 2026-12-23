import test from 'node:test';
import assert from 'node:assert/strict';
import { deal, hasDuplicateIds, shuffle } from '../src/game/deck.js';
import { mulberry32 } from '../src/utils/prng.js';
import { flatDeck, seededRng } from './helpers.js';

test('shuffle is a pure Fisher-Yates: same seed, same order, no mutation', () => {
  const input = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  const snapshot = [...input];
  const a = shuffle(input, seededRng(42));
  const b = shuffle(input, seededRng(42));
  assert.deepEqual(input, snapshot, 'input array must not be mutated');
  assert.deepEqual(a, b, 'same seed must produce the same order');
  assert.notDeepEqual(a, input, 'a shuffle of 10 items should actually move things');
});

test('shuffle keeps every card exactly once', () => {
  const deck = flatDeck('p1', 5, 5, 5);
  const shuffled = shuffle(deck, seededRng(7));
  assert.equal(shuffled.length, deck.length);
  assert.equal(new Set(shuffled.map((c) => c.id)).size, deck.length);
});

test('shuffle reaches many different orders across seeds', () => {
  const base = [1, 2, 3, 4, 5, 6, 7, 8];
  const orders = new Set();
  for (let seed = 0; seed < 50; seed++) {
    orders.add(shuffle(base, mulberry32(seed)).join(','));
  }
  assert.ok(orders.size > 40, `expected varied shuffles, got ${orders.size} distinct orders`);
});

test('deal splits a pile into hand + rest without losing cards', () => {
  const pile = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  const { hand, rest } = deal(pile, 5);
  assert.deepEqual(hand, [1, 2, 3, 4, 5]);
  assert.deepEqual(rest, [6, 7, 8, 9, 10]);
  assert.equal(hand.length + rest.length, pile.length);
});

test('hasDuplicateIds spots a reused card id', () => {
  const a = { id: 'c_1' };
  const b = { id: 'c_2' };
  assert.equal(hasDuplicateIds([a, b]), false);
  assert.equal(hasDuplicateIds([a, b, { id: 'c_1' }]), true);
});
