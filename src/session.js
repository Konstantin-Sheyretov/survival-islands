// Host / client sessions. Transport-agnostic: works with PeerJS DataConnections
// or any object with send(msg), on('open'|'data'|'close'|'error', fn) and .open.
//
// The host is authoritative: it owns the full game state, validates every
// action and sends each player only their own view (hidden hands stay hidden).

import { createGame, applyAction, viewFor, MIN_PLAYERS, MAX_PLAYERS, RuleError } from './game.js';

export const PROTOCOL_VERSION = 1;

class Emitter {
  constructor() { this.listeners = new Set(); }
  subscribe(fn) { this.listeners.add(fn); fn(this.snapshot()); return () => this.listeners.delete(fn); }
  emit() { const s = this.snapshot(); for (const fn of this.listeners) fn(s); }
}

/**
 * Snapshot shape shared by HostSession and ClientSession so the UI doesn't care which it has:
 * { role, status, myId, code, lobby: [{id,name,connected,isHost}], view, error, notice }
 */

export class HostSession extends Emitter {
  constructor({ playerId, name, code, seed }) {
    super();
    this.role = 'host';
    this.myId = playerId;
    this.code = code;
    this.seed = seed;
    this.status = 'lobby'; // 'lobby' | 'playing' | 'ended'
    this.players = [{ id: playerId, name, connected: true, isHost: true }];
    this.conns = new Map(); // playerId -> connection
    this.state = null;
    this.error = null;
  }

  snapshot() {
    return {
      role: this.role,
      status: this.status,
      myId: this.myId,
      code: this.code,
      lobby: this.players.map((p) => ({ ...p })),
      canStart: this.status === 'lobby' && this.connectedCount() >= MIN_PLAYERS,
      view: this.state ? viewFor(this.state, this.myId) : null,
      error: this.error,
    };
  }

  connectedCount() { return this.players.filter((p) => p.connected).length; }

  /** Call for every incoming connection (PeerJS: peer.on('connection', c => host.accept(c))). */
  accept(conn) {
    let playerId = null;
    conn.on('data', (msg) => {
      if (!msg || typeof msg !== 'object') return;
      if (msg.t === 'hello') {
        playerId = this.onHello(conn, msg);
      } else if (msg.t === 'action' && playerId) {
        this.onAction(playerId, msg.action, conn);
      }
    });
    const drop = () => { if (playerId && this.conns.get(playerId) === conn) this.onDisconnect(playerId); };
    conn.on('close', drop);
    conn.on('error', drop);
  }

  onHello(conn, msg) {
    const name = String(msg.name || 'Player').slice(0, 20).trim() || 'Player';
    const id = String(msg.playerId || '');
    if (msg.v !== PROTOCOL_VERSION) {
      return this.reject(conn, 'The host is running a different version of the game. Reload both pages.');
    }
    if (!id || id === this.myId) return this.reject(conn, 'Invalid player id');

    const existing = this.players.find((p) => p.id === id);
    if (this.status !== 'lobby') {
      // Mid-game: only players already seated can come back.
      if (!existing) return this.reject(conn, 'This game has already started.');
      const old = this.conns.get(id);
      if (old && old !== conn) try { old.close(); } catch {}
      existing.connected = true;
      this.conns.set(id, conn);
      this.send(conn, { t: 'welcome', playerId: id, code: this.code });
      this.broadcast();
      return id;
    }

    if (existing) {
      const old = this.conns.get(id);
      if (old && old !== conn) try { old.close(); } catch {}
      existing.connected = true;
      existing.name = name;
    } else {
      if (this.players.length >= MAX_PLAYERS) return this.reject(conn, `This game is full (${MAX_PLAYERS} players).`);
      this.players.push({ id, name, connected: true, isHost: false });
    }
    this.conns.set(id, conn);
    this.send(conn, { t: 'welcome', playerId: id, code: this.code });
    this.broadcast();
    return id;
  }

  reject(conn, reason) {
    this.send(conn, { t: 'rejected', reason });
    setTimeout(() => { try { conn.close(); } catch {} }, 300);
    return null;
  }

