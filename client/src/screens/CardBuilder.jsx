import { useEffect, useMemo, useState } from 'react';
import Teams from '../components/Teams.jsx';
import Card from '../components/Card.jsx';

// The Card Builder opens when all seats are filled (server phase: "building").
// A player types up to 10 names; the server reserves the slot synchronously and
// then fills in the card. Anything you don't pick is filled with theme defaults
// at startMatch, so you never have to reach 10.
export default function CardBuilder({ game }) {
  const { view, catalog } = game;
  const you = view.you;
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);

  // Ask for the name pool of THIS room's theme.
  useEffect(() => {
    game.fetchCatalog(view.theme);
  }, [game.fetchCatalog, view.theme]);

  const picks = you?.picks ?? [];
  const pickedKeys = useMemo(() => new Set(picks.map((p) => p.key)), [picks]);

  // Only trust names that belong to the theme on screen (the first response can
  // arrive after the second one).
  const suggestions = useMemo(() => {
    if (catalog.theme !== view.theme) return [];
    return catalog.names.filter((n) => !pickedKeys.has(n.toLowerCase()));
  }, [catalog, pickedKeys, view.theme]);

  const isHost = view.hostId === you?.id;
  const everyoneReady = view.members.every((m) => m.picksReady);
  const pending = picks.some((p) => p.status === 'pending');

  async function add(value) {
    const raw = (value ?? name).trim();
    if (!raw) return;
    setBusy(true);
    const res = await game.addCardName(raw);
    setBusy(false);
    if (res.ok) setName('');
  }

  async function remove(cardName) {
    setBusy(true);
    await game.removeCardName(cardName);
    setBusy(false);
  }

  return (
    <main className="screen builder">
      <header className="roomhead">
        <div>
          <span className="muted small">Room {view.roomCode}</span>
          <h2 className="roomhead__title">Build your deck</h2>
        </div>
        <div className="roomhead__meta">
          <span className="chip">{view.mode.toUpperCase()}</span>
          <span className="chip">{view.theme}</span>
        </div>
      </header>

      <section className="panel">
        <h2>Seats</h2>
        <ul className="members">
          {view.members.map((m) => (
            <li key={m.id} className={m.id === you?.id ? 'member member--me' : 'member'}>
              <span className="member__name">{m.name}</span>
              <span className="chip chip--small">Team {m.team}</span>
              <span className="chip chip--small">{m.pickCount} picked</span>
              {m.picksReady ? null : <span className="chip chip--small chip--warn">building</span>}
            </li>
          ))}
        </ul>

        {(view.teamSize ?? 1) > 1 ? <Teams view={view} onChoose={game.chooseTeam} /> : null}
      </section>

      <section className="panel">
        <h2>
          Your picks
          <span className="muted small"> {picks.length}/{view.maxPicks ?? 10}</span>
        </h2>

        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault();
            add();
          }}
        >
          <input
            className="input"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={30}
            placeholder="Type a character name"
            autoComplete="off"
          />
          <button className="btn btn--primary" type="submit" disabled={busy || name.trim().length === 0}>
            Add
          </button>
        </form>

        {picks.length === 0 ? (
          <p className="muted">Nothing picked yet. Theme defaults will fill your 10-card deck.</p>
        ) : (
          <div className="hand">
            {picks.map((pick) => (
              <div key={pick.key} className="pickwrap">
                {pick.card ? (
                  <Card card={pick.card} compact />
                ) : (
                  <div className="card card--compact card--pending">
                    <span className="card__name">{pick.name}</span>
                    <span className="muted small">building...</span>
                  </div>
                )}
                <button
                  className="btn btn--ghost btn--small"
                  type="button"
                  disabled={busy}
                  onClick={() => remove(pick.name)}
                >
                  Remove
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      {suggestions.length > 0 ? (
        <section className="panel">
          <h2>From the {view.theme} pool</h2>
          <div className="suggestions">
            {suggestions.map((s) => (
              <button
                key={s}
                className="chip chip--button"
                type="button"
                disabled={busy}
                onClick={() => add(s)}
              >
                + {s}
              </button>
            ))}
          </div>
        </section>
      ) : null}

      <section className="panel panel--action">
        {isHost ? (
          <>
            <button
              className="btn btn--primary btn--wide"
              type="button"
              disabled={!everyoneReady || pending}
              onClick={game.startMatch}
            >
              {everyoneReady && !pending ? 'Start match' : 'Waiting for cards...'}
            </button>
            <p className="muted small">You are the host. The match starts for everyone.</p>
          </>
        ) : (
          <p className="muted">Waiting for the host to start the match.</p>
        )}
        <button className="btn btn--ghost btn--small" type="button" onClick={game.leaveRoom}>Leave room</button>
      </section>
    </main>
  );
}
