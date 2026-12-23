// Theme catalogue: a colour + a default name pool per franchise.
// No artwork is used anywhere - cards are pure HTML/CSS, coloured per theme.

export const THEMES = {
  naruto: {
    label: 'Naruto',
    color: '#f97316',
    defaults: [
      'Naruto Uzumaki', 'Sasuke Uchiha', 'Sakura Haruno', 'Kakashi Hatake',
      'Itachi Uchiha', 'Gaara', 'Jiraiya', 'Tsunade', 'Rock Lee',
      'Shikamaru Nara', 'Hinata Hyuga', 'Orochimaru', 'Might Guy', 'Pain',
      'Madara Uchiha', 'Minato Namikaze',
    ],
  },
  marvel: {
    label: 'Marvel',
    color: '#b91c1c',
    defaults: [
      'Iron Man', 'Captain America', 'Thor', 'Hulk', 'Black Widow', 'Hawkeye',
      'Spider-Man', 'Doctor Strange', 'Black Panther', 'Scarlet Witch', 'Loki',
      'Thanos', 'Wolverine', 'Deadpool', 'Storm', 'Magneto',
    ],
  },
  dc: {
    label: 'DC',
    color: '#1d4ed8',
    defaults: [
      'Batman', 'Superman', 'Wonder Woman', 'The Flash', 'Green Lantern',
      'Aquaman', 'Cyborg', 'Joker', 'Harley Quinn', 'Nightwing', 'Shazam',
      'Darkseid', 'Martian Manhunter', 'Supergirl', 'Robin', 'Bane',
    ],
  },
  onepiece: {
    label: 'One Piece',
    color: '#0891b2',
    defaults: [
      'Monkey D. Luffy', 'Roronoa Zoro', 'Nami', 'Usopp', 'Sanji',
      'Tony Tony Chopper', 'Nico Robin', 'Franky', 'Brook', 'Trafalgar Law',
      'Portgas D. Ace', 'Sabo', 'Boa Hancock', 'Blackbeard', 'Shanks',
      'Dracule Mihawk',
    ],
  },
  pokemon: {
    label: 'Pokemon',
    color: '#ca8a04',
    defaults: [
      'Pikachu', 'Charizard', 'Bulbasaur', 'Blastoise', 'Venusaur', 'Mewtwo',
      'Gengar', 'Dragonite', 'Snorlax', 'Lucario', 'Greninja', 'Umbreon',
      'Garchomp', 'Alakazam', 'Machamp', 'Gyarados',
    ],
  },
  generic: {
    label: 'Arena Originals',
    color: '#7c3aed',
    defaults: [
      'Rook', 'Vanguard', 'Warden', 'Ember', 'Mirage', 'Titan', 'Sable',
      'Quill', 'Nova', 'Onyx', 'Echo', 'Drifter', 'Sentinel', 'Vortex',
      'Halcyon', 'Kestrel',
    ],
  },
};

export const DEFAULT_THEME = 'generic';

export function getTheme(id) {
  return THEMES[id] ?? THEMES[DEFAULT_THEME];
}

export function isKnownTheme(id) {
  return Object.prototype.hasOwnProperty.call(THEMES, id);
}

// Name pools, minus names a player already picked.
export function defaultPool(themeId, takenKeys = new Set()) {
  const theme = getTheme(themeId);
  return theme.defaults.filter((n) => !takenKeys.has(n.toLowerCase()));
}
