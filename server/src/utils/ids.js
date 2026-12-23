import { randomBytes, randomInt } from 'node:crypto';
import { CONFIG } from '../config.js';

// The session token is the player's identity. It is NOT the socket id:
// sockets drop and reconnect, tokens survive that.
export function newSessionToken() {
  return randomBytes(32).toString('hex');
}

export function newPlayerId() {
  return `p_${randomBytes(6).toString('hex')}`;
}

export function newRoomCode() {
  const { roomCodeAlphabet: alphabet, roomCodeLength: len } = CONFIG;
  let code = '';
  for (let i = 0; i < len; i++) code += alphabet[randomInt(alphabet.length)];
  return code;
}

// Non-cryptographic seed, only used for shuffles (crypto RNG not required).
export function randomSeed() {
  return randomBytes(4).readUInt32BE(0);
}
