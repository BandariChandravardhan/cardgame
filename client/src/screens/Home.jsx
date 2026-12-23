import { useState } from 'react';
import { FALLBACK_THEME } from '../state/constants.js';

export default function Home({ game }) {
  const themes = game.catalog.themes.length > 0 ? game.catalog.themes : [FALLBACK_THEME];
  const [name, setName] = useState('');
  const [mode, setMode] = useState('1v1');
  const [theme, setTheme] = useState(themes[0].id);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);

  // The server validates everything; we only avoid obviously empty requests.
  async function handleCreate(event) {
    event.preventDefault();
    setBusy(true);
    await game.createRoom(name.trim(), mode, theme);
    setBusy(false);
  }

  async function handleJoin(event) {
    event.preventDefault();
    setBusy(true);
    await game.joinRoom(code.trim().toUpperCase(), name.trim());
    setBusy(false);
  }

  const nameMissing = name.trim().length === 0;

  return (
    <main className="screen home">
      <h1 className="title">
        Arena Clash
        <span className="title__sub">Pick a card. Reveal together. Best total takes the round.</span>
      </h1>

      <label className="field">
        <span className="field__label">Your name</span>
        <input
          className="input"
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={20}
          placeholder="Alice"
          autoComplete="off"
        />
      </label>

      <div className="panels">
        <form className="panel" onSubmit={handleCreate}>
          <h2>Create a room</h2>

          <label className="field">
            <span className="field__label">Mode</span>
            <select className="input" value={mode} onChange={(e) => setMode(e.target.value)}>
              <option value="1v1">1 v 1</option>
              <option value="2v2">2 v 2</option>
            </select>
          </label>

          <label className="field">
            <span className="field__label">Theme</span>
            <select className="input" value={theme} onChange={(e) => setTheme(e.target.value)}>
              {themes.map((t) => (
                <option key={t.id} value={t.id}>{t.label}</option>
              ))}
            </select>
          </label>

          <button className="btn btn--primary" type="submit" disabled={busy || nameMissing}>
            Create room
          </button>
        </form>

        <form className="panel" onSubmit={handleJoin}>
          <h2>Join a room</h2>

          <label className="field">
            <span className="field__label">Room code</span>
            <input
              className="input input--code"
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              maxLength={8}
              placeholder="AB12CD"
              autoComplete="off"
              spellCheck={false}
            />
          </label>

          <button className="btn" type="submit" disabled={busy || nameMissing || code.trim().length === 0}>
            Join room
          </button>
        </form>
      </div>

      <p className="muted small">
        Open a second browser tab to play against yourself: each tab is a separate player.
      </p>
    </main>
  );
}
