// UI: renders whichever session we have (host or client) from its snapshot.
import { hostGame, joinGame, normalizeCode } from './net.js';
import { MIN_PLAYERS, MAX_PLAYERS } from './game.js';

const app = document.getElementById('app');
const params = new URLSearchParams(location.search);

// Per-tab identity: survives a reload (so a dropped player can rejoin the same
// seat) but lets you open several tabs on one computer for testing.
function playerId() {
  let id = sessionStorage.getItem('si.playerId');
  if (!id) { id = crypto.randomUUID(); sessionStorage.setItem('si.playerId', id); }
  return id;
}

const ui = {
  session: null,
  snap: null,
  busy: false,
  error: null,
  name: localStorage.getItem('si.name') || '',
  code: normalizeCode(params.get('join') || sessionStorage.getItem('si.lastCode') || ''),
};

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function render() {
  const s = ui.snap;
  if (!ui.session || !s) return renderHome();
  if (s.status === 'connecting' || s.status === 'lobby' || ((s.status === 'disconnected' || s.status === 'rejected') && !s.view)) return renderLobby(s);
  return renderGame(s);
}

function errorBox(msg) { return msg ? `<div class="error">${esc(msg)}</div>` : ''; }

function renderHome() {
  app.innerHTML = `
    <h1>Survival Islands</h1>
    <p class="subtitle">${MIN_PLAYERS} to ${MAX_PLAYERS} players, each on their own device</p>
    ${errorBox(ui.error)}
    <section class="panel">
      <label for="name">Your name</label>
      <input id="name" maxlength="20" autocomplete="nickname" value="${esc(ui.name)}" placeholder="e.g. Corwin">
    </section>
    <section class="panel">
      <h2>Host a new game</h2>
      <p class="notice">You'll get a code to share with the other players.</p>
      <button data-action="host" ${ui.busy ? 'disabled' : ''}>Host game</button>
    </section>
    <section class="panel">
      <h2>Join a game</h2>
      <div class="row">
        <input id="code" class="code" maxlength="8" placeholder="CODE" value="${esc(ui.code)}" autocomplete="off">
        <button data-action="join" ${ui.busy ? 'disabled' : ''}>Join</button>
      </div>
    </section>`;
}

function renderLobby(s) {
  const link = `${location.origin}${location.pathname}?join=${s.code}`;
  const isHost = s.role === 'host';
  const waiting = s.status === 'connecting' ? '<p class="notice">Connecting to the host…</p>' : '';
  const dead = s.status === 'disconnected' || s.status === 'rejected';
  app.innerHTML = `
    <h1>Survival Islands</h1>
    ${errorBox(s.error)}
    <section class="panel">
      <h2>${isHost ? 'Share this code' : 'Game code'}</h2>
      <div class="code-big">${esc(s.code)}</div>
      ${isHost ? `<div class="row"><button class="secondary" data-action="copy-link" data-link="${esc(link)}">Copy invite link</button></div>` : ''}
      ${waiting}
    </section>
    <section class="panel">
      <h2>Players (${s.lobby.length}/${MAX_PLAYERS})</h2>
      <ul class="players">
        ${s.lobby.map((p) => `
          <li>
            <span class="dot ${p.connected ? '' : 'off'}"></span>
            <span class="grow">${esc(p.name)}${p.id === s.myId ? ' (you)' : ''}</span>
            ${p.isHost ? '<span class="tag">Host</span>' : ''}
            ${isHost && !p.isHost ? `<button class="small secondary" data-action="kick" data-id="${esc(p.id)}">Remove</button>` : ''}
          </li>`).join('')}
      </ul>
    </section>
    <section class="panel">
      ${isHost
        ? `<button data-action="start" ${s.canStart ? '' : 'disabled'}>Start game</button>
           <p class="notice">${s.canStart ? 'Everyone in? Start when ready.' : `Waiting for at least ${MIN_PLAYERS} players…`}</p>`
        : dead ? '' : '<p class="notice">Waiting for the host to start the game…</p>'}
      <div class="actions">
        ${s.status === 'disconnected' ? '<button data-action="reconnect">Reconnect</button>' : ''}
        <button class="secondary" data-action="leave">Leave</button>
      </div>
    </section>`;
}

function cardHtml(c, { small = false, playable = false } = {}) {
  const inner = `<span class="value">${c.value}</span><span class="kind">${esc(c.kind)}</span>`;
  const cls = `card k-${esc(c.kind)}${small ? ' small' : ''}`;
  if (small) return `<div class="${cls}" title="${esc(c.name)}">${inner}</div>`;
  return `<button class="${cls}" data-action="play" data-card="${esc(c.id)}" ${playable ? '' : 'disabled'} title="${esc(c.name)}">${inner}</button>`;
}