  onDisconnect(playerId) {
    this.conns.delete(playerId);
    if (this.status === 'lobby') {
      this.players = this.players.filter((p) => p.id !== playerId);
    } else {
      const p = this.players.find((x) => x.id === playerId);
      if (p) p.connected = false;
    }
    this.broadcast();
  }

  /** Host removes a player from the lobby. */
  kick(playerId) {
    if (this.status !== 'lobby' || playerId === this.myId) return;
    const conn = this.conns.get(playerId);
    if (conn) this.reject(conn, 'The host removed you from the lobby.');
    this.conns.delete(playerId);
    this.players = this.players.filter((p) => p.id !== playerId);
    this.broadcast();
  }

  start() {
    if (this.status !== 'lobby') return;
    const seated = this.players.filter((p) => p.connected);
    try {
      this.state = createGame(seated.map(({ id, name }) => ({ id, name })), this.seed ?? Date.now());
    } catch (e) {
      this.error = e.message;
      this.emit();
      return;
    }
    this.players = seated;
    this.status = 'playing';
    this.error = null;
    this.broadcast();
  }

  /** The host's own moves. */
  act(action) { this.onAction(this.myId, action, null); }

  onAction(playerId, action, conn) {
    if (!this.state) return;
    try {
      this.state = applyAction(this.state, playerId, action);
      if (this.state.phase === 'ended') this.status = 'ended';
      if (playerId === this.myId) this.error = null;
      this.broadcast();
    } catch (e) {
      const message = e instanceof RuleError ? e.message : 'Something went wrong';
      if (!(e instanceof RuleError)) console.error(e);
      if (conn) this.send(conn, { t: 'error', message });
      else { this.error = message; this.emit(); }
    }
  }

  send(conn, msg) {
    try { if (conn.open !== false) conn.send(msg); } catch (e) { console.warn('send failed', e); }
  }

  /** Push lobby + each player's private view to everyone, then refresh the host UI. */
  broadcast() {
    const lobby = this.players.map((p) => ({ ...p }));
    for (const [id, conn] of this.conns) {
      this.send(conn, {
        t: 'sync',
        status: this.status,
        lobby,
        view: this.state ? viewFor(this.state, id) : null,
      });
    }
    this.emit();
  }
}

export class ClientSession extends Emitter {
  constructor({ playerId, name, code }) {
    super();
    this.role = 'client';
    this.myId = playerId;
    this.name = name;
    this.code = code;
    this.status = 'connecting'; // 'connecting' | 'lobby' | 'playing' | 'ended' | 'disconnected' | 'rejected'
    this.lobby = [];
    this.view = null;
    this.error = null;
    this.conn = null;
  }

  snapshot() {
    return {
      role: this.role,
      status: this.status,
      myId: this.myId,
      code: this.code,
      lobby: this.lobby,
      canStart: false,
      view: this.view,
      error: this.error,
    };
  }

  /** Attach a connection to the host. Can be called again to reconnect. */
  attach(conn) {
    this.conn = conn;
    if (this.status !== 'rejected') this.status = this.view ? this.status : 'connecting';
    conn.on('data', (msg) => this.onMessage(msg));
    conn.on('close', () => this.onClose(conn));
    conn.on('error', () => this.onClose(conn));
    this.emit();
    const hello = () => conn.send({ t: 'hello', v: PROTOCOL_VERSION, playerId: this.myId, name: this.name });
    if (conn.open) hello(); else conn.on('open', hello);
  }

  onMessage(msg) {
    if (!msg || typeof msg !== 'object') return;
    switch (msg.t) {
      case 'welcome':
        this.status = 'lobby';
        this.error = null;
        break;
      case 'sync':
        this.status = msg.status;
        this.lobby = msg.lobby;
        this.view = msg.view;
        this.error = null;
        break;
      case 'error':
        this.error = msg.message;
        break;
      case 'rejected':
        this.status = 'rejected';
        this.error = msg.reason;
        break;
      default:
        return;
    }
    this.emit();
  }

  onClose(conn) {
    if (conn !== this.conn) return;
    if (this.status !== 'rejected') {
      this.status = 'disconnected';
      this.error = 'Lost connection to the host.';
    }
    this.emit();
  }

  act(action) {
    if (this.conn?.open) this.conn.send({ t: 'action', action });
  }

  start() {}
  kick() {}
}
