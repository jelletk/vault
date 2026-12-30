// Brings the notes of one GitHub repo to this device. Only reads GitHub.
// The tree lives in the meta store (no database upgrade, so an older Vault still opens the same data);
// texts share the content store with Drive under ids that start with "gh:".
import type { IDBPDatabase } from 'idb';
import { guard, throwIfAborted } from './drive';
import type { Github } from './github';
import { isMdName } from './paths';
import { ghId, isGithubId } from './source';
import { FOLDER_MIME, type ContentRecord, type PreviousRecord, type Progress, type SeenRecord, type TreeNode } from './types';

export const GH_TREE = 'ghTree';
export const GH_HEAD = 'ghHead';
/** Optional file in the repo with the dates from before the move: { "path": { "sha": "...", "date": "..." } }. */
export const DATES_FILE = '.vault-datums.json';

export interface GithubHead { repo: string; sha: string; at: number }
export interface GithubStats { unchanged: boolean; md: number; downloaded: number; removed: number; failed: number; calls: number; durationMs: number }

type OldDates = Record<string, { sha?: string; date?: string }>;

function parseDates(text: string | undefined): OldDates {
  if (!text) return {};
  try { const v = JSON.parse(text); return v && typeof v === 'object' ? v : {}; } catch { return {}; }
}

