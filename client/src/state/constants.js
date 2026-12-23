// Display labels for the three arena stats. The stat KEYS come from the server
// (they are part of the card shape); only the human labels live here.
export const STATS = [
  { key: 'power', label: 'Power' },
  { key: 'speed', label: 'Speed' },
  { key: 'brain', label: 'Brain' },
];

export const STAT_LABELS = Object.fromEntries(STATS.map((s) => [s.key, s.label]));

// Used only until the server sends the real theme list.
export const FALLBACK_THEME = { id: 'generic', label: 'Arena Originals', color: '#7c3aed' };
