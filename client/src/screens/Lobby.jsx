import Teams from '../components/Teams.jsx';

// Shown while the room still has empty seats. The screen you see is chosen by
// the SERVER's phase field, not by local state - so if someone leaves and the
// room is no longer full, the server flips the phase and everybody falls back
// to this screen automatically.
export default function Lobby({ game }) {
  const { view } = game;
  const you = view.you;
  const theme = game.catalog.themes.find((t) => t.id === view.theme);

  async function copyCode() {
    try {
      await navigator.clipboard.writeText(view.roomCode);
    } catch {
      /* clipboard blocked: the code is on screen anyway */
    }
  }

  return (
    <main className="screen lobby">
      <header className="roomhead">
        <div>
          <span className="muted small">Room code</span>
          <div className="roomcode">
            <strong>{view.roomCode}</strong>
            <button className="btn btn--ghost btn--small" type="button" onClick={copyCode}>Copy</button>
          </div>
        </div>
        <div className="roomhead__meta">
          <span className="chip">{view.mode.toUpperCase()}</span>
          <span className="chip">{theme?.label ?? view.theme}</span>
        </div>
      </header>

      <section className="panel">
        <h2>Players ({view.members.length})</h2>
        <ul className="members">
          {view.members.map((m) => (
            <li key={m.id} className={m.id === you?.id ? 'member member--me' : 'member'}>
              <span className="member__name">{m.name}</span>
              <span className="chip chip--small">Team {m.team}</span>
              {m.id === view.hostId ? <span className="chip chip--small">host</span> : null}
              {m.connected ? null : <span className="chip chip--small chip--warn">offline</span>}
            </li>
          ))}
        </ul>

        {(view.teamSize ?? 1) > 1 ? (
          <>
            <h3>Choose your team</h3>
            <Teams view={view} onChoose={game.chooseTeam} />
          </>
        ) : null}

        <p className="muted">
          Waiting for {view.capacity - view.members.length} more player(s). When the seats are full
          you move to the card builder.
        </p>

        <button className="btn btn--ghost" type="button" onClick={game.leaveRoom}>Leave room</button>
      </section>
    </main>
  );
}
