// Server state -> per-player view.
//
// HARD RULE: the raw game state is never emitted. One player must never see
// another player's hand or their current pick. This module is the only place
// that decides what leaves the server, so the leak test in
// server/test/view.test.js can check exactly one thing.

import { CONFIG } from '../config.js';

export function buildMatchView({ state, forPlayerId, serverNow = Date.now() }) {
  const me = state.players[forPlayerId] ?? null;
  const revealedPhase = state.phase === 'reveal' || state.phase === 'finished';

  // Reveal map: only populated once the round is public.
  const revealedCards = {};
  if (revealedPhase && state.lastReveal) {
    for (const play of state.lastReveal.plays) revealedCards[play.playerId] = play.card;
  }

  const players = {};
  for (const player of Object.values(state.players)) {
    players[player.id] = {
      id: player.id,
      name: player.name,
      team: player.team,
      connected: player.connected,
      handCount: player.hand.length, // counts only - never the cards
      deckCount: player.deck.length,
      lockedIn: state.phase === 'choosing' ? Boolean(state.choices[player.id]) : false,
      revealedCard: revealedCards[player.id] ?? null,
    };
  }

  return {
    kind: 'match',
    roomCode: state.roomCode,
    mode: state.mode,
    theme: state.theme,
    hostId: state.hostId,
    phase: state.phase,
    round: state.round,
    regulationRounds: state.regulationRounds,
    arenaStat: state.arenaStat,
    deadline: state.deadline,
    serverNow, // lets the client correct its clock skew for the countdown
    scores: { ...state.scores },
    players,
    you: me
      ? {
        id: me.id,
        team: me.team,
        hand: me.hand, // your own cards, full detail
        picks: me.picks,
        lockedIn: Boolean(state.choices[me.id]),
        yourChoice: state.choices[me.id] ?? null,
      }
      : null,
    reveal: state.lastReveal, // public once resolved
    winner: state.winner,
  };
}

export function buildLobbyView({ room, forPlayerId }) {
  const me = room.members[forPlayerId] ?? null;
  const members = Object.values(room.members).map((m) => ({
    id: m.id,
    name: m.name,
    team: m.team,
    connected: m.connected,
    pickCount: (room.picks[m.id] ?? []).length,
    picksReady: (room.picks[m.id] ?? []).every((p) => p.status === 'ready'),
  }));
  const full = isRoomFull(room);
  // Mode rules come from CONFIG, never from the client. The lobby/builder UI
  // reads teamSize and maxPicks from here instead of hardcoding "1v1 = 2 seats".
  const mode = CONFIG.modes[room.mode] ?? { teams: [], teamSize: 1 };
  return {
    kind: 'lobby',
    roomCode: room.code,
    mode: room.mode,
    theme: room.theme,
    hostId: room.hostId,
    phase: room.phase,
    teams: mode.teams,
    teamSize: mode.teamSize,
    capacity: room.capacity,
    maxPicks: CONFIG.maxPicksPerPlayer,
    nameMaxLength: CONFIG.maxNameLength,
    members,
    full,
    you: me
      ? {
        id: me.id,
        name: me.name,
        team: me.team,
        // Only the owner sees their own pick list, and never the promise.
        picks: (room.picks[me.id] ?? []).map((p) => ({ key: p.key, name: p.name, status: p.status, card: p.card ?? null })),
      }
      : null,
  };
}

function isRoomFull(room) {
  return Object.keys(room.members).length >= room.capacity;
}
