// Input hardening for anything a player types.
// Player-supplied text is treated as DATA everywhere: never as instructions
// for the LLM, never as markup on the client (React escapes by default).

import { CONFIG } from '../config.js';

// C0/C1 control characters - strip them, they enable log/terminal tricks.
const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f]/g;
// Letters, digits, spaces and a few harmless punctuation marks.
const ALLOWED_NAME = /^[\p{L}\p{N}][\p{L}\p{N} '\-.()]*$/u;

// Canonical form used for duplicate detection: "  Naruto  " == "naruto".
export function nameKey(name) {
  return String(name).replace(CONTROL_CHARS, ' ').replace(/\s+/g, ' ').trim().toLowerCase().normalize('NFKC');
}

function cleanText(raw) {
  return String(raw).replace(CONTROL_CHARS, ' ').replace(/\s+/g, ' ').trim();
}

export function validateName(raw) {
  if (typeof raw !== 'string') return { ok: false, code: 'INVALID_NAME' };
  const cleaned = cleanText(raw);
  if (cleaned.length === 0) return { ok: false, code: 'EMPTY_NAME' };
  if (cleaned.length > CONFIG.maxNameLength) return { ok: false, code: 'NAME_TOO_LONG' };
  if (!ALLOWED_NAME.test(cleaned)) return { ok: false, code: 'NAME_CHARSET' };
  return { ok: true, name: cleaned, key: nameKey(cleaned) };
}

export function validatePlayerName(raw) {
  if (typeof raw !== 'string') return { ok: false, code: 'INVALID_NAME' };
  const cleaned = cleanText(raw);
  if (cleaned.length === 0) return { ok: false, code: 'EMPTY_NAME' };
  if (cleaned.length > 20) return { ok: false, code: 'NAME_TOO_LONG' };
  if (!ALLOWED_NAME.test(cleaned)) return { ok: false, code: 'NAME_CHARSET' };
  return { ok: true, name: cleaned };
}

export function sanitizeChat(raw) {
  if (typeof raw !== 'string') return '';
  return cleanText(raw).slice(0, CONFIG.maxChatLength);
}

// Descriptions come from the LLM, i.e. from an untrusted source. Always cap
// and clean them before they reach the client.
export function sanitizeDescription(raw) {
  if (typeof raw !== 'string') return '';
  return cleanText(raw).slice(0, CONFIG.maxDescriptionLength);
}
