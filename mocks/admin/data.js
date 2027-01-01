// Sample data for the Admin window mock — same users/sheets as the
// screenshots in screenshots/Admin Modal - *.png. IPs are documentation
// addresses (192.0.2.0/24), not real ones.

export const ME = 'admin';

export const SETTINGS = { theme: 'tavern', allowExternalLinks: false, allowAttachments: true, allowUserListForTransfer: false };

export const USERS = [
  { username: 'admin', admin: true, gm: true, player: true },
  { username: 'GMUser', admin: false, gm: true, player: true },
  { username: 'Test', admin: false, gm: false, player: true },
  { username: 'ThisIsAReallyLongUserName', admin: false, gm: false, player: true },
];

export const SHEETS = [
  { sheetId: 'a', name: 'Advanced Dungeons & Dragons 2e', version: '1.0.0', folder: 'adnd2e', enabled: false },
  { sheetId: 'b', name: 'Dungeons & Dragons 5e', version: '1.0.0', folder: 'dnd5e', enabled: true },
  { sheetId: 'c', name: 'Dungeons & Dragons 5e (2024)', version: '1.1.0', folder: 'dnd5e24', enabled: true },
  { sheetId: 'd', name: 'Risus: The Anything RPG', version: '1.1.0', folder: 'risus-core', enabled: true },
  { sheetId: 'e', name: 'Savage Pathfinder', version: '1.1.0', folder: 'savage-pathfinder', enabled: true, missing: false },
];

const t = (d, h, m, s) => `2026-06-${d}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
export const LOGINS = [
  { username: 'admin', at: t(29, 13, 32, 54), ip: '192.0.2.10' },
  { username: 'admin', at: t(29, 13, 28, 15), ip: '192.0.2.10' },
  { username: 'admin', at: t(29, 13, 23, 31), ip: '192.0.2.10' },
  { username: 'admin', at: t(29, 13, 15, 58), ip: '192.0.2.10' },
  { username: 'admin', at: t(29, 13, 8, 8), ip: '192.0.2.10' },
  { username: 'GMUser', at: t(28, 20, 4, 11), ip: '192.0.2.44' },
  { username: 'Test', at: t(27, 19, 45, 2), ip: '192.0.2.71' },
  { username: 'admin', at: t(27, 9, 12, 40), ip: '192.0.2.10' },
  { username: 'ThisIsAReallyLongUserName', at: t(26, 21, 30, 19), ip: '192.0.2.93' },
];

export const SHARE_VISITS = [
  { sharedBy: 'admin', character: 'Throg the Mess', at: t(28, 18, 2, 33), ip: '192.0.2.120' },
];

// App themes for the swatch preview (subset of theme.js values).
export const THEME_SWATCHES = {
  tavern: ['#0e0d0b', '#c8922a'], arcane: ['#0b0b12', '#8a6ad0'], verdant: ['#0a0e0b', '#5a9a55'],
  ember: ['#120a08', '#d06038'], frost: ['#080c10', '#4a90c0'], grey: ['#0d0d0e', '#9a9aa4'],
  parchment: ['#1a2028', '#c97b2b'], rose: ['#120a0d', '#c8607a'], cyberpunk: ['#07060d', '#ff2d95'],
  western: ['#171009', '#b0492e'],
};
