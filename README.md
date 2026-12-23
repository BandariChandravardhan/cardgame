# Arena Clash

A real-time multiplayer card game for 1v1 and 2v2, built to learn **backend
synchronisation, WebSockets and concurrency**. The server is authoritative, all
state lives in memory, and the game logic is a set of pure functions you can
unit test without starting a server.

Stack: Node.js + Express + Socket.IO on the server, React + Vite on the client.
No database. No microservices.

---

## Quick start (local)

```bash
npm run install:all     # installs server/ and client/ dependencies

# terminal 1 - game server on http://127.0.0.1:3000
npm run dev:server

# terminal 2 - Vite dev server on http://127.0.0.1:5173
npm run dev:client
```

Open `http://127.0.0.1:5173` in **two browser tabs** (or two browsers). Create a
room in one, join with the code in the other. On the dev server the browser only
talks to Vite on 5173; Vite proxies `/api` and `/socket.io` to the game server,
so there is no CORS setup and the client can use relative URLs.

### Scripts

| Command | What it does |
| --- | --- |
| `npm run install:all` | install server + client dependencies |
| `npm run dev:server` | game server with `node --watch` |
| `npm run dev:client` | Vite dev server on 5173 |
| `npm test` | server test suite (`node --test`) |
| `npm run demo` | play one full match headless and print the real event log |
| `npm start` | production: serve `client/dist` from the game server |
| `npm --prefix client run build` | build the client into `client/dist` |

Production mode is one process: `npm --prefix client run build` then
`npm start`. Express serves `client/dist` and Socket.IO on the same origin.

### Watch a match without a browser

```bash
npm run demo
```

`server/scripts/demo-match.js` boots a real server, connects two real Socket.IO
clients and plays a whole 1v1 while printing the actual traffic: every broadcast
each client receives, the rejected actions (`DUPLICATE_PICK`, `NAME_CHARSET`,
`NOT_HOST`, `CARD_NOT_IN_HAND`, `ALREADY_LOCKED`), the opponent's view showing
counts but never a card, the score after each reveal, and a per-round count
proving every round resolved exactly once. It needs no browser and no build, so
it is the fastest way to see the rules above working.

### Configuration

`server/.env` is git-ignored. Copy `server/.env.example` to `server/.env`.

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `3000` | game server port |
| `CORS_ORIGIN` | `http://127.0.0.1:5173` | allowed origin in dev |
| `TURN_MS` | `30000` | per-round pick timer |
| `RECONNECT_MS` | `60000` | grace period for a disconnected seat |
| `LLM_PROVIDER` | *(empty)* | `openai` or `gemini`; empty = fully offline |
| `LLM_API_KEY` | *(empty)* | provider key, never committed |
| `LLM_BASE_URL` | OpenAI | any OpenAI-compatible endpoint |
| `LLM_MODEL` | `gpt-4o-mini` | model name |
| `LLM_TIMEOUT_MS` | `6000` | fall back to a local description after this |

The game runs completely offline out of the box. See *AI cards* below.

---

## Project layout

```
server/src/
  config.js            all tunables and the modes table
  index.js             Express, /api/health, static dist, clean shutdown
  sockets/
    index.js           Socket.IO wiring: rate limit, identity binding, dispatch
    handlers.js        thin adapters: validate shape -> call rooms/engine -> broadcast
  rooms/roomManager.js rooms, seats, tokens, teams, pick lists, deck building
  game/
    engine.js          PURE game logic (no sockets, no timers, no awaits)
    rules.js           arena stat schedule, scoring, tie / sudden death
    deck.js            Fisher-Yates shuffle, deal, deck validation
    view.js            server state -> per-player personal view
    timers.js          every setTimeout in the server, outside the engine
  cards/
    themes.js          themes, colours, default name pools
    sanitize.js        name validation + duplicate normalisation
    fallback.js        deterministic stats from a hash
    buildCard.js       card assembly + validation (stats total 15)
    cache.js           one card per theme+name per process, in-flight dedupe
    ai.js              optional LLM description call (strict JSON, timeout)
  utils/               prng, ids (room code, session token), rateLimit, logger

client/src/
  net/socket.js        socket singleton, session token in sessionStorage
  state/gameStore.js   holds the latest personal view; clock skew; reconnect
  screens/             Home, Lobby, CardBuilder, Match, Result
  components/          Card, Hand, Timer, Scoreboard, Teams
  styles/              global.css, themes.css (one --theme-color per theme)

server/test/           unit tests + end-to-end socket tests
```

Dependency direction is deliberate: `game/` knows nothing about sockets, timers
or AI; `sockets/` knows nothing about rules; `rooms/` knows nothing about
scoring; `cards/` knows nothing about matches. That is what lets the engine be
tested without a network.

---

## How the game plays

