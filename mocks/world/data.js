// Sample data for the world page mock. Same invented world as the test copy
// the v1 screenshots were taken from, so the two sides show the same things.

export const WORLD = {
  name: 'The Sundered Coast',
  landing: `## Welcome to the Sundered Coast

The sea took the old kingdom a hundred years ago. What is left is a **ragged coast** of salt towns, drowned temples and families who remember what they lost.

- Start in [[Saltmere]], the last free port.
- Trouble follows the [[Tideborn]].
- ||The drowned king is not dead. He is waiting.||`,
  systemName: 'Savage Pathfinder',
};

export const CATEGORIES = [
  { id: 'locations', label: 'Locations', icon: 'location' },
  { id: 'planes',    label: 'Planes',    icon: 'plane' },
  { id: 'npcs',      label: 'NPCs',      icon: 'user' },
  { id: 'factions',  label: 'Factions',  icon: 'faction' },
  { id: 'deities',   label: 'Deities',   icon: 'deity' },
  { id: 'events',    label: 'Events',    icon: 'calendar' },
];

// Same names Savage Pathfinder's schema.json declares in sysrefIcons.
const SYS_ICONS = { ancestry: 'ancestry', skill: 'skill', edge: 'edge', hindrance: 'hindrance', gear: 'gear', armor: 'armor',
  weapon: 'swords', power: 'power', domain: 'domain', ability: 'ability', creature: 'bestiary', rule: 'houserule' };

export const SYSTEM_TYPES = [
  ['ancestry', 'Ancestries'], ['skill', 'Skills'], ['edge', 'Edges'], ['hindrance', 'Hindrances'],
  ['gear', 'Gear'], ['armor', 'Armor'], ['weapon', 'Weapons'], ['power', 'Powers'], ['domain', 'Domains'],
  ['ability', 'Special abilities'], ['creature', 'Bestiary'], ['rule', 'House rules'],
].map(([id, label]) => ({ id, label, icon: SYS_ICONS[id] }));

const e = (id, cat, name, subtitle, body, visibility = 'shared', tier = 'lore', extra = {}) =>
  ({ id, cat, name, tier, visibility, fields: { subtitle, body, ...extra } });

export const ENTRIES = [
  e('saltmere', 'locations', 'Saltmere', 'The last free port', "A crowded harbour town built on the bones of a flagship. Ruled by the [[Harbour Council]].\n\n||A smugglers' tunnel runs under the chapel.||"),
  e('chapel', 'locations', 'The Drowned Chapel', 'Half under water at high tide', 'Bells still ring here when no one pulls the rope.'),
  e('greywater', 'locations', 'Greywater Keep', 'Abandoned fortress', 'Nobody goes in. [[Old Maren]] says it is haunted.', 'hidden'),
  e('maren', 'npcs', 'Old Maren', 'Net-mender, knows everyone', 'Tells stories for a cup of rum. ||She was a Tideborn once.||'),
  e('idris', 'npcs', 'Captain Idris Vale', 'Harbour master', 'Strict, fair, and deep in debt to the [[Tideborn]].'),
  e('widow', 'npcs', 'The Pale Widow', 'Leader of the Tideborn', 'Never seen in daylight.', 'hidden'),
  e('tideborn', 'factions', 'Tideborn', 'Cult of the drowned king', 'They wear salt-white masks. See [[The Pale Widow]] and [[Sunken Bell]].'),
  e('council', 'factions', 'Harbour Council', 'Five merchant families', 'Rules [[Saltmere]] by vote and bribe.'),
  e('drowning', 'events', 'The Great Drowning', 'A hundred years ago', 'The night the sea rose.'),
  e('mother', 'deities', 'Mother Tide', 'Goddess of the sea', 'Domains: [[sys:Storm]]'),
  e('ghoul', 'creature', 'Salt Ghoul', '', 'Crusted with salt. Weak to fresh water.', 'shared', 'system', { pace: '6', parry: '6', toughness: '7' }),
  e('sealegs', 'edge', 'Sea Legs', '', 'Ignore penalties for moving on a ship.', 'shared', 'system', { type: 'Background', requirements: 'Novice' }),
];

export const STAT_FIELDS = { creature: [['pace', 'Pace'], ['parry', 'Parry'], ['toughness', 'Toughness']], edge: [['type', 'Type'], ['requirements', 'Requirements']] };

export const CAMPAIGN = {
  id: 'salt-road', name: 'The Salt Road', joinCode: 'V8HKWK',
  premise: '', situation: '', threads: '',
  party: [['Apple tart', 'admin'], ['MyReallyLong CharacterNameIsHere', 'ThisIsAReallyLongUserName']],
};

export const SESSIONS = [
  { id: 's2', number: 2, title: 'Bells at midnight', date: '2026-12-19', visibility: 'hidden', scenes: [], record: '', nextTime: '' },
  { id: 's1', number: 1, title: 'Arrival at Saltmere', date: '2026-12-12', visibility: 'hidden',
    scenes: [{ name: 'The docks', cinematic: 'The party lands in a storm.' }, { name: 'The chapel', cinematic: 'Bells ring at midnight.' }],
    record: '', nextTime: 'Meet Old Maren.' },
];

export const STATES = [
  ['home', 'Home'], ['list', 'Category'], ['entry', 'Entry'], ['edit', 'Editing'],
  ['campaign', 'Campaign'], ['session', 'Session'], ['system', 'Rules entry'], ['search', 'Search'],
];
