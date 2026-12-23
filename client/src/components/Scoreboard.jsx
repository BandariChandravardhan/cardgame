export default function Scoreboard({ view }) {
  const teams = Object.keys(view.scores);
  const players = Object.values(view.players);

  return (
    <div className="scoreboard">
      {teams.map((team) => {
        const mine = players.filter((p) => p.team === team);
        return (
          <div key={team} className="scoreboard__team">
            <div className="scoreboard__head">
              <span className="scoreboard__label">Team {team}</span>
              <span className="scoreboard__points">{view.scores[team]}</span>
            </div>
            <div className="scoreboard__members">
              {mine.map((p) => (
                <span key={p.id} className={`member${p.lockedIn ? ' member--locked' : ''}${p.connected ? '' : ' member--offline'}`}>
                  {p.name}
                  <span className="member__cards">{p.handCount}</span>
                </span>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}
