// Sample data for the Worlds list mock. The same invented worlds as the test
// copy the v1 screenshots were taken from.

export const ME = 'admin';

// role: 'owner' for your own worlds, else the access you were given.
export const WORLDS = [
  { id: 'coast', name: 'The Sundered Coast', description: 'A broken shoreline of salt towns and drowned temples.', backdrop: 'coast.jpg', status: 'active', role: 'owner' },
  { id: 'ember', name: 'Emberfall', description: 'A city on a sleeping volcano, where the ash never settles.', backdrop: null, status: 'active', role: 'owner' },
  { id: 'glass', name: 'The Glass Wastes', description: 'An old one-shot desert. Finished.', backdrop: null, status: 'archived', role: 'owner' },
  { id: 'hollow', name: 'Hollowmere', description: "Rowan's marsh country. Bring a lantern.", backdrop: null, status: 'active', role: 'read', owner: 'Rowan' },
];

// Plain words for the access you have in someone else's world. The app today
// has no entry for coGM, so a co-GM sees the raw text "coGM".
export const ROLE_LABEL = { read: 'Can read', propose: 'Can suggest', coGM: 'Co-GM' };

export const STATES = [
  ['list', 'List'],
  ['archived', 'Archived open'],
  ['menu', 'Row menu'],
  ['new', 'New world'],
];
export const V1_ID = { list: 'list', archived: 'archived', menu: 'menu', new: 'new' };
