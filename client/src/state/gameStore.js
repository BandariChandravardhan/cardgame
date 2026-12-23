// The whole client-side "state machine" for one browser tab.
//
// Design rule that makes this project easy to reason about:
//   The server is authoritative. The client stores the LAST PERSONAL VIEW the
//   server sent and renders it. It never computes scores, never decides whose
//   turn it is, never mutates game state. If the UI and the server ever
//   disagree, the server wins and the next event fixes the UI.
//
// That is why there is no Redux/Immer here: one `view` object, replaced
// wholesale on every server event, is enough.

import { useCallback, useEffect, useRef, useState } from 'react';
import { socket, emitAck, loadToken, saveToken, clearToken } from '../net/socket.js';

export function useGame() {
  const [view, setView] = useState(null); // latest personal view from the server
  const [error, setError] = useState(null); // last errorMessage from the server
  const [connected, setConnected] = useState(socket.connected);
  const [catalog, setCatalog] = useState({ themes: [], names: [], theme: null });

  // Every view carries `serverNow`. We store the offset between the server
  // clock and this machine's clock so the countdown is correct even if the
  // player's clock is minutes off. Recalculated on every view because drift
  // and laptop sleep are real.
  const stampView = useCallback((next) => {
    if (!next) return null;
    const skew = typeof next.serverNow === 'number' ? next.serverNow - Date.now() : 0;
    return { ...next, skew };
  }, []);

  const fetchCatalog = useCallback(async (theme) => {
    const res = await emitAck('listCardCatalog', theme ? { theme } : {});
    if (res?.ok) {
      setCatalog({ themes: res.themes ?? [], names: res.catalog ?? [], theme: res.theme ?? null });
    }
  }, []);

  // ---- server -> client ----------------------------------------------------
  useEffect(() => {
    // Every event that carries a full view is handled identically. This is the
    // payoff of the server sending a personal projection: the client does not
    // need to merge deltas, so it cannot get out of sync.
    const onView = (payload) => {
      if (!payload?.view) return;
      setView(stampView(payload.view));
      setError(null); // a successful server event clears the last complaint
    };

    // playerLockedIn intentionally carries NO view: it tells everyone that a
    // seat is locked, but not which card. So we patch our copy of the view.
    // The round check makes a late event from the previous round a no-op.
    const onLockedIn = ({ playerId, round }) => {
      setView((current) => {
        if (!current || current.kind !== 'match') return current;
        if (round !== current.round) return current;
        const player = current.players?.[playerId];
        if (!player || player.lockedIn) return current;
        return {
          ...current,
          players: { ...current.players, [playerId]: { ...player, lockedIn: true } },
        };
      });
    };

    const onError = ({ code, message }) => setError({ code, message });

    // Reconnect = rejoin. The token, not the socket id, reclaims the seat.
    const onConnect = async () => {
      setConnected(true);
      const token = loadToken();
      if (!token) return;
      const res = await emitAck('rejoinRoom', { token });
      if (!res.ok) clearToken(); // the seat is gone (room closed or grace expired)
    };

    const onDisconnect = () => setConnected(false);

    socket.on('roomUpdated', onView);
    socket.on('matchStarted', onView);
    socket.on('roundStarted', onView);
    socket.on('roundRevealed', onView);
    socket.on('matchEnded', onView);
    socket.on('playerLockedIn', onLockedIn);
    socket.on('errorMessage', onError);
    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);

    if (socket.connected) onConnect();

    return () => {
      socket.off('roomUpdated', onView);
      socket.off('matchStarted', onView);
      socket.off('roundStarted', onView);
      socket.off('roundRevealed', onView);
      socket.off('matchEnded', onView);
      socket.off('playerLockedIn', onLockedIn);
      socket.off('errorMessage', onError);
      socket.off('connect', onConnect);
      socket.off('disconnect', onDisconnect);
    };
  }, [stampView]);

  // Theme list + default name pool (static server data, used by Home and the
  // Card Builder).
  useEffect(() => {
    fetchCatalog();
  }, [fetchCatalog]);

  // ---- client -> server ----------------------------------------------------
  // Thin wrappers: every one just forwards the action and lets the server
  // decide. No client-side rules, no optimistic updates.

  const createRoom = useCallback(async (name, mode, theme) => {
    const res = await emitAck('createRoom', { name, mode, theme });
    if (res.ok) saveToken(res.token);
    return res;
  }, []);

  const joinRoom = useCallback(async (roomCode, name) => {
    const res = await emitAck('joinRoom', { roomCode, name });
    if (res.ok) saveToken(res.token);
    return res;
  }, []);

  const chooseTeam = useCallback((team) => emitAck('chooseTeam', { team }), []);
  const addCardName = useCallback((name) => emitAck('addCardName', { name }), []);
  const removeCardName = useCallback((name) => emitAck('removeCardName', { name }), []);
  const startMatch = useCallback(() => emitAck('startMatch', {}), []);
  const playCard = useCallback((cardId) => emitAck('playCard', { cardId }), []);

  const leaveRoom = useCallback(async () => {
    const res = await emitAck('leaveRoom', {});
    clearToken();
    setView(null);
    return res;
  }, []);

  const clearError = useCallback(() => setError(null), []);

  return {
    view,
    error,
    connected,
    catalog,
    fetchCatalog,
    clearError,
    createRoom,
    joinRoom,
    chooseTeam,
    addCardName,
    removeCardName,
    startMatch,
    playCard,
    leaveRoom,
  };
}
