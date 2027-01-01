// Sample data for the World settings mock. The same invented world as the
// world page mock and the test copy the v1 screenshots were taken from.

export const WORLD = {
  name: 'The Sundered Coast',
  description: 'A broken shoreline of salt towns and drowned temples.',
  systemId: 'savage-pathfinder',
  backdrop: null,
};

export const SYSTEMS = [
  { id: 'savage-pathfinder', name: 'Savage Pathfinder', types: 12 },
  { id: 'dnd5e-2024', name: 'D&D 5e 2024', types: 14 },
  { id: 'risus', name: 'Risus', types: 3 },
];

// Tiers, lowest first. Plain-words labels for the menu.
export const TIERS = [
  { id: 'read',    label: 'Can read',    hint: 'Sees shared entries. GM-only text is removed.' },
  { id: 'propose', label: 'Can suggest', hint: 'Can read, and can suggest edits for you to approve.' },
  { id: 'coGM',    label: 'Co-GM',       hint: 'Sees everything, GM-only text included, and can edit.' },
];

export const MEMBERS = [
  { userId: 'Rowan', tier: 'coGM', characters: [] },
  { userId: 'Sam', tier: 'propose', characters: [{ id: 'brin', name: 'Brin Saltwhistle', campaignId: 'salt-road', campaignName: 'The Salt Road' }] },
  { userId: 'ThisIsAReallyLongUserName', tier: 'read', characters: [{ id: 'long', name: 'MyReallyLong CharacterNameIsHere', campaignId: 'salt-road', campaignName: 'The Salt Road' }] },
];

export const CAMPAIGNS = [
  { id: 'salt-road', name: 'The Salt Road', joinCode: 'V8HKWK', players: 3, characters: 3, status: 'active', lastPlayed: '2026-12-19' },
];

export const CATEGORIES = [
  { id: 'locations', baseLabel: 'Locations', label: '', hidden: false, icon: 'location', count: 3 },
  { id: 'planes',    baseLabel: 'Planes',    label: '', hidden: false, icon: 'plane', count: 0 },
  { id: 'npcs',      baseLabel: 'NPCs',      label: '', hidden: false, icon: 'user', count: 3 },
  { id: 'factions',  baseLabel: 'Factions',  label: '', hidden: false, icon: 'faction', count: 2 },
  { id: 'deities',   baseLabel: 'Deities',   label: '', hidden: false, icon: 'deity', count: 1 },
  { id: 'events',    baseLabel: 'Events',    label: '', hidden: false, icon: 'calendar', count: 1 },
];

export const CALENDAR = {
  source: 'builtin', hidden: false,
  name: 'Common reckoning',
  epoch: { year: 1, era: 'ce' },
  eras: [{ id: 'ce', label: 'Common Era', abbr: 'CE' }],
  months: [
    { name: 'Deepwinter', days: 30 }, { name: 'Thawing', days: 30 }, { name: 'Seedtime', days: 30 },
    { name: 'Blooming', days: 30 }, { name: 'Highsun', days: 30 }, { name: 'Sunpeak', days: 30 },
    { name: 'Midyear', days: 5, intercalary: true }, { name: 'Harvesting', days: 30 }, { name: 'Fading', days: 30 },
    { name: 'Firstfrost', days: 30 }, { name: 'Longnight', days: 30 }, { name: 'Starfall', days: 30 }, { name: 'Yearsend', days: 30 },
  ],
  weekdays: ['Sunsday', 'Moonsday', 'Toilsday', 'Waterday', 'Thundsday', 'Fireday', 'Starday', 'Stoneday', 'Windsday', 'Restday'],
  yearNames: null,
};

export const SHARES = [
  { token: 'vKb4sAaf8WIDJdTExKGEXGoDTRzwUUf7', expiresAt: '2027-01-08', createdAt: '2027-01-01' },
];

export const SUGGESTIONS = [
  {
    id: 'p1', entryName: 'Saltmere', category: 'Locations', proposedBy: 'Sam', proposedAt: '2026-12-28',
    note: 'We learned about the fish market last session.',
    fields: [
      { key: 'subtitle', label: 'Subtitle', now: 'The last free port', suggested: 'The last free port' },
      { key: 'body', label: 'Description',
        now: "A crowded harbour town built on the bones of a flagship. Ruled by the [[Harbour Council]].\n\n||A smugglers' tunnel runs under the chapel.||",
        suggested: 'A crowded harbour town built on the bones of a flagship. Ruled by the [[Harbour Council]].\n\nThe fish market opens before dawn; the best gossip is there.' },
    ],
  },
];

// Links that point nowhere. ns 'sys' = rules not written yet; null = a lore typo.
export const LINKS = [
  { ns: 'sys', name: 'Storm', refs: ['Mother Tide', 'Tideborn'] },
  { ns: 'sys', name: 'Swim', refs: ['Old Maren'] },
  { ns: null, name: 'Sunken Bell', refs: ['Tideborn'] },
];

export const SECTIONS = [
  ['general', 'General'], ['members', 'Members'], ['campaigns', 'Campaigns'], ['share', 'Share links'],
  ['categories', 'Categories'], ['calendar', 'Calendar'], ['suggestions', 'Suggestions'], ['links', 'Links to fix'],
];
// v1's section ids for the same screens (v1/desk-<id>.png).
export const V1_ID = { general: 'general', members: 'access', campaigns: 'campaigns', share: 'share', categories: 'categories', calendar: 'calendar', suggestions: 'proposals', links: 'links' };
