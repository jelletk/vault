// Drive and GitHub in one folder tree. Pure functions.
import type { TreeNode } from './types';

/** "gh:owner/repo/path"; Drive ids never contain a colon. */
export const ghId = (repo: string, path = '') => 'gh:' + repo + (path ? '/' + path : '');
export const isGithubId = (id: string) => id.startsWith('gh:');

/** Where a file opens outside Vault. */
export function externalUrl(id: string): string {
  if (!isGithubId(id)) return `https://drive.google.com/file/d/${encodeURIComponent(id)}/view`;
  const [owner, repo, ...path] = id.slice(3).split('/');
  return `https://github.com/${[owner, repo, 'blob', 'HEAD', ...path].map(encodeURIComponent).join('/')}`;
}

export const TRIAL_FOLDER = 'Proef GitHub';
/**
 * A trial repo (name ends in "-proef") holds made-up notes under real names, such as MEMORY.md. They get a
 * folder of their own, so they never hide a real note. Only the shown tree changes: ids and stored texts do not.
 */
export function placeTrial(github: TreeNode[]): TreeNode[] {
  const root = github.find((n) => n.parent === null);
  if (!root || !/-proef$/i.test(root.id)) return github;
  const top: TreeNode = { ...root, id: root.id + '/' };
  return [top, ...github.map((n) => n === root
    ? { ...n, name: TRIAL_FOLDER, parent: top.id, path: TRIAL_FOLDER }
    : { ...n, path: TRIAL_FOLDER + '/' + n.path })];
}

export interface Merged {
  nodes: TreeNode[];
  /** Drive id -> GitHub id, for notes that exist in both places. */
  alias: Map<string, string>;
}

// macOS writes "ë" as two characters in file names, GitHub usually as one. Same folder either way.
const key = (path: string) => path.normalize('NFC');

/**
 * Folders with the same path become one folder. When a file exists in both places, GitHub wins and
 * the Drive copy is hidden: after the move GitHub is the source and the old Drive file only a leftover.
 */
export function mergeTrees(drive: TreeNode[], github: TreeNode[]): Merged {
  if (!drive.length || !github.length) return { nodes: drive.length ? drive : github, alias: new Map() };
  const driveFolders = new Map(drive.filter((n) => n.isFolder).map((n) => [key(n.path), n]));
  const driveFiles = new Map<string, TreeNode[]>();
  for (const n of drive) if (!n.isFolder) driveFiles.set(key(n.path), [...(driveFiles.get(key(n.path)) ?? []), n]);
  const folderId = new Map<string, string>();
  for (const n of github) if (n.isFolder) folderId.set(n.id, driveFolders.get(key(n.path))?.id ?? n.id);

  const alias = new Map<string, string>();
  const extra: TreeNode[] = [];
  for (const n of github) {
    if (n.isFolder && driveFolders.has(key(n.path))) continue;
    if (!n.isFolder) for (const d of driveFiles.get(key(n.path)) ?? []) alias.set(d.id, n.id);
    extra.push({ ...n, parent: n.parent && (folderId.get(n.parent) ?? n.parent) });
  }
  return { nodes: [...drive.filter((n) => !alias.has(n.id)), ...extra], alias };
}

/**
 * Favorites survive the move in both directions: a Drive favorite follows its note to GitHub, and a
 * GitHub favorite falls back to the Drive note with the same path when GitHub is disconnected.
 */
export function followFavorites(ids: string[], { nodes, alias }: Merged): string[] {
  const known = new Set(nodes.map((n) => n.id));
  const byPath = new Map(nodes.filter((n) => n.isMd).map((n) => [key(n.path), n.id]));
  const out = ids.map((id) => {
    if (alias.has(id)) return alias.get(id)!;
    if (known.has(id) || !isGithubId(id)) return id;
    return byPath.get(key(id.slice(3).split('/').slice(2).join('/'))) ?? id;
  });
  return [...new Set(out)];
}
