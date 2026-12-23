import Card from './Card.jsx';

export default function Hand({ cards, arenaStat, yourChoice, lockedIn, onPlay }) {
  if (!cards || cards.length === 0) {
    return <p className="muted">No cards left.</p>;
  }
  return (
    <div className="hand">
      {cards.map((card) => (
        <Card
          key={card.id}
          card={card}
          arenaStat={arenaStat}
          selected={yourChoice === card.id}
          disabled={lockedIn}
          onClick={() => onPlay(card.id)}
        />
      ))}
    </div>
  );
}
