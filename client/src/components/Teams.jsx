// Team picker. Only rendered when the mode has more than one seat per team,
// because in 1v1 the teams are already decided by who joined first.
export default function Teams({ view, onChoose, disabled = false }) {
  const you = view.you;
  const teams = view.teams ?? [];
  const size = view.teamSize ?? 1;
  const counts = Object.fromEntries(
    teams.map((team) => [team, view.members.filter((m) => m.team === team).length]),
  );

  return (
    <div className="teams">
      {teams.map((team) => {
        const mine = you?.team === team;
        const full = counts[team] >= size;
        return (
          <button
            key={team}
            type="button"
            className={`team${mine ? ' team--mine' : ''}`}
            disabled={disabled || mine || full}
            onClick={() => onChoose(team)}
          >
            <span className="team__name">Team {team}</span>
            <span className="team__count">
              {counts[team]}/{size}
              {mine ? ' - you' : ''}
            </span>
          </button>
        );
      })}
    </div>
  );
}
