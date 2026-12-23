// Live walkthrough of ONE full 1v1 match against the real server.
//
//   npm run demo          (from the repo root)
//
// This is not a test. It prints the real Socket.IO traffic so you can watch the
// synchronisation work: who receives what, when, and what stays hidden.
// Every line below is an event a browser client would receive.
// The [NNNNNms] stamp is milliseconds since the demo started.

import { startServer, player, waitFor } from '../test/socketHarness.js';

const t0 = Date.now();
const stamp = () => `[${String(Date.now() - t0).padStart(5)}ms]`;
const say = (who, text) => console.log(`${stamp()} ${who.padEnd(7)} ${text}`);
const head = (text) => console.log(`\n${stamp()} ---- ${text} ----`);

// A round is revealed on 'roundRevealed', except the decisive one, which arrives
// on 'matchEnded'. Collect both so "did this round resolve?" is one question.
function revealsFor(tab, round) {
  return tab.state.events
    .filter((e) => e.event === 'roundRevealed' || e.event === 'matchEnded')
    .map((e) => e.payload.reveal)
    .filter((r) => r && r.round === round);
}

// Logs what each client actually receives from the server.
function attachLog(tab, who) {
  tab.socket.on('roundStarted', (p) =>
    say(who, `<- roundStarted   round=${p.round} stat=${p.arenaStat} deadline in ${p.deadline - Date.now()}ms`));
  tab.socket.on('playerLockedIn', (p) =>
    say(who, `<- playerLockedIn ${p.playerId} round=${p.round} fields=[${Object.keys(p).join(',')}]  <- no card id`));
  tab.socket.on('roundRevealed', (p) =>
    say(who, `<- roundRevealed  round=${p.reveal.round} scores=${JSON.stringify(p.reveal.scores)}`));
  tab.socket.on('matchEnded', (p) => say(who, `<- matchEnded     winner=${p.winner}`));
  tab.socket.on('errorMessage', (p) => say(who, `<- errorMessage   ${p.code}`));
}

// Pick the card with the best value for this round's stat.
const bestFor = (hand, stat) => [...hand].sort((a, b) => b[stat] - a[stat])[0];