1. **Lobby.** The host creates a room and picks a mode (1v1 / 2v2) and a theme.
   Others join with the 6-character room code. Teams fill themselves, and a
   player may switch only to a team that still has space.
2. **Card builder.** Each player picks up to 10 names from the theme pool and
   may add or remove custom names (max 30 characters, no duplicates). Names are
   matched case-insensitively after trimming. Default theme names fill any gaps,
   so a deck is always exactly 10 cards.
3. **Start.** The host starts the match. The server waits until every pending
   card is ready, builds a 10-card deck per player, shuffles it with
   Fisher-Yates, and deals 5 cards.
4. **Round.** The server announces the arena stat for the round (power, speed
   or brain) and a 30-second deadline. Everyone secretly picks a card from their
   hand. When all seats are locked in, all cards are revealed together.
5. **Scoring.** Highest value wins the round and the team gets 1 point. In 2v2,
   teammates' values are added. A tie awards nothing.
6. **Refill.** After rounds 1 to 5, each player draws 1 card. Played cards go to
   a used pile and never come back.
7. **End.** Six regulation rounds. Most points wins. If tied, sudden-death
   rounds continue with the remaining cards; if a side runs out of cards, the
   match is a draw.

Every stat is an integer 1..9 and the three always total 15.

### Rules the server enforces (not the UI)

- Room exists, phase allows the action, and this session is seated in it.
- The card played is in that player's own hand, and not already played.
- A player cannot lock in twice in the same round.
- A pick from a stale round is rejected instead of becoming a pick for the
  next round.
- If the 30s timer expires, the server plays a random card for every idle seat.

---

## The three things worth learning here

### 1. The server is authoritative and sends a *personal view*

The server never sends its state. `game/view.js` is the only place that decides
what leaves it:

- you see your own hand in full;
- you see only `handCount` / `deckCount` for everyone else;
- you see `lockedIn: true` when someone has picked, but **not which card**;
- cards become public only once the round is revealed.

Because the payload differs per recipient, game data is sent with
`io.to(member.socketId).emit(...)` in a loop - never `io.to(roomCode).emit(...)`.

### 2. A round resolves exactly once (the mutex)

The last player's `playCard` and the 30s timer can arrive in the same tick. In
Node that is not a thread problem, it is an *interleaving* problem: if anything
`await`s between "check the round is open" and "mark it resolved", the other
caller slips in and points get awarded twice.

The rule, in `game/engine.js`:

```js
export function resolveRound(state, { now, turnMs }) {
  if (state.phase !== 'choosing') return { resolved: false, reason: 'NOT_CHOOSING' };
  // ...validate everything BEFORE mutating anything...
  state.phase = 'reveal';   // THE MUTEX - synchronous, before any mutation
  // ...no `await` anywhere below this line, ever...
}
```

- `state.phase` **is** the lock. The second caller sees `phase !== 'choosing'`
  and returns `{ resolved: false }`.
- Both the timer callback and `playCard` end at the same function
  (`finishRound` in `sockets/handlers.js`), so there is one resolution path.
- Timer callbacks carry the `roundToken` they were scheduled for and re-check it,
  so a timer from an abandoned round is inert.
- `startMatch` has an `await` (the card readiness barrier), so it needs its own
  separate mutex: `room.starting`, set before the first `await`.
- Pick-list entries reserve their slot synchronously before any `await`, so a
  double click cannot create two entries.

### 3. Identity is a session token, not the socket id

`socket.id` is a delivery address and it changes on every reconnect. Identity is
a 32-byte hex session token issued when you create or join, stored in the
browser's `sessionStorage` (so two tabs are two players). `rejoinRoom(token)`
rebinds the seat to the new socket. A disconnect marks the seat offline and
starts a 60s grace timer; the seat is held, not deleted. If the grace expires
during a match, that team forfeits.

---

## Event contract

Client to server (all use an ack callback):

| Event | Payload | Notes |
| --- | --- | --- |
| `createRoom` | `{ name, mode, theme }` | returns `{ token, playerId, roomCode }` |
| `joinRoom` | `{ roomCode, name }` | returns `{ token, playerId, roomCode }` |
| `rejoinRoom` | `{ token }` | reclaims a seat on a new socket |
| `chooseTeam` | `{ team }` | refused if that team is full |
| `addCardName` | `{ name }` | validated, capped, de-duplicated |
| `removeCardName` | `{ name }` | must be in your own list |
| `listCardCatalog` | `{ theme }` | themes + default names for the builder |
| `startMatch` | `{}` | host only, all seats filled |
| `playCard` | `{ cardId }` | must be in your own hand |
| `leaveRoom` | `{}` | mid-match leave is a forfeit |
| `chat` | `{ text }` | lobby chat, rate limited |

Server to client:

| Event | Carries |
| --- | --- |
| `roomUpdated` | personal lobby view, or a match view after a rejoin |
| `matchStarted` | view + round 1 info |
| `roundStarted` | view + round, arenaStat, deadline |
| `playerLockedIn` | `{ playerId, round }` only - never the card |
| `roundRevealed` | view + the reveal (all plays, totals, winner) |
| `matchEnded` | view + winner, scores, final reveal |
| `errorMessage` | `{ code, message }` - no stack traces, no internals |

Every view carries `deadline` and `serverNow`, so the client can correct for its
own clock skew when counting down.

---

## AI cards

The LLM is **optional and never in the critical path**.

- **Stats are always deterministic.** `cards/fallback.js` hashes
  `theme + normalised name` and splits the result into three values in 1..9 that
  total 15. The same name always yields the same card, for everyone, forever.
  That means no re-rolling, no cherry-picking by re-adding names, and no
  "prompt your way to a 9". It also means the game runs with no API key.
- **The LLM writes only the description.** If `LLM_PROVIDER` and `LLM_API_KEY`
  are set, `cards/ai.js` asks for strict JSON, treats the card name as **data and
  not instructions**, caps the name at 30 characters, validates the reply, and
  falls back to a deterministic sentence on any failure or timeout.
- **Caching.** One card per `theme:name` per process, with in-flight dedupe: if
  two players add "Naruto" at the same moment, one call is made and both await
  the same promise.
- `startMatch` waits for all pending cards, but every pending card already has a
  timeout and a deterministic fallback, so it cannot hang the match.

To enable it, set `LLM_PROVIDER` (`openai` or `gemini`), `LLM_API_KEY` and
optionally `LLM_BASE_URL` / `LLM_MODEL` in `server/.env`. Any OpenAI-compatible
endpoint works (OpenAI, Groq, OpenRouter, a local server).

---

## Testing

```bash
npm test          # 61 tests, node --test, no network needed
```

| File | Covers |
| --- | --- |
| `cards.test.js` | stat legality and determinism, name hygiene, description parsing, cache dedupe and fallback |
| `deck.test.js` | Fisher-Yates purity, deal, duplicate ids |
| `engine.test.js` | match setup, lock-in validation, scoring, ties, sudden death, 2v2 sums, timer helpers |
| `resolveOnce.test.js` | double-resolve, timer-vs-last-card convergence, stale round, inconsistent state |
| `roomManager.test.js` | seats, teams, pick list cap/uniqueness, deck building, start mutex, rejoin, host migration |
| `view.test.js` | the personal view; asserts the raw state never leaks |
| `e2e.test.js` | two real sockets: full 1v1, mid-round secrecy, disconnect + rejoin |
| `e2e-timer.test.js` | timer auto-play, timer-vs-playCard convergence, forfeit on grace expiry, rejoin cancels forfeit |
| `e2e-modes.test.js` | 2v2 with four sockets: team rules, teammate totals, forfeit on leave |

`e2e-timer.test.js` sets `TURN_MS=300` and `RECONNECT_MS=300` before loading the
server, and imports the test harness dynamically - a static import would be
hoisted above the env assignment. Each test file gets its own child process, so
those values cannot leak into other tests.

### Manual checklist

1. Two tabs, create and join a 1v1 room, pick a few names in the builder.
2. Start the match. Confirm you see only card **counts** for the opponent.
3. Lock in and confirm the opponent sees "locked in" without your card.
4. Let the timer expire on purpose: the server should play for you.
5. Disconnect one tab mid-match and rejoin within 60s on the same browser - the
   seat should be reclaimed, not forfeited.
6. Try a 2v2 room with four tabs; confirm teammate totals are summed.

---

## Security notes

- No secrets in source. `.env` is git-ignored, only `.env.example` is committed.
- Every inbound event is validated: room, phase, identity, card ownership,
  duplicate submission, string length. Nothing from the payload is trusted.
- A per-socket token-bucket rate limit drops floods before a handler runs.
- Room capacity and room count are capped; room codes use an unambiguous
  alphabet (no `0/O/1/I`).
- `errorMessage` never includes a stack trace, file path or internal id. Handler
  exceptions are caught, logged server-side and reported as `INTERNAL`.
- Player names and card names are rendered as text by React (no
  `dangerouslySetInnerHTML`), and are length-capped and charset-checked
  server-side, so a card name cannot become markup.
- The session token is returned only to the socket that created or joined the
  seat, and is never logged.

---

## Known limits and next steps

- State is in memory: a server restart loses all rooms. Fine for a LAN game or a
  learning project; a database or a resume log would be the next step.
- Card ids are derived from `theme + name`, so two decks built from the same
  default pool contain the same ids. Harmless (identical names have identical
  stats and ownership is checked per player), but worth deciding if cards ever
  carry per-owner state.
- Adding a mode is one line in `CONFIG.modes` plus UI. The engine reads
  `teams` and `teamSize`, so `3v3` needs no engine change.
- Not yet done: spectator mode, a match history, and server-side per-room
  metrics.