function renderGame(s) {
  const v = s.view;
  if (!v) return renderLobby(s);
  const me = v.players.find((p) => p.id === v.me);
  const others = v.players.filter((p) => p.id !== v.me);
  const turnPlayer = v.players.find((p) => p.id === v.turnPlayerId);
  const myTurn = v.phase === 'playing' && v.turnPlayerId === v.me;
  const can = (type) => v.legal.some((a) => a.type === type);
  const connected = Object.fromEntries(s.lobby.map((p) => [p.id, p.connected]));
  const disconnected = s.status === 'disconnected';

  let banner;
  if (v.phase === 'ended') {
    const names = v.players.filter((p) => v.winners.includes(p.id)).map((p) => p.name);
    banner = `Game over. ${esc(names.join(' and '))} ${names.length > 1 ? 'win' : 'wins'}!`;
  } else banner = myTurn ? 'Your turn' : `${esc(turnPlayer?.name)}'s turn`;

  app.innerHTML = `
    <div class="topbar">
      <strong>Survival Islands</strong>
      <span>Round ${v.round} · Code ${esc(s.code)}</span>
      <button class="small secondary" data-action="leave">Leave</button>
    </div>
    ${errorBox(s.error)}
    ${disconnected ? '<div class="actions" style="margin:-6px 0 12px"><button data-action="reconnect">Reconnect</button></div>' : ''}
    <div class="turn-banner ${myTurn ? 'mine' : ''}">${banner}</div>
    <section class="opponents">
      ${others.map((p) => `
        <div class="opp ${p.id === v.turnPlayerId ? 'active' : ''}">
          <div class="name"><span class="dot ${connected[p.id] === false ? 'off' : ''}"></span>${esc(p.name)}</div>
          <div class="meta">${p.score} pts · ${p.handCount} cards</div>
          <div class="card-backs">${'<div class="card-back"></div>'.repeat(Math.min(p.handCount, 12))}</div>
          <div class="played" style="margin-top:8px">${p.played.slice(-6).map((c) => cardHtml(c, { small: true })).join('')}</div>
        </div>`).join('')}
    </section>
    <div class="table-area">
      <div class="deck" title="Draw pile">${v.deckCount}</div>
    </div>
    <section class="panel">
      <h2>Your hand · ${me.score} pts</h2>
      <div class="hand">${(me.hand || []).map((c) => cardHtml(c, { playable: can('PLAY_CARD') })).join('') || '<span class="notice">No cards</span>'}</div>
      <div class="actions">
        <button data-action="draw" ${can('DRAW') ? '' : 'disabled'}>Draw card</button>
        <button class="secondary" data-action="end-turn" ${can('END_TURN') ? '' : 'disabled'}>Pass</button>
      </div>
      ${me.played.length ? `<h2 style="margin-top:14px">Played</h2><div class="played">${me.played.map((c) => cardHtml(c, { small: true })).join('')}</div>` : ''}
    </section>
    <section class="panel">
      <h2>Log</h2>
      <ol class="log">${v.log.map((l) => `<li>${esc(l)}</li>`).join('')}</ol>
    </section>`;
  const log = app.querySelector('.log');
  if (log) log.scrollTop = log.scrollHeight;
}

function use(session) {
  ui.session = session;
  ui.error = null;
  window.siSession = session; // handy for debugging in the console
  session.subscribe((snap) => { if (ui.session !== session) return; ui.snap = snap; render(); });
}

function readName() {
  const name = (document.getElementById('name')?.value || '').trim();
  if (!name) { ui.error = 'Enter your name first.'; render(); return null; }
  ui.name = name;
  localStorage.setItem('si.name', name);
  return name;
}

const actions = {
  async host() {
    const name = readName(); if (!name) return;
    ui.busy = true; ui.error = null; render();
    try { use(await hostGame({ playerId: playerId(), name })); }
    catch (e) { ui.error = e.message; }
    ui.busy = false; render();
  },
  async join() {
    const name = readName(); if (!name) return;
    const code = normalizeCode(document.getElementById('code')?.value);
    ui.code = code;
    if (!code) { ui.error = 'Enter the game code from the host.'; return render(); }
    ui.busy = true; ui.error = null; render();
    try {
      sessionStorage.setItem('si.lastCode', code);
      use(await joinGame({ playerId: playerId(), name, code }));
    } catch (e) { ui.error = e.message; }
    ui.busy = false; render();
  },
  start: () => ui.session.start(),
  kick: (el) => ui.session.kick(el.dataset.id),
  draw: () => ui.session.act({ type: 'DRAW' }),
  play: (el) => ui.session.act({ type: 'PLAY_CARD', cardId: el.dataset.card }),
  'end-turn': () => ui.session.act({ type: 'END_TURN' }),
  reconnect: () => ui.session.reconnect?.(),
  async 'copy-link'(el) {
    try { await navigator.clipboard.writeText(el.dataset.link); el.textContent = 'Link copied'; }
    catch { el.textContent = el.dataset.link; }
  },
  leave() {
    ui.session?.leave?.();
    ui.session = null; ui.snap = null;
    sessionStorage.removeItem('si.lastCode');
    render();
  },
};

app.addEventListener('click', (e) => {
  const el = e.target.closest('[data-action]');
  if (!el || el.disabled) return;
  actions[el.dataset.action]?.(el);
});
app.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  if (e.target.id === 'code') actions.join();
});
app.addEventListener('input', (e) => {
  if (e.target.id === 'name') ui.name = e.target.value;
  if (e.target.id === 'code') ui.code = e.target.value;
});

// Closing the host's tab ends the game for everyone, so ask first.
window.addEventListener('beforeunload', (e) => {
  if (ui.session?.role === 'host' && ui.snap?.status !== 'lobby') { e.preventDefault(); e.returnValue = ''; }
});

render();
