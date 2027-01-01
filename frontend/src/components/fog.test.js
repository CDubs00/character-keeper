// Unit tests for stripFog — the pure function that produces the text a
// read-tier PLAYER would receive: fogged ||…|| spans removed entirely, wiki
// links kept as authored. The live server copy is backend/loreAccess.js (wired
// since §4.8); keep both test files in step. If this ever regresses, a fogged
// secret could leak to a player — so the "dropped whole" guarantee is the key
// assertion.

import { stripFog } from './fog';

describe('stripFog', () => {
  test('plain text is unchanged', () => {
    expect(stripFog('Just a normal sentence.')).toBe('Just a normal sentence.');
  });

  test('removes a fogged span entirely (not just the markers)', () => {
    expect(stripFog('The vault is guarded ||by a red dragon||.'))
      .toBe('The vault is guarded .');
  });

  test('drops the fog content whole so its length cannot leak', () => {
    const out = stripFog('Secret: ||xxxxxxxxxxxxxxxxxxxx||done');
    expect(out).toBe('Secret: done');
    expect(out).not.toMatch(/x/);
  });

  test('removes multiple fogged spans', () => {
    expect(stripFog('||a|| middle ||b|| end')).toBe(' middle  end');
  });

  // Links are PRESERVED for players (Wave C, 2026-07-26): an unfogged link is
  // meant to be followed, and canSee gates its target. Mirrors
  // backend/loreAccess_test.js section 7.
  test('keeps an unfogged wiki link as authored', () => {
    expect(stripFog('Ask [[Durnan]] about it.')).toBe('Ask [[Durnan]] about it.');
  });

  test('keeps a piped wiki link as authored', () => {
    expect(stripFog('Domains: [[Life Domain|Light]].')).toBe('Domains: [[Life Domain|Light]].');
  });

  test('handles fog and links together', () => {
    expect(stripFog('[[Durnan]] hides ||the key|| well'))
      .toBe('[[Durnan]] hides  well');
  });

  test('an unmatched || opener stays literal (nothing vanishes mid-type)', () => {
    expect(stripFog('cost is ||50 gold')).toBe('cost is ||50 gold');
  });

  test('empty / non-string input yields an empty string', () => {
    expect(stripFog('')).toBe('');
    expect(stripFog(undefined)).toBe('');
    expect(stripFog(null)).toBe('');
  });
});
