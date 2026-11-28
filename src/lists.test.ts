import { describe, expect, it } from 'vitest';
import 'fake-indexeddb/auto';
import { defaultFavorites, favoriteNotes, loadFavorites, recentNotes, saveFavorites, toggleFavorite } from './lists';
import { openVault } from './sync/db';
import type { TreeNode } from './sync/types';

const n = (id: string, path: string, over: Partial<TreeNode> = {}): TreeNode => ({
  id, name: path.split('/').pop()!, mimeType: '', parent: path.includes('/') ? 'sub' : 'root', isFolder: false,
  isMd: path.endsWith('.md'), modifiedTime: '2026-11-01T00:00:00Z', md5Checksum: id, size: 0, path, ...over,
});
const root: TreeNode = { ...n('root', ''), name: 'Life OS', parent: null, isFolder: true, isMd: false };

describe('favorieten', () => {
  const nodes = [root, n('c', 'CLAUDE.md'), n('m', 'MEMORY.md'), n('pm', 'Project/MEMORY.md'), n('x', 'Project/Iets.md')];
  it('standaard alleen de root-CLAUDE en root-MEMORY', () => {
    expect(defaultFavorites(nodes)).toEqual(['c', 'm']);
    expect(defaultFavorites([])).toEqual([]);
  });
  it('ster aan en uit, nieuwe achteraan', () => {
    expect(toggleFavorite(['c'], 'x')).toEqual(['c', 'x']);
    expect(toggleFavorite(['c', 'x'], 'c')).toEqual(['x']);
  });
  it('volgt hernoemen (zelfde id) en slaat verwijderde over', () => {
    const renamed = n('x', 'Ander/Nieuwe naam.md');
    const byId = new Map([root, n('c', 'CLAUDE.md'), renamed].map((v) => [v.id, v]));
    expect(favoriteNotes(['c', 'x', 'weg'], byId).map((v) => v.name)).toEqual(['CLAUDE.md', 'Nieuwe naam.md']);
  });
  it('bewaart in IndexedDB; nooit gezet = undefined', async () => {
    const db = await openVault('fav-test');
    expect(await loadFavorites(db)).toBeUndefined();
    await saveFavorites(db, ['c', 'x']);
    expect(await loadFavorites(db)).toEqual(['c', 'x']);
    await saveFavorites(db, []);
    expect(await loadFavorites(db)).toEqual([]); // empty is a choice, not "use the defaults"
    db.close();
  });
});

describe('recent', () => {
  it('nieuwste eerst, zonder mappen, andere bestanden en verborgen mappen', () => {
    const nodes = [
      root,
      n('old', 'a/Oud.md', { modifiedTime: '2026-10-01T00:00:00Z' }),
      n('new', 'a/Nieuw.md', { modifiedTime: '2026-11-27T10:00:00Z' }),
      n('mid', 'Midden.md', { modifiedTime: '2026-11-20T00:00:00Z' }),
      n('pdf', 'a/scan.pdf', { modifiedTime: '2026-11-28T00:00:00Z' }),
      n('hid', '.claude/agent.md', { modifiedTime: '2026-11-28T00:00:00Z' }),
      n('f', 'map', { isFolder: true, isMd: false, modifiedTime: '2026-11-28T00:00:00Z' }),
    ];
    expect(recentNotes(nodes).map((v) => v.id)).toEqual(['new', 'mid', 'old']);
    expect(recentNotes(nodes, 1).map((v) => v.id)).toEqual(['new']);
  });
});
