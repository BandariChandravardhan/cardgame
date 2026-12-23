// Central configuration. Everything tunable lives here so the engine,
// timers and sockets never hardcode magic numbers.

import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const envFile = path.resolve(here, '..', '.env');

// Node 22 has a built-in .env loader, so we do not need the dotenv package.
if (existsSync(envFile)) {
  try {
    process.loadEnvFile(envFile);
  } catch (err) {
    console.warn('[config] could not load server/.env:', err.message);
  }
}

const int = (value, fallback) => {
  const n = Number.parseInt(value ?? '', 10);
  return Number.isFinite(n) ? n : fallback;
};

export const CONFIG = Object.freeze({
  port: int(process.env.PORT, 3000),
  corsOrigin: process.env.CORS_ORIGIN ?? 'http://localhost:5173',

  // ---- match shape ----
  rounds: 6, // regulation rounds
  handSize: 5, // cards dealt at match start
  deckSize: 10, // one deck per player
  drawPerRound: 1, // refill 1 card after rounds 1..(rounds-1)
  // Env-overridable so tests do not have to sleep for 30 real seconds.
  turnMs: int(process.env.TURN_MS, 30_000), // pick timer per round
  reconnectMs: int(process.env.RECONNECT_MS, 60_000), // grace period for a disconnected seat

  // ---- card rules ----
  maxPicksPerPlayer: 10,
  maxNameLength: 30,
  maxDescriptionLength: 240,
  stats: ['power', 'speed', 'brain'],
  statMin: 1,
  statMax: 9,
  statTotal: 15, // power + speed + brain must always equal this

  // ---- rooms ----
  maxRooms: 500,
  maxPlayersPerRoom: 4,
  roomCodeLength: 6,
  // No 0/O/1/I to avoid "is that a zero or an O" support tickets.
  roomCodeAlphabet: 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789',

  // ---- abuse limits ----
  rateLimit: { capacity: 25, refillPerSecond: 12 },
  maxChatLength: 200,

  // ---- match modes ----
  // Adding 3v3 later is one line here; the engine reads teamSize/teams.
  modes: {
    '1v1': { label: '1 v 1', teams: ['A', 'B'], teamSize: 1 },
    '2v2': { label: '2 v 2', teams: ['A', 'B'], teamSize: 2 },
  },

  // ---- LLM (descriptions only, optional) ----
  cardGenTimeoutMs: int(process.env.LLM_TIMEOUT_MS, 6000),
  llm: {
    provider: (process.env.LLM_PROVIDER ?? '').trim().toLowerCase(),
    apiKey: (process.env.LLM_API_KEY ?? '').trim(),
    baseUrl: (process.env.LLM_BASE_URL ?? 'https://api.openai.com/v1').trim(),
    model: (process.env.LLM_MODEL ?? 'gpt-4o-mini').trim(),
  },
});
