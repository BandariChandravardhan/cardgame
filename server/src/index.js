import http from 'node:http';
import path from 'node:path';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { CONFIG } from './config.js';
import { createSocketServer } from './sockets/index.js';
import { roomCount } from './rooms/roomManager.js';
import { timers } from './game/timers.js';
import { log } from './utils/logger.js';

const here = path.dirname(fileURLToPath(import.meta.url));

const app = express();
app.disable('x-powered-by');

// Tiny JSON surface: the game itself runs over Socket.IO.
app.use(express.json({ limit: '8kb' }));

app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    rooms: roomCount(),
    uptimeSeconds: Math.round(process.uptime()),
  });
});

// Unknown /api/* paths must be a JSON 404, never the SPA's index.html with 200.
// This has to be registered BEFORE the SPA catch-all below, because
// app.get('*') matches everything and would otherwise answer 200 HTML.
app.use('/api', (req, res) => {
  res.status(404).json({ ok: false, error: 'NOT_FOUND' });
});

// Serve the built React client when it exists (production / cloud hosting).
const clientDist = path.resolve(here, '..', '..', 'client', 'dist');
if (existsSync(clientDist)) {
  app.use(express.static(clientDist));
  app.get('*', (req, res) => res.sendFile(path.join(clientDist, 'index.html')));
}

// Central error handler: never leak stack traces to the client.
app.use((err, req, res, next) => {
  log.error('http error', { reason: err?.message });
  if (res.headersSent) return next(err);
  res.status(500).json({ ok: false, error: 'internal' });
});

const server = http.createServer(app);
const io = createSocketServer(server);

server.listen(CONFIG.port, () => {
  log.info('server listening', {
    port: CONFIG.port,
    modes: Object.keys(CONFIG.modes),
    llm: CONFIG.llm.provider ? CONFIG.llm.provider : 'disabled (deterministic descriptions)',
  });
});

// Clean shutdown: stop timers so no callback fires after teardown.
function shutdown(signal) {
  log.info('shutting down', { signal });
  timers.clearAll();
  io.close(() => server.close(() => process.exit(0)));
  setTimeout(() => process.exit(0), 3000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
