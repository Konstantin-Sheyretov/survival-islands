// Game engine: pure functions, no networking, no DOM.
// The host is the only one that runs applyAction(); clients only ever see viewFor().
//
// ┌──────────────────────────────────────────────────────────────────────┐
// │ PLACEHOLDER RULES. Everything in the "RULES" section below is a      │
// │ stand-in so the multiplayer plumbing can be tested end to end. It    │
// │ will be replaced with the real Survival Islands rules and cards.     │
// └──────────────────────────────────────────────────────────────────────┘

export const MIN_PLAYERS = 2;
export const MAX_PLAYERS = 4;

// ---------- utilities ----------

// Small seeded RNG (mulberry32) so a game can be replayed from its seed.
export function makeRng(seed) {
  let a = seed >>> 0;
  return function rng() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffle(list, rng) {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

const clone = (x) => structuredClone(x);

export class RuleError extends Error {}

// ---------- RULES (placeholder) ----------

const RESOURCES = ['wood', 'water', 'food', 'stone'];
const HAND_SIZE = 5;

function buildDeck() {
  const cards = [];
  let n = 0;
  for (const kind of RESOURCES) {
    for (let value = 1; value <= 5; value++) {
      for (let copy = 0; copy < 2; copy++) {
        cards.push({ id: `c${n++}`, kind, value, name: `${kind} ${value}` });
      }
    }
  }
  return cards;
}

/**
 * players: [{ id, name }] in seat order (host first).
 */
export function createGame(players, seed = Date.now()) {
  if (players.length < MIN_PLAYERS || players.length > MAX_PLAYERS) {
    throw new RuleError(`Need ${MIN_PLAYERS} to ${MAX_PLAYERS} players`);
  }
  const rng = makeRng(seed);
  const deck = shuffle(buildDeck(), rng);
  const state = {
    seed,
    phase: 'playing', // 'playing' | 'ended'
    round: 1,
    turn: 0, // index into players
    hasDrawn: false,
    players: players.map((p) => ({ id: p.id, name: p.name, hand: [], played: [], score: 0 })),
    deck,
    discard: [],
    winners: [],
    log: [],
    version: 0,
  };
  for (let i = 0; i < HAND_SIZE; i++) {
    for (const p of state.players) p.hand.push(state.deck.pop());
  }
  addLog(state, `Game started with ${players.length} players. ${state.players[0].name} goes first.`);
  return state;
}

function addLog(state, text) {
  state.log.push(text);
  if (state.log.length > 50) state.log.shift();
}

function currentPlayer(state) {
  return state.players[state.turn];
}

function endGame(state) {
  state.phase = 'ended';
  const best = Math.max(...state.players.map((p) => p.score));
  state.winners = state.players.filter((p) => p.score === best).map((p) => p.id);
  const names = state.players.filter((p) => state.winners.includes(p.id)).map((p) => p.name);
  addLog(state, `Game over. Winner: ${names.join(' and ')} with ${best} points.`);
}

function advanceTurn(state) {
  state.turn = (state.turn + 1) % state.players.length;
  state.hasDrawn = false;
  if (state.turn === 0) state.round++;
  const noCardsLeft = state.deck.length === 0 && state.players.every((p) => p.hand.length === 0);
  if (noCardsLeft) endGame(state);
}

/** Which actions the given player may take right now (used by the UI to enable buttons). */
export function legalActions(state, playerId) {
  if (state.phase !== 'playing') return [];
  const me = currentPlayer(state);
  if (me.id !== playerId) return [];
  const actions = [];
  if (!state.hasDrawn && state.deck.length > 0) actions.push({ type: 'DRAW' });
  for (const c of me.hand) actions.push({ type: 'PLAY_CARD', cardId: c.id });
  actions.push({ type: 'END_TURN' });
  return actions;
}

/**
 * Returns a NEW state. Throws RuleError for illegal moves.
 * action: { type: 'DRAW' } | { type: 'PLAY_CARD', cardId } | { type: 'END_TURN' }
 */
export function applyAction(prev, playerId, action) {
  if (prev.phase !== 'playing') throw new RuleError('The game is over');
  const state = clone(prev);
  const me = currentPlayer(state);
  if (me.id !== playerId) throw new RuleError("It isn't your turn");

  switch (action?.type) {
    case 'DRAW': {
      if (state.hasDrawn) throw new RuleError('You already drew this turn');
      if (state.deck.length === 0) throw new RuleError('The deck is empty');
      me.hand.push(state.deck.pop());
      state.hasDrawn = true;
      addLog(state, `${me.name} drew a card.`);
      break;
    }
    case 'PLAY_CARD': {
      const idx = me.hand.findIndex((c) => c.id === action.cardId);
      if (idx < 0) throw new RuleError("That card isn't in your hand");
      const [card] = me.hand.splice(idx, 1);
      me.played.push(card);
      me.score += card.value;
      addLog(state, `${me.name} played ${card.name}.`);
      advanceTurn(state);
      break;
    }
    case 'END_TURN': {
      addLog(state, `${me.name} passed.`);
      advanceTurn(state);
      break;
    }
    default:
      throw new RuleError(`Unknown action: ${action?.type}`);
  }
  state.version++;
  return state;
}

// ---------- views (hidden information) ----------

/** What one player is allowed to see. Other hands and the deck order are hidden. */
export function viewFor(state, playerId) {
  return {
    phase: state.phase,
    round: state.round,
    version: state.version,
    turnPlayerId: currentPlayer(state).id,
    hasDrawn: state.hasDrawn,
    deckCount: state.deck.length,
    discard: state.discard,
    winners: state.winners,
    log: state.log.slice(-15),
    me: playerId,
    players: state.players.map((p) => ({
      id: p.id,
      name: p.name,
      score: p.score,
      played: p.played,
      handCount: p.hand.length,
      hand: p.id === playerId ? p.hand : undefined,
    })),
    legal: legalActions(state, playerId),
  };
}
