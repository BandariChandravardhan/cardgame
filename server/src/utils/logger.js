// Structured logging with a hard rule: never log secrets.
// Tokens and API keys must not end up in a log file or a crash report.

const SECRET_KEYS = new Set(['token', 'sessionToken', 'apiKey', 'authorization', 'password']);

function safe(value, depth = 0) {
  if (value === null || typeof value !== 'object') return value;
  if (depth > 3) return '[deep]';
  if (Array.isArray(value)) return value.map((v) => safe(v, depth + 1));
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    out[k] = SECRET_KEYS.has(k) ? '[redacted]' : safe(v, depth + 1);
  }
  return out;
}

function emit(level, message, fields) {
  const line = { ts: new Date().toISOString(), level, message };
  if (fields !== undefined) Object.assign(line, safe(fields));
  const text = JSON.stringify(line);
  if (level === 'error') console.error(text);
  else if (level === 'warn') console.warn(text);
  else console.log(text);
}

export const log = {
  info: (message, fields) => emit('info', message, fields),
  warn: (message, fields) => emit('warn', message, fields),
  error: (message, fields) => emit('error', message, fields),
};