export async function runGithubSync(gh: Github, db: IDBPDatabase, progress: Progress = () => {}, now: () => number = Date.now, signal?: AbortSignal): Promise<GithubStats> {
  const g = <T,>(p: Promise<T>) => guard(p, signal);
  const t0 = now();
  const head = await g(gh.head());
  const stored = (await g(db.get('meta', GH_HEAD))) as GithubHead | undefined;
  const oldNodes = stored?.repo === gh.repo ? ((await g(db.get('meta', GH_TREE))) as TreeNode[] | undefined) ?? [] : [];
  const content = new Map(((await g(db.getAll('content'))) as ContentRecord[]).filter((c) => isGithubId(c.id)).map((c) => [c.id, c]));
  const stale = (n: TreeNode) => n.isMd && content.get(n.id)?.md5Checksum !== n.md5Checksum;
  const stats = (x: Partial<GithubStats>): GithubStats => ({ unchanged: false, md: 0, downloaded: 0, removed: 0, failed: 0, calls: gh.calls, durationMs: now() - t0, ...x });

  if (stored?.sha === head && oldNodes.length && !oldNodes.some(stale)) {
    await g(db.put('meta', { ...stored, at: now() }, GH_HEAD));
    return stats({ unchanged: true, md: oldNodes.filter((n) => n.isMd).length });
  }

  progress('GitHub: mappen ophalen');
  const entries = (await g(gh.tree(head))).filter((e) => e.type !== 'commit');
  const nodes: TreeNode[] = [{ id: ghId(gh.repo), name: 'Life OS', mimeType: FOLDER_MIME, parent: null, isFolder: true, isMd: false, modifiedTime: '', md5Checksum: '', size: 0, path: '' }];
  for (const e of entries) {
    const cut = e.path.lastIndexOf('/');
    const name = e.path.slice(cut + 1), isFolder = e.type === 'tree';
    nodes.push({
      id: ghId(gh.repo, e.path), name, mimeType: isFolder ? FOLDER_MIME : isMdName(name) ? 'text/markdown' : 'application/octet-stream',
      parent: ghId(gh.repo, cut < 0 ? '' : e.path.slice(0, cut)), isFolder, isMd: !isFolder && isMdName(name),
      modifiedTime: '', md5Checksum: isFolder ? '' : e.sha, size: e.size ?? 0, path: e.path,
    });
  }

  const pending = nodes.filter(stale);
  const datesEntry = entries.find((e) => e.path === DATES_FILE && e.type === 'blob');
  progress(`GitHub: ${pending.length} notities ophalen`);
  const unique = new Map(pending.map((n) => [n.md5Checksum, { sha: n.md5Checksum, size: n.size }]));
  if (datesEntry) unique.set(datesEntry.sha, { sha: datesEntry.sha, size: datesEntry.size ?? 0 });
  const texts = unique.size ? await g(gh.texts([...unique.values()])) : new Map<string, string>();

  // Date per note: unchanged text keeps its date (also after a rename), then the date from before the move, then the last commit.
  const before = parseDates(datesEntry && texts.get(datesEntry.sha));
  const oldById = new Map(oldNodes.map((n) => [n.id, n]));
  const oldBySha = new Map(oldNodes.filter((n) => n.isMd && n.modifiedTime).map((n) => [n.md5Checksum, n]));
  const unknown: TreeNode[] = [];
  for (const n of nodes) {
    if (!n.isMd) continue;
    const same = oldById.get(n.id);
    const b = before[n.path];
    n.modifiedTime = (b?.sha === n.md5Checksum && b.date) || (same?.md5Checksum === n.md5Checksum && same.modifiedTime) || oldBySha.get(n.md5Checksum)?.modifiedTime || '';
    if (!n.modifiedTime) unknown.push(n);
  }
  if (unknown.length) {
    progress(`GitHub: ${unknown.length} datums ophalen`);
    const found = await g(gh.dates(head, unknown.map((n) => n.path)));
    for (const n of unknown) n.modifiedTime = found.get(n.path) ?? '';
  }

  throwIfAborted(signal);
  const at = now();
  let failed = 0;
  const seenIds = new Set((await g(db.getAllKeys('seen'))) as string[]);
  const previousIds = (await g(db.getAllKeys('previous'))) as string[];
  throwIfAborted(signal);
  const tx = db.transaction(['content', 'previous', 'seen', 'meta'], 'readwrite');
  // fetchedAt 0 on the first run: a freshly linked repo is not "changed since your last visit".
  for (const n of pending) {
    const text = texts.get(n.md5Checksum);
    if (text === undefined) { failed++; continue; } // keeps the old text; tried again next time
    const old = content.get(n.id);
    if (old && old.text !== text) {
      tx.objectStore('previous').put({ id: n.id, text: old.text, md5Checksum: old.md5Checksum, modifiedTime: old.modifiedTime, replacedAt: at } satisfies PreviousRecord);
      if (!seenIds.has(n.id)) tx.objectStore('seen').put({ id: n.id, text: old.text, md5Checksum: old.md5Checksum, at: old.fetchedAt } satisfies SeenRecord);
    }
    tx.objectStore('content').put({ id: n.id, text, md5Checksum: n.md5Checksum, modifiedTime: n.modifiedTime, fetchedAt: stored?.repo === gh.repo ? at : 0 } satisfies ContentRecord);
  }
  const keep = new Set(nodes.filter((n) => n.isMd).map((n) => n.id));
  let removed = 0;
  for (const id of content.keys()) if (!keep.has(id)) { tx.objectStore('content').delete(id); removed++; }
  for (const id of previousIds) if (isGithubId(id) && !keep.has(id)) tx.objectStore('previous').delete(id);
  for (const id of seenIds) if (isGithubId(id) && !keep.has(id)) tx.objectStore('seen').delete(id);
  tx.objectStore('meta').put(nodes, GH_TREE);
  tx.objectStore('meta').put({ repo: gh.repo, sha: head, at } satisfies GithubHead, GH_HEAD);
  await tx.done;
  return stats({ md: keep.size, downloaded: pending.length - failed, removed, failed });
}

/** Removes everything that came from GitHub; the Drive notes stay. */
export async function forgetGithub(db: IDBPDatabase): Promise<void> {
  const tx = db.transaction(['content', 'previous', 'seen', 'meta'], 'readwrite');
  for (const s of ['content', 'previous', 'seen'] as const) {
    const store = tx.objectStore(s);
    for (const id of await store.getAllKeys()) if (isGithubId(String(id))) store.delete(id);
  }
  tx.objectStore('meta').delete(GH_TREE);
  tx.objectStore('meta').delete(GH_HEAD);
  await tx.done;
}
