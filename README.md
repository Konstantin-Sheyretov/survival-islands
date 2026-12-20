# Survival Islands (digital)

A browser card game for 2 to 4 players, each on their own device. One player
hosts; the others join with a 5-letter code over PeerJS (WebRTC, peer to peer).
No build step and no game server: it's plain HTML and JavaScript modules.

## Run it

Any static web server works (ES modules don't load from `file://`):

    npm start            # serves on http://localhost:8080
    npm test             # engine + networking tests

To play across devices, put this folder on any HTTPS static host (GitHub Pages,
Netlify, Cloudflare Pages). WebRTC needs HTTPS on phones.

The host opens the page, taps **Host game** and shares the code or invite link.
Players enter the code and tap **Join**. The host taps **Start game** once 2 to 4
players are in. If a player's page reloads or drops, they tap **Join** again with
the same code and get their seat and hand back. If the host's page closes, the
game ends.

## How it's built

| File | Role |
| --- | --- |
| `src/game.js` | Pure game engine: `createGame`, `applyAction`, `viewFor`, `legalActions`. No DOM, no network. |
| `src/session.js` | `HostSession` (authoritative, validates every move, sends each player only their own view) and `ClientSession`. |
| `src/net.js` | PeerJS wiring: room codes, host/join, reconnect, friendly error messages. |
| `src/main.js` | UI for home, lobby and game screens. |
| `vendor/peerjs.min.js` | PeerJS 1.5.5, vendored so there's no CDN dependency. |

The host is the single source of truth. Clients send `{t:'action', action}`;
the host runs `applyAction`, then sends every player `{t:'sync', lobby, view}`
where `view` hides other players' hands and the deck order. That keeps hidden
information hidden and stops anyone cheating from the browser console.

## The rules are placeholders

`src/game.js` currently has stand-in rules (40 resource cards, draw one per
turn, play a card to score its value, highest score when the cards run out) so
the multiplayer flow can be tested end to end. Swap in the real cards and rules
there; the session and UI layers only rely on `createGame`, `applyAction`,
`viewFor` and `legalActions`.

## Signaling server

PeerJS uses its free public signaling server by default, which is fine for
playtesting. To use your own, run `npx peerjs --port 9000` and open the page
with `?peerHost=your.host&peerPort=9000` (add `&peerSecure=0` for plain HTTP).
