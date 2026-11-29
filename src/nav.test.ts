import { describe, expect, it } from 'vitest';
import { compareFolders, listFolder, parseRoute, screenTitle, splitPrefix, urlFor } from './nav';
import type { TreeNode } from './sync/types';

const node = (name: string, over: Partial<TreeNode> = {}): TreeNode => ({
  id: name, name, mimeType: '', parent: 'root', isFolder: false, isMd: name.endsWith('.md'),
  modifiedTime: '', md5Checksum: '', size: 0, path: name, ...over,
});
const folder = (name: string) => node(name, { isFolder: true, isMd: false });

describe('routes', () => {
  it('parses and rebuilds', () => {
    expect(parseRoute('/', '')).toEqual({ kind: 'home' });
    expect(parseRoute('/mappen', '')).toEqual({ kind: 'folder', id: null });
    expect(urlFor({ kind: 'folder', id: null })).toBe('/mappen');
    expect(parseRoute('/recent', '')).toEqual({ kind: 'recent' });
    expect(parseRoute('/veranderd', '')).toEqual({ kind: 'changes' });
    expect(parseRoute('/favorieten', '')).toEqual({ kind: 'favorites' });
    expect(urlFor({ kind: 'favorites' })).toBe('/favorieten');
    expect(urlFor({ kind: 'changes' })).toBe('/veranderd');
    expect(urlFor({ kind: 'search', q: 'ulm & co' })).toBe('/zoeken?q=ulm+%26+co');
    expect(parseRoute('/zoeken', '', '?q=ulm+%26+co')).toEqual({ kind: 'search', q: 'ulm & co' });
    expect(parseRoute('/zoeken', '', '?q=%')).toEqual({ kind: 'search', q: '%' }); // no crash on a broken code
    expect(parseRoute('/f/abc', '')).toEqual({ kind: 'folder', id: 'abc' });
    expect(parseRoute('/n/abc', '#mijn-kop')).toEqual({ kind: 'note', id: 'abc', heading: 'mijn-kop' });
    expect(parseRoute('/sync', '')).toEqual({ kind: 'sync' });
    expect(parseRoute('/onzin/x', '')).toEqual({ kind: 'home' });
    expect(urlFor({ kind: 'note', id: 'a b', heading: 'kop' })).toBe('/n/a%20b#kop');
    expect(parseRoute('/n/a%20b', '#kop')).toEqual({ kind: 'note', id: 'a b', heading: 'kop' });
  });
});

describe('kapotte links (R2-7)', () => {
  it('ongeldige procentcodering geeft geen crash maar een route die niets vindt', () => {
    expect(() => parseRoute('/n/%', '')).not.toThrow();
    expect(parseRoute('/n/%', '')).toEqual({ kind: 'note', id: '%', heading: null });
    expect(parseRoute('/f/%E0%A4%A', '')).toEqual({ kind: 'folder', id: '%E0%A4%A' });
    expect(parseRoute('/n/abc', '#%')).toEqual({ kind: 'note', id: 'abc', heading: null });
  });
});

describe('ordering', () => {
  it('puts 00-03 first, _Inbox after the rest, and hidden tool folders (.claude, .obsidian) last', () => {
    const names = ['.obsidian', '_Inbox', '03 Archive', '.claude', '00 Resources', 'Media', '02 Areas', '01 Projects', '10 Later'];
    const sorted = names.map(folder).sort(compareFolders).map((n) => n.name);
    expect(sorted).toEqual(['00 Resources', '01 Projects', '02 Areas', '03 Archive', '10 Later', 'Media', '_Inbox', '.claude', '.obsidian']);
  });
  it('sorts numbers naturally inside folders (2 before 10)', () => {
    const l = listFolder([node('note 10.md'), node('note 2.md'), node('.DS_Store'), node('plaatje.png'), folder('b'), folder('a')]);
    expect(l.notes.map((n) => n.name)).toEqual(['note 2.md', 'note 10.md']);
    expect(l.folders.map((n) => n.name)).toEqual(['a', 'b']);
    expect(l.others.map((n) => n.name)).toEqual(['plaatje.png']);
  });
  it('splits the numeric prefix', () => {
    expect(splitPrefix('01 Projects')).toEqual({ prefix: '01', label: 'Projects' });
    expect(splitPrefix('_Inbox')).toEqual({ prefix: null, label: '_Inbox' });
  });
});

describe('page titles (R2-13)', () => {
  const root = node('Life OS', { isFolder: true, isMd: false, parent: null });
  it('names each screen', () => {
    expect(screenTitle({ kind: 'folder', id: null }, root, true)).toBe('Life OS – Vault');
    expect(screenTitle({ kind: 'folder', id: 'x' }, folder('02 Areas'), true)).toBe('Areas – Vault');
    expect(screenTitle({ kind: 'note', id: 'x', heading: null }, node('MEMORY.md'), true)).toBe('MEMORY – Vault');
    expect(screenTitle({ kind: 'sync' }, undefined, false)).toBe('Status – Vault');
  });
  it('says when something is missing, and stays plain before the first sync', () => {
    expect(screenTitle({ kind: 'note', id: 'weg', heading: null }, undefined, true)).toBe('Niet gevonden – Vault');
    expect(screenTitle({ kind: 'note', id: 'x', heading: null }, folder('Map'), true)).toBe('Niet gevonden – Vault');
    expect(screenTitle({ kind: 'folder', id: null }, undefined, false)).toBe('Vault');
  });
});