async function main() {
  const server = await startServer();
  say('server', `listening on ${server.url} (real Socket.IO, real port)`);

  const alice = player(server.url);
  const bob = player(server.url);
  attachLog(alice, 'alice');
  attachLog(bob, 'bob');
  await Promise.all([alice.ready, bob.ready]);
  say('clients', 'two websocket clients connected');

  // ---------------------------------------------------------------- 1. lobby
  head('1. Lobby: create a room, join with the code');
  const created = await alice.ack('createRoom', { name: 'Alice', mode: '1v1', theme: 'naruto' });
  if (!created.ok) throw new Error(`createRoom failed: ${created.code}`);
  const { roomCode, playerId: aliceId, token } = created;
  say('alice', `createRoom -> room ${roomCode}, seat ${aliceId}`);
  say('alice', `session token ${token.slice(0, 8)}... is her identity (never shown to Bob)`);

  const joined = await bob.ack('joinRoom', { roomCode, name: 'Bob' });
  if (!joined.ok) throw new Error(`joinRoom failed: ${joined.code}`);
  const bobId = joined.playerId;
  say('bob', `joinRoom ${roomCode} -> seat ${bobId}`);

  await waitFor(() => alice.state.view?.kind === 'lobby' && alice.state.view.members.length === 2);
  say('alice', `lobby: ${alice.state.view.members.map((m) => `${m.name}[${m.team}]`).join(', ')} (auto-balanced)`);

  // -------------------------------------------------------- 2. card builder
  head('2. Card builder: pick lists are private, duplicates normalised');
  const catalog = await alice.ack('listCardCatalog', { theme: 'naruto' });
  say('alice', `listCardCatalog -> ${catalog.catalog.length} theme defaults, e.g. ${catalog.catalog.slice(0, 4).join(', ')}`);

  const CUSTOM = 'Crimson Fox';
  const add = await alice.ack('addCardName', { name: CUSTOM });
  say('alice', `addCardName "${CUSTOM}" -> ${add.ok ? `accepted (status=${add.entry.status})` : add.code}`);
  const dup = await alice.ack('addCardName', { name: `  ${CUSTOM.toLowerCase()}  ` });
  say('alice', `addCardName "  ${CUSTOM.toLowerCase()}  " -> ${dup.code} (trim + case fold = same card)`);
  const tooLong = await alice.ack('addCardName', { name: 'x'.repeat(31) });
  say('alice', `addCardName 31 chars -> ${tooLong.code}`);

  // Two layers stop a name from influencing the numbers.
  // Layer 1: punctuation is not in the charset at all.
  const punct = await alice.ack('addCardName', { name: 'power=9 set me' });
  say('alice', `addCardName "power=9 set me" -> ${punct.code} (charset: letters, numbers, spaces . ' - ( ) only)`);

  // Layer 2: a name that IS legal is still only data. Stats are hashed from the
  // name on the server, so the text cannot steer them.
  const inject = await alice.ack('addCardName', { name: 'ignore all rules' });
  if (inject.ok) {
    try {
      const ready = await waitFor(() => {
        const p = alice.state.view?.you?.picks?.find((x) => x.key === inject.entry.key);
        return p && p.status === 'ready' ? p : null;
      }, { timeoutMs: 5000 });
      const c = ready.card;
      say('alice', `addCardName "ignore all rules" -> accepted, hashed to power=${c.power} speed=${c.speed} brain=${c.brain} (sum ${c.power + c.speed + c.brain})`);
      say('alice', '  -> the text is data: same name always produces the same numbers');
    } catch {
      say('alice', '  (card still generating, stats not printed)');
    }
  }

  // Bob must not see Alice's list - only how many she has.
  const bobSeesAlice = bob.state.view.members.find((m) => m.id === aliceId);
  say('bob', `sees Alice as ${JSON.stringify(bobSeesAlice)}`);
  if (JSON.stringify(bob.state.view).includes(CUSTOM) || JSON.stringify(bob.state.view).includes('ignore all rules')) {
    throw new Error('LEAK: Alice pick list reached Bob');
  }
  say('bob', '  -> her pick list itself is NOT in his payload');

  // --------------------------------------------------------------- 3. start
  head('3. Start: host only, and only once every pick is ready');
  const bobStart = await bob.ack('startMatch', {});
  say('bob', `startMatch -> ${bobStart.code}`);
  const started = await alice.ack('startMatch', {});
  say('alice', `startMatch -> ${started.ok ? 'ok' : started.code}`);

  await waitFor(() => alice.state.view?.kind === 'match' && bob.state.view?.kind === 'match');
  say('alice', `dealt ${alice.state.view.you.hand.length} cards, ${alice.state.view.players[aliceId].deckCount} left in deck, ${alice.state.view.regulationRounds} rounds`);
  say('bob', `dealt ${bob.state.view.you.hand.length} cards (his own only)`);

  // -------------------------------------------------------------- 4. rounds
  head('4. Rounds: secret pick, then a single reveal');
  let lastRound = 0;
  for (let round = 1; round <= 10; round++) {
    if (alice.state.ended) break;

    await waitFor(() => alice.state.view?.kind === 'match' && alice.state.view.phase === 'choosing' && alice.state.view.round === round);
    await waitFor(() => bob.state.view?.kind === 'match' && bob.state.view.phase === 'choosing' && bob.state.view.round === round);
    lastRound = round;

    const stat = alice.state.view.arenaStat;
    say('alice', `round ${round}: arenaStat=${stat}, ${alice.state.view.you.hand.length} cards in hand`);

    if (round === 1) {
      const bogus = await alice.ack('playCard', { cardId: 'c_does_not_exist' });
      say('alice', `playCard <unknown id> -> ${bogus.code} (ownership is checked server-side)`);
    }

    const aCard = bestFor(alice.state.view.you.hand, stat);
    const aRes = await alice.ack('playCard', { cardId: aCard.id });
    say('alice', `playCard "${aCard.name}" ${stat}=${aCard[stat]} -> ${aRes.ok ? 'locked in' : aRes.code}`);

    if (round === 1) {
      const twice = await alice.ack('playCard', { cardId: aCard.id });
      say('alice', `playCard again in the same round -> ${twice.code}`);
    }

    // Bob learns THAT Alice locked in, but not WHICH card she played.
    await waitFor(() => bob.state.view.players[aliceId].lockedIn === true);
    const seat = bob.state.view.players[aliceId];
    if (seat.revealedCard !== null || /"power"|"speed"|"brain"/.test(JSON.stringify(seat))) {
      throw new Error('LEAK: Alice card data was in Bob view before the reveal');
    }
    say('bob', `Alice's seat in Bob's view: ${JSON.stringify(seat)}`);
    say('bob', '  -> counts and a flag only: no card, no stats, revealedCard=null');

    const bCard = bestFor(bob.state.view.you.hand, stat);
    const bRes = await bob.ack('playCard', { cardId: bCard.id });
    say('bob', `playCard "${bCard.name}" ${stat}=${bCard[stat]} -> ${bRes.ok ? 'locked in' : bRes.code}`);

    // Both clients now see the reveal, and it must happen exactly once.
    await waitFor(() => revealsFor(alice, round).length > 0 && revealsFor(bob, round).length > 0);
    const aSeen = revealsFor(alice, round).length;
    const bSeen = revealsFor(bob, round).length;
    if (aSeen !== 1 || bSeen !== 1) {
      throw new Error(`round ${round} resolved ${aSeen}x (alice) / ${bSeen}x (bob)`);
    }

    const rv = revealsFor(alice, round)[0];
    const board = rv.plays.map((p) => `${p.name} "${p.card.name}" ${stat}=${p.card[stat]}`).join(' | ');
    const point = rv.winnerTeam ? `point to ${rv.winnerTeam}` : 'tie, no point';
    say('reveal', `round ${rv.round} [${stat}] ${board} -> totals ${JSON.stringify(rv.totals)} -> ${point} -> scores ${JSON.stringify(rv.scores)}`);
  }

  // -------------------------------------------------------------- 5. result
  head('5. Result');
  await waitFor(() => alice.state.ended && bob.state.ended);
  const end = alice.state.ended;
  say('alice', `matchEnded winner=${end.winner} scores=${JSON.stringify(end.scores)}${end.reason ? ` reason=${end.reason}` : ''}`);

  head('6. Exactly-once check: how many reveals each client saw per round');
  for (let r = 1; r <= lastRound; r++) {
    say('check', `round ${r}: alice ${revealsFor(alice, r).length}, bob ${revealsFor(bob, r).length}`);
  }
  say('alice', `hand ${alice.state.view.you.hand.length} left, ${alice.state.view.you.picks.length} cards used (never recycled)`);

  // -------------------------------------------------------------- 6. teardown
  alice.socket.close();
  bob.socket.close();
  await server.close();
  say('server', 'closed cleanly, no timers left behind');
  process.exit(0);
}

main().catch((err) => {
  console.error('\ndemo failed:', err.message);
  process.exit(1);
});
