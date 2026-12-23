export default function Result({ game }) {
  const { view } = game;
  const you = view.you;
  const winner = view.winner;

  let headline;
  if (winner === 'draw') headline = 'Draw';
  else if (winner === you?.team) headline = 'Your team wins';
  else headline = `Team ${winner} wins`;

  const lastReveal = view.reveal ?? null;

  return (
    <main className="screen result">
      <h1 className="result__headline">{headline}</h1>
      <p className="muted">
        Final score - Team A {view.scores.A} : Team B {view.scores.B}
        {view.round > view.regulationRounds ? ` (after ${view.round} rounds)` : ''}
      </p>

      {lastReveal ? (
        <section className="panel">
          <h3>Last round</h3>
          <p className="muted small">
            Round {lastReveal.round} - {lastReveal.arenaStat}
          </p>
          <div className="reveal__plays">
            {lastReveal.plays.map((p) => (
              <div key={p.playerId} className="reveal__play">
                <span className="chip chip--small">{p.card.name}</span>
                <span className="muted small">
                  {p.name} - {p.card.power}/{p.card.speed}/{p.card.brain}
                </span>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      <section className="panel">
        <h2>Players</h2>
        <ul className="members">
          {Object.values(view.players).map((p) => (
            <li key={p.id} className={p.id === you?.id ? 'member member--me' : 'member'}>
              <span className="member__name">{p.name}</span>
              <span className="chip chip--small">Team {p.team}</span>
            </li>
          ))}
        </ul>
      </section>

      <button className="btn btn--primary" type="button" onClick={game.leaveRoom}>
        Back to home
      </button>
    </main>
  );
}
