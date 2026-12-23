import { useState } from 'react';
import Hand from '../components/Hand.jsx';
import Scoreboard from '../components/Scoreboard.jsx';
import Timer from '../components/Timer.jsx';
import Card from '../components/Card.jsx';
import { STAT_LABELS } from '../state/constants.js';

export default function Match({ game }) {
  const { view } = game;
  const you = view.you;
  const [busy, setBusy] = useState(false);

  if (!you) return <p className="muted">You are not seated in this match.</p>;

  // view.reveal holds the most recent public reveal. During round N it belongs
  // to round N-1, so we only show it once it is in the past.
  const lastReveal = view.reveal && view.reveal.round < view.round ? view.reveal : null;
  const yourPlay = you.yourChoice ? you.hand.find((c) => c.id === you.yourChoice) : null;
  const others = Object.values(view.players).filter((p) => p.id !== you.id);
  const waitingOn = others.filter((p) => !p.lockedIn);
  const suddenDeath = view.round > view.regulationRounds;

  async function play(cardId) {
    setBusy(true);
    await game.playCard(cardId);
    setBusy(false);
  }

  return (
    <main className="screen match">
      <header className="match__head">
        <div>
          <h2>
            Round {view.round}
            {suddenDeath ? ' - sudden death' : ` / ${view.regulationRounds}`}
          </h2>
          <p className="muted">
            Arena stat: <strong>{STAT_LABELS[view.arenaStat] ?? view.arenaStat}</strong> - highest
            team total takes the point.
          </p>
        </div>
        <Timer deadline={view.deadline} skew={view.skew} />
      </header>

      <Scoreboard view={view} />

      {lastReveal ? (
        <section className={`reveal${lastReveal.winnerTeam ? '' : ' reveal--tie'}`}>
          <h3>Round {lastReveal.round} reveal - {STAT_LABELS[lastReveal.arenaStat]}</h3>
          <p className="reveal__totals">
            {Object.entries(lastReveal.totals)
              .map(([team, total]) => `Team ${team}: ${total}`)
              .join('   |   ')}
          </p>
          <div className="reveal__plays">
            {lastReveal.plays.map((play_) => (
              <div
                key={play_.playerId}
                className={`reveal__play${play_.team === lastReveal.winnerTeam ? ' reveal__play--win' : ''}`}
              >
                <Card card={play_.card} arenaStat={lastReveal.arenaStat} compact />
                <span className="muted small">
                  {play_.name} (Team {play_.team})
                  {play_.auto ? ' - auto-played' : ''}
                </span>
              </div>
            ))}
          </div>
          <p className="reveal__outcome">
            {lastReveal.winnerTeam
              ? `Team ${lastReveal.winnerTeam} takes the point.`
              : 'Tie - no point awarded.'}
          </p>
        </section>
      ) : null}

      <section className="panel">
        <h2>
          Your hand
          <span className="muted small"> {you.hand.length} card(s)</span>
        </h2>

        {you.lockedIn ? (
          <p className="muted">
            Locked in{yourPlay ? ` with ${yourPlay.name}` : ''}. Waiting for{' '}
            {waitingOn.length > 0 ? waitingOn.map((p) => p.name).join(', ') : 'the reveal'}.
          </p>
        ) : (
          <p className="muted">
            Pick one card. Nobody sees it until everybody has locked in or the timer runs out.
          </p>
        )}

        <Hand
          cards={you.hand}
          arenaStat={view.arenaStat}
          yourChoice={you.yourChoice}
          lockedIn={you.lockedIn || busy}
          onPlay={play}
        />
      </section>

      {others.length > 0 ? (
        <section className="panel">
          <h2>Opponents</h2>
          <div className="members">
            {others.map((p) => (
              <span key={p.id} className="chip">
                {p.name} - team {p.team} - {p.handCount} cards
                {p.lockedIn ? ' - locked in' : ' - thinking'}
                {p.connected ? '' : ' - offline'}
              </span>
            ))}
          </div>
        </section>
      ) : null}
    </main>
  );
}
