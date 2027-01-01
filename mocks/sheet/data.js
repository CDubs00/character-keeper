// Sample data for the character sheet page mock. The same character, files,
// rolls and macros as the test copy the v1 screenshots were taken from.

export const CHAR = { name: 'Nusug', campaign: null };

// Savage Pathfinder's dice set (the bundle decides which dice show).
export const DICE = ['d4', 'd6', 'd8', 'd10', 'd12'];

export const MACROS = [
  { id: 'm1', name: 'Bow shot', notation: '1d8+1d6' },
  { id: 'm2', name: 'Notice', notation: '1d4+1d6' },
];

// Newest first. source: 'tray' (the dice tray), a macro name, or typed notation.
export const ROLLS = [
  { id: 'r6', dice: { d6: [6] }, modifier: 0, total: 6, source: '', time: '2:46 PM' },
  { id: 'r5', dice: { d6: [5], d8: [1] }, modifier: 0, total: 6, source: '', time: '2:45 PM' },
  { id: 'r4', dice: { d4: [2] }, modifier: 0, total: 2, source: 'tray', time: '2:44 PM' },
  { id: 'r3', dice: { d8: [8, 5] }, modifier: 0, total: 13, source: 'tray', time: '2:44 PM' },
  { id: 'r2', dice: { d20: [14] }, modifier: 2, total: 16, source: 'tray', time: '2:44 PM' },
  { id: 'r1', dice: { d8: [6], d6: [3] }, modifier: 0, total: 6, source: 'tray', time: '2:44 PM' },
];

export const FILES = [
  { key: 'f1', name: 'Salt Road map.jpg', ext: 'jpg', size: 33183, url: '../worlds/coast.jpg' },
  { key: 'f2', name: 'Backstory.md', ext: 'md', size: 119,
    text: '# Backstory\n\nNusug left the deep halls after the **flood**. Owes the Ferryman a favour.\n\n- Sister: Dagna\n- Hates boats\n' },
  { key: 'f3', name: 'Loot.csv', ext: 'csv', size: 63, text: 'Item,Value,Where\nSilver locket,25 gp,Pack\nOld map,?,Belt pouch\n' },
];

// Plain words for file types.
export const KIND = { jpg: 'Image', jpeg: 'Image', png: 'Image', webp: 'Image', gif: 'Image', pdf: 'PDF', md: 'Markdown', txt: 'Text',
  csv: 'CSV', doc: 'Word', docx: 'Word', xls: 'Excel', xlsx: 'Excel' };

// The roll log's notation help (same rows as the app).
export const HELP = [
  ['Keep or drop', [['Keep highest', '2d20kh1+5'], ['Keep lowest', '2d20kl1'], ['Drop lowest', '4d6dl1']]],
  ['Reroll', [['Reroll 1s once', '4d6r1'], ['Reroll 1s until none left', '4d6rr1']]],
  ['Explode', [['Explode on max', '1d6x'], ['Explode once', '5d10xo']]],
  ['Successes', [['Count successes', '5d10cs>=8'], ['Count failures', '5d10cf1']]],
  ['Special', [['Fate dice', '4dF'], ['Roll separately', '1d6x/1d6x']]],
];

export const STATES = [
  ['sheet', 'Sheet'],
  ['dice', 'Dice'],
  ['macros', 'Macros'],
  ['log', 'Roll log'],
  ['files', 'Files'],
  ['viewer', 'File open'],
];
export const V1_ID = { sheet: 'sheet', dice: 'dice', macros: 'macros', log: 'log', files: 'files', viewer: 'viewer' };
