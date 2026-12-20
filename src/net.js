// PeerJS wiring. Peer is the global from vendor/peerjs.min.js.
// By default this uses the free PeerJS cloud signaling server. To use your own
// (npx peerjs --port 9000), open the page with ?peerHost=localhost&peerPort=9000&peerSecure=0

import { HostSession, ClientSession } from './session.js';

const ID_PREFIX = 'survival-islands-';
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I

function peerOptions() {
  const q = new URLSearchParams(location.search);
  const opts = { debug: 1 };
  if (q.get('peerHost')) {
    opts.host = q.get('peerHost');
    opts.port = Number(q.get('peerPort') || 443);
    opts.path = q.get('peerPath') || '/';
    opts.secure = q.get('peerSecure') !== '0';
  }
  return opts;
}

export function randomCode(len = 5) {
  let s = '';
  const bytes = crypto.getRandomValues(new Uint8Array(len));
  for (const b of bytes) s += CODE_CHARS[b % CODE_CHARS.length];
  return s;
}

export function normalizeCode(code) {
  return String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function openPeer(id) {
  return new Promise((resolve, reject) => {
    const peer = id ? new Peer(id, peerOptions()) : new Peer(peerOptions());
    const onError = (err) => { peer.off('open', onOpen); reject(err); };
    const onOpen = () => { peer.off('error', onError); resolve(peer); };
    peer.once('open', onOpen);
    peer.once('error', onError);
  });
}

function friendly(err) {
  const map = {
    'peer-unavailable': "Couldn't find a game with that code. Check the code and that the host's page is still open.",
    'network': "Couldn't reach the connection server. Check your internet connection.",
    'server-error': "The connection server isn't responding. Try again in a moment.",
    'browser-incompatible': "This browser doesn't support peer-to-peer connections.",
    'unavailable-id': 'That game code is already in use.',
  };
  return map[err?.type] || err?.message || String(err);
}

/** Create a game as host. Resolves to a HostSession once the room code is registered. */
export async function hostGame({ playerId, name }) {
  let peer, code;
  for (let attempt = 0; attempt < 5; attempt++) {
    code = randomCode();
    try {
      peer = await openPeer(ID_PREFIX + code);
      break;
    } catch (err) {
      if (err?.type !== 'unavailable-id') throw new Error(friendly(err));
    }
  }
  if (!peer) throw new Error('Could not create a game code. Try again.');

  const host = new HostSession({ playerId, name, code });
  peer.on('connection', (conn) => host.accept(conn));
  // Signaling dropped (e.g. phone went to sleep): existing player links keep
  // working, but reconnect so new or returning players can find us.
  peer.on('disconnected', () => { if (!peer.destroyed) setTimeout(() => peer.reconnect(), 1000); });
  peer.on('error', (err) => {
    if (err?.type === 'peer-unavailable') return;
    host.error = friendly(err);
    host.emit();
  });
  host.peer = peer;
  host.leave = () => peer.destroy();
  return host;
}

/** Join a game by code. Resolves to a ClientSession (already connecting). */
export async function joinGame({ playerId, name, code }) {
  code = normalizeCode(code);
  if (!code) throw new Error('Enter a game code.');
  let peer;
  try { peer = await openPeer(null); } catch (err) { throw new Error(friendly(err)); }

  const client = new ClientSession({ playerId, name, code });

  const connect = () => new Promise((resolve, reject) => {
    const conn = peer.connect(ID_PREFIX + code, { reliable: true, serialization: 'json' });
    const timer = setTimeout(() => { cleanup(); reject(new Error(friendly({ type: 'peer-unavailable' }))); }, 15000);
    const onErr = (err) => {
      if (err?.type === 'peer-unavailable') { cleanup(); reject(new Error(friendly(err))); }
    };
    const cleanup = () => { clearTimeout(timer); peer.off('error', onErr); };
    peer.on('error', onErr);
    conn.on('open', () => { cleanup(); resolve(conn); });
    client.attach(conn);
  });

  await connect().catch((err) => { peer.destroy(); throw err; });

  client.reconnect = async () => {
    if (peer.disconnected && !peer.destroyed) peer.reconnect();
    client.status = 'connecting';
    client.error = null;
    client.emit();
    try { await connect(); } catch (err) { client.status = 'disconnected'; client.error = err.message; client.emit(); }
  };
  client.peer = peer;
  client.leave = () => peer.destroy();
  return client;
}
