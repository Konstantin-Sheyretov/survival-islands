import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame, applyAction, viewFor, RuleError } from '../src/game.js';

const players = [{ id: 'a', name: 'Ann' }, { id: 'b', name: 'Bo' }, { id: 'c', name: 'Cy' }];

test('rejects wrong player counts', () => {
  assert.throws(() => createGame(players.slice(0, 1)), RuleError);
  assert.throws(() => createGame([...players, { id: 'd' }, { id: 'e' }]), RuleError);
});

test('deals hands and is deterministic from seed', () => {
  const g1 = createGame(players, 42), g2 = createGame(players, 42);
  assert.deepEqual(g1, g2);
  assert.equal(g1.players[0].hand.length, 5);
  assert.equal(g1.deck.length, 40 - 15);
});

test('enforces turn order and draw limit', () => {
  let g = createGame(players, 1);
  assert.throws(() => applyAction(g, 'b', { type: 'DRAW' }), /your turn/);
  g = applyAction(g, 'a', { type: 'DRAW' });
  assert.throws(() => applyAction(g, 'a', { type: 'DRAW' }), /already drew/);
  const card = g.players[0].hand[0];
  g = applyAction(g, 'a', { type: 'PLAY_CARD', cardId: card.id });
  assert.equal(g.players[0].score, card.value);
  assert.equal(g.turn, 1);
  assert.throws(() => applyAction(g, 'b', { type: 'PLAY_CARD', cardId: card.id }), /isn't in your hand/);
});

test('does not mutate previous state', () => {
  const g = createGame(players, 1);
  const before = JSON.stringify(g);
  applyAction(g, 'a', { type: 'DRAW' });
  assert.equal(JSON.stringify(g), before);
});

test('views hide other hands and the deck', () => {
  const g = createGame(players, 1);
  const v = viewFor(g, 'b');
  assert.equal(v.players[0].hand, undefined);
  assert.equal(v.players[1].hand.length, 5);
  assert.equal(v.deck, undefined);
  assert.equal(v.deckCount, 25);
  assert.deepEqual(v.legal, []);
});

test('game ends when all cards are played', () => {
  let g = createGame(players.slice(0, 2), 7);
  let guard = 0;
  while (g.phase === 'playing' && guard++ < 1000) {
    const p = g.players[g.turn];
    if (!g.hasDrawn && g.deck.length) g = applyAction(g, p.id, { type: 'DRAW' });
    else if (p.hand.length) g = applyAction(g, p.id, { type: 'PLAY_CARD', cardId: p.hand[0].id });
    else g = applyAction(g, p.id, { type: 'END_TURN' });
  }
  assert.equal(g.phase, 'ended');
  assert.equal(g.players.reduce((s, p) => s + p.score, 0), 4 * 2 * 15);
  assert.ok(g.winners.length >= 1);
});
