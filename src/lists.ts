// Favorites and recent notes (package 4A). Pure functions plus two small IndexedDB helpers.
import type { IDBPDatabase } from 'idb';
import type { TreeNode } from './sync/types';

/* ---------------- favorites ---------------- */

// Stored per Drive id in the meta store, so a favorite follows a rename or move. Logout wipes it with everything else.
export const FAVORITES_KEY = 'favorites';

/** Default before the first star: the root CLAUDE.md and MEMORY.md (not every file with that name, R2). */
export function defaultFavorites(nodes: Iterable<TreeNode>): string[] {
  const list = [...nodes];
  const root = list.find((n) => n.parent === null && n.isFolder);
  if (!root) return [];
  return ['CLAUDE.md', 'MEMORY.md']
    .map((name) => list.find((n) => n.parent === root.id && n.isMd && n.name === name)?.id)
    .filter((id): id is string => !!id);
}

/** Adds the id at the end, or removes it. */
export function toggleFavorite(list: string[], id: string): string[] {
  return list.includes(id) ? list.filter((x) => x !== id) : [...list, id];
}

/** The favorites that still exist as notes on this device, in the stored order. Deleted notes are skipped, not forgotten. */
export function favoriteNotes(list: string[], byId: Map<string, TreeNode>): TreeNode[] {
  return list.map((id) => byId.get(id)).filter((n): n is TreeNode => !!n && n.isMd);
}

/** undefined = never set, so the defaults apply. */
export async function loadFavorites(db: IDBPDatabase): Promise<string[] | undefined> {
  const v = await db.get('meta', FAVORITES_KEY);
  return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : undefined;
}
export const saveFavorites = (db: IDBPDatabase, list: string[]) => db.put('meta', list, FAVORITES_KEY);

/* ---------------- recent ---------------- */

/** Inside a hidden tool folder such as .claude or .obsidian. */
export const isHidden = (n: TreeNode) => n.path.split('/').some((seg) => seg.startsWith('.'));

/** Notes newest first on Drive's modifiedTime, hidden tool folders left out. */
export function recentNotes(nodes: Iterable<TreeNode>, limit = 50): TreeNode[] {
  const out: TreeNode[] = [];
  for (const n of nodes) if (n.isMd && n.modifiedTime && !isHidden(n)) out.push(n);
  out.sort((a, b) => (a.modifiedTime < b.modifiedTime ? 1 : a.modifiedTime > b.modifiedTime ? -1 : a.path.localeCompare(b.path)));
  return out.slice(0, limit);
}
