import test from 'node:test';
import assert from 'node:assert/strict';
import { HostSession, ClientSession } from '../src/session.js';

// In-memory pair of connections that behaves like PeerJS DataConnections.
function pipe() {
  const mk = () => ({ open: true, handlers: {}, on(ev, fn) { (this.handlers[ev] ||= []).push(fn); },
    fire(ev, x) { (this.handlers[ev] || []).forEach((f) => f(x)); } });
  const a = mk(), b = mk();
  a.send = (m) => { if (a.open) b.fire('data', structuredClone(m)); };
  b.send = (m) => { if (b.open) a.fire('data', structuredClone(m)); };
  a.close = b.close = () => { if (!a.open) return; a.open = b.open = false; a.fire('close'); b.fire('close'); };
  return [a, b];
}

function join(host, id, name) {
  const [hostEnd, clientEnd] = pipe();
  host.accept(hostEnd);
  const c = new ClientSession({ playerId: id, name, code: 'X' });
  c.attach(clientEnd);
  return { c, conn: clientEnd };
}

test('lobby fills, rejects 5th player, and starts', () => {
  const host = new HostSession({ playerId: 'h', name: 'Host', code: 'X', seed: 3 });
  const a = join(host, 'a', 'Ann'), b = join(host, 'b', 'Bo'), c = join(host, 'c', 'Cy');
  assert.equal(host.players.length, 4);
  assert.deepEqual(a.c.lobby.map((p) => p.name), ['Host', 'Ann', 'Bo', 'Cy']);
  const d = join(host, 'd', 'Dee');
  assert.equal(d.c.status, 'rejected');
  host.start();
  assert.equal(host.status, 'playing');
  for (const p of [a, b, c]) {
    assert.equal(p.c.status, 'playing');
    assert.equal(p.c.view.me, p.c.myId);
    assert.equal(p.c.view.players.filter((x) => x.hand).length, 1, 'only own hand visible');
  }
});

test('actions flow through the host, errors go back to the sender', () => {
  const host = new HostSession({ playerId: 'h', name: 'Host', code: 'X', seed: 3 });
  const a = join(host, 'a', 'Ann');
  host.start();
  a.c.act({ type: 'DRAW' });
  assert.match(a.c.error, /your turn/);
  host.act({ type: 'END_TURN' });
  assert.equal(a.c.view.turnPlayerId, 'a');
  a.c.act({ type: 'DRAW' });
  assert.equal(a.c.view.players[1].handCount, 6);
  assert.equal(host.snapshot().view.players[1].handCount, 6);
});

test('needs two players and drops leavers from lobby', () => {
  const host = new HostSession({ playerId: 'h', name: 'Host', code: 'X' });
  assert.equal(host.snapshot().canStart, false);
  const a = join(host, 'a', 'Ann');
  assert.equal(host.snapshot().canStart, true);
  a.conn.close();
  assert.equal(host.players.length, 1);
  assert.equal(a.c.status, 'disconnected');
});

test('a dropped player can rejoin their seat mid-game; strangers cannot', () => {
  const host = new HostSession({ playerId: 'h', name: 'Host', code: 'X', seed: 9 });
  const a = join(host, 'a', 'Ann');
  host.start();
  const hand = a.c.view.players[1].hand;
  a.conn.close();
  assert.equal(host.players[1].connected, false);
  const again = join(host, 'a', 'Ann');
  assert.equal(again.c.status, 'playing');
  assert.deepEqual(again.c.view.players[1].hand, hand);
  const stranger = join(host, 'z', 'Zed');
  assert.equal(stranger.c.status, 'rejected');
});
