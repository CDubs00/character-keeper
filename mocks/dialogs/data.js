// Sample data for the character-list dialogs mock. Invented names only.
export const CHAR = { id: 'throg', name: 'Throg the Mess', status: 'active' };

export const SHEETS = [
  { sheetId: 'dnd5e', name: 'Dungeons & Dragons 5e', version: '2.0.0' },
  { sheetId: 'dnd5e24', name: 'Dungeons & Dragons 5e (2024)', version: '1.1.0' },
  { sheetId: 'risus', name: 'Risus: The Anything RPG', version: '1.1.0' },
  { sheetId: 'sp', name: 'Savage Pathfinder', version: '1.1.0' },
];

export const ASSIGNABLE = [
  { username: 'admin', admin: true },
  { username: 'GMUser', admin: false },
  { username: 'Sam', admin: false },
  { username: 'Test', admin: false },
];

export const WORLDS = [
  { id: 'w1', name: 'The Sundered Coast' },
  { id: 'w2', name: 'Hollowmere' },
];

export const CAMPAIGNS = [
  { id: 'c1', name: 'The Shattered Throne', sheetName: 'Savage Pathfinder', joinCode: 'JQ2YER', worldId: 'w1', status: 'active' },
  { id: 'c2', name: 'Tuesday one-shots', sheetName: null, joinCode: 'K7MP3A', worldId: null, status: 'active' },
  { id: 'c3', name: 'Curse of the Drowned King', sheetName: 'Dungeons & Dragons 5e (2024)', joinCode: 'ZX44QT', worldId: null, status: 'archived' },
];

const inDays = n => new Date(Date.now() + n * 864e5).toISOString();
export const SHARES = [
  { token: 'tok-aaa111', permission: 'view', expiresAt: inDays(3) },
  { token: 'tok-bbb222', permission: 'edit', expiresAt: inDays(28) },
];

export const STATUSES = [
  { value: 'active',   label: 'Active',   desc: 'On the roster, currently playable' },
  { value: 'inactive', label: 'Inactive', desc: 'On hold, no specific ending' },
  { value: 'deceased', label: 'Deceased', desc: 'Died in play' },
  { value: 'retired',  label: 'Retired',  desc: 'Lived to retire' },
  { value: 'shelved',  label: 'Shelved',  desc: 'Created but never played' },
];

export const DIALOGS = [
  ['new', 'New character'], ['appearance', 'Appearance'], ['campaigns', 'Campaigns'],
  ['join', 'Add to campaign'], ['owner', 'Assign ownership'], ['status', 'Archive'], ['share', 'Share'],
];
