import { useGame } from './state/gameStore.js';
import { FALLBACK_THEME } from './state/constants.js';
import Home from './screens/Home.jsx';
import Lobby from './screens/Lobby.jsx';
import CardBuilder from './screens/CardBuilder.jsx';
import Match from './screens/Match.jsx';
import Result from './screens/Result.jsx';

// Which screen you see is derived from the server's own phase. There is no
// client-side navigation state to fall out of sync: the server says
// "lobby", "building", "choosing" or "finished" and we render accordingly.
export default function App() {
  const game = useGame();
  const { view } = game;

  let screen;
  if (!view) {
    screen = <Home game={game} />;
  } else if (view.kind === 'lobby') {
    screen = view.phase === 'building' ? <CardBuilder game={game} /> : <Lobby game={game} />;
  } else if (view.phase === 'finished') {
    screen = <Result game={game} />;
  } else {
    screen = <Match game={game} />;
  }

  const themeMeta =
    game.catalog.themes.find((t) => t.id === view?.theme) ?? FALLBACK_THEME;

  return (
    <div className="app" style={{ '--theme-color': themeMeta.color }}>
      {!game.connected ? (
        <div className="banner banner--warn">Connection lost. Trying to reconnect...</div>
      ) : null}

      {game.error ? (
        <div className="banner banner--error" role="alert">
          <span>{game.error.message}</span>
          <button className="banner__close" type="button" onClick={game.clearError}>x</button>
        </div>
      ) : null}

      {screen}
    </div>
  );
}
