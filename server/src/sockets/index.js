// Socket.IO wiring: transport concerns only (rate limit, connection, dispatch).

import { Server } from 'socket.io';
import { CONFIG } from '../config.js';
import { RateLimiter } from '../utils/rateLimit.js';
import { log } from '../utils/logger.js';
import { registerHandlers } from './handlers.js';

export function createSocketServer(httpServer) {
  const io = new Server(httpServer, {
    cors: { origin: CONFIG.corsOrigin, credentials: false },
    pingInterval: 20_000,
    pingTimeout: 25_000,
    // Keep payloads small: the game never sends anything close to this.
    maxHttpBufferSize: 64 * 1024,
  });

  const limiter = new RateLimiter(CONFIG.rateLimit);

  io.on('connection', (socket) => {
    // socket.data holds the identity binding. It starts empty: a socket has no
    // rights until it creates, joins or rejoins a room.
    socket.data.roomCode = null;
    socket.data.playerId = null;

    // Rate limit every inbound event for this socket. Middleware runs before
    // the handler, so a flood is dropped cheaply.
    socket.use((packet, next) => {
      if (!limiter.allow(socket.id)) {
        socket.emit('errorMessage', { code: 'RATE_LIMITED', message: 'Slow down a little.' });
        return next(new Error('RATE_LIMITED'));
      }
      return next();
    });

    socket.on('disconnect', () => limiter.drop(socket.id));

    registerHandlers(io, socket);
  });

  io.engine.on('connection_error', (err) => {
    log.warn('socket connection error', { code: err?.code ?? 'unknown' });
  });

  return io;
}
