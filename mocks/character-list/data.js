// Mock data for the Character List mock. Same records as
// screenshots/Desktop - Character List.png, so v1 and v2 show the same list.
// Throg has an active share link so the "shared" state is visible.

export const ME = { username: 'admin', admin: true, gm: true };

export const CAMPAIGNS = [
  { id: 'c1', name: 'Test', joinCode: 'HMZPUE', status: 'active' },
];

export const CHARACTERS = [
  { id: 'a', name: 'Throg the Mess', sheetName: 'Dungeons & Dragons 5e', owner: 'admin',
    updatedAt: '2026-06-21', status: 'active', hasActiveShare: true },
  { id: 'b', name: 'Mag Pie', sheetName: 'Savage Pathfinder', owner: 'admin',
    updatedAt: '2026-06-18', status: 'active' },
  { id: 'c', name: 'MyReallyLong CharacterNameIsHere', sheetName: 'Savage Pathfinder',
    owner: 'ThisIsAReallyLongUserName', updatedAt: '2026-06-15', status: 'active',
    campaignId: 'c1', campaignName: 'Test' },
  { id: 'd', name: 'Apple pie', sheetName: 'Savage Pathfinder', owner: 'admin',
    updatedAt: '2026-06-15', status: 'active', campaignId: 'c1', campaignName: 'Test' },
  { id: 'e', name: 'Nusug', sheetName: 'Savage Pathfinder', owner: 'admin',
    updatedAt: '2026-06-17', status: 'deceased' },
];

export const VERSION = '1.0.1';

export const isActive = (s) => !s || s === 'active';

// Same grouping rules as CharacterList.jsx: characters in a campaign this user
// owns go under that campaign; everything else active is "mine"; inactive
// characters that aren't in a campaign group go under Inactive.
export function groups() {
  const camp = CAMPAIGNS.map(c => ({ ...c, characters: CHARACTERS.filter(x => x.campaignId === c.id) }));
  const shown = new Set(camp.map(c => c.id));
  const loose = CHARACTERS.filter(c => !c.campaignId || !shown.has(c.campaignId));
  return {
    mine: loose.filter(c => isActive(c.status)),
    campaigns: camp,
    inactive: loose.filter(c => !isActive(c.status)),
  };
}
