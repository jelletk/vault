// Package 4C: what Thuis needs besides favorites. Pure functions plus small IndexedDB readers.
import type { IDBPDatabase } from 'idb';
import { toPlain } from './search';
import { isHidden } from './lists';
import type { TreeNode } from './sync/types';

/* ---------------- visits: "sinds je vorige bezoek" ---------------- */

/** Away at least this long = the next opening is a new visit. iOS restarts a PWA often; a quick reopen is the same visit. */
export const VISIT_GAP_MS = 30 * 60_000;

export interface VisitState { lastSeenAt?: number; changesSince?: number }

/**
 * Called when the app opens or comes back to the front. Returns the new state to store.
 * changesSince = when the previous visit ended. Without data yet it stays unset, so the first
 * full download of Life OS is never shown as "changed".
 */
export function nextVisit(s: VisitState, now: number, hasData: boolean): VisitState {
  if (!hasData) return { lastSeenAt: now };
  if (s.changesSince === undefined) return { changesSince: now, lastSeenAt: now };
  if (s.lastSeenAt !== undefined && now - s.lastSeenAt >= VISIT_GAP_MS) return { changesSince: s.lastSeenAt, lastSeenAt: now };
  return { changesSince: s.changesSince, lastSeenAt: now };
}

export async function loadVisit(db: IDBPDatabase): Promise<VisitState> {
  const [lastSeenAt, changesSince] = await Promise.all([db.get('meta', 'lastSeenAt'), db.get('meta', 'changesSince')]);
  return { lastSeenAt: typeof lastSeenAt === 'number' ? lastSeenAt : undefined, changesSince: typeof changesSince === 'number' ? changesSince : undefined };
}
export async function saveVisit(db: IDBPDatabase, s: VisitState): Promise<void> {
  const tx = db.transaction('meta', 'readwrite');
  if (s.lastSeenAt !== undefined) tx.store.put(s.lastSeenAt, 'lastSeenAt');
  if (s.changesSince !== undefined) tx.store.put(s.changesSince, 'changesSince'); else tx.store.delete('changesSince');
  await tx.done;
}

/* ---------------- what changed ---------------- */

export type DayGroup = 'Vandaag' | 'Gisteren' | 'Eerder';
/** Which heading a change falls under on Thuis, by calendar day on this device. */
export function dayGroup(at: number, now = Date.now()): DayGroup {
  const day = new Date(now);
  day.setHours(0, 0, 0, 0);
  if (at >= day.getTime()) return 'Vandaag';
  day.setDate(day.getDate() - 1);
  return at >= day.getTime() ? 'Gisteren' : 'Eerder';
}

export interface Change { node: TreeNode; kind: 'nieuw' | 'gewijzigd'; at: number }

/**
 * Notes whose text a sync brought in after `since`: new notes and new versions of existing ones.
 * fetchedAt is only set when a sync downloads a note, so renames and moves without a text change are not listed.
 */
export function changedNotes(fetchedAt: Map<string, number>, replacedAt: Map<string, number>, byId: Map<string, TreeNode>, since: number | undefined): Change[] {
  if (since === undefined) return [];
  const out: Change[] = [];
  for (const [id, at] of fetchedAt) {
    if (at <= since) continue;
    const node = byId.get(id);
    if (!node || !node.isMd || isHidden(node)) continue;
    const r = replacedAt.get(id);
    out.push({ node, kind: r !== undefined && r > since ? 'gewijzigd' : 'nieuw', at });
  }
  return out.sort((a, b) => b.at - a.at || (a.node.modifiedTime < b.node.modifiedTime ? 1 : a.node.modifiedTime > b.node.modifiedTime ? -1 : 0));
}

/** id -> one number field of every record, read with a cursor so the note texts are not all kept at once. */
async function numbers(db: IDBPDatabase, store: 'content' | 'previous', field: 'fetchedAt' | 'replacedAt'): Promise<Map<string, number>> {
  const m = new Map<string, number>();
  let cur = await db.transaction(store).store.openCursor();
  while (cur) {
    const v = (cur.value as Record<string, unknown>)[field];
    if (typeof v === 'number') m.set(String(cur.key), v);
    cur = await cur.continue();
  }
  return m;
}
export const loadFetchTimes = (db: IDBPDatabase) => numbers(db, 'content', 'fetchedAt');
export const loadReplaceTimes = (db: IDBPDatabase) => numbers(db, 'previous', 'replacedAt');

/* ---------------- Active Projects ---------------- */

export interface Project { name: string; text: string; path: string | null }

/**
 * The list under "## Active Projects" in the root MEMORY.md. Each item "- **Name** — text".
 * `path` is the first Life OS path in backticks (e.g. `01 Projects/2027 Ischgl/`), or null: no guessed links.
 */
export function parseActiveProjects(memory: string): Project[] | null {
  const lines = memory.split(/\r?\n/);
  const start = lines.findIndex((l) => /^##\s+Active Projects\s*$/i.test(l.trim()));
  if (start < 0) return null;
  const out: Project[] = [];
  for (const raw of lines.slice(start + 1)) {
    if (/^#{1,2}\s/.test(raw)) break;
    const m = raw.match(/^\s*[-*+]\s+(.*)$/);
    if (!m) { if (out.length && raw.trim() && /^\s{2,}/.test(raw)) out[out.length - 1].text += ' ' + toPlain(raw); continue; }
    const item = m[1];
    const bold = item.match(/^\*\*(.+?)\*\*\s*(?:[—–:-]\s*)?(.*)$/);
    const name = bold ? bold[1].trim() : toPlain(item).split(/\s[—–-]\s/)[0];
    const rest = bold ? bold[2] : item.slice(item.indexOf(name) + name.length).replace(/^\s*[—–:-]\s*/, '');
    const path = [...rest.matchAll(/`([^`]+)`/g)].map((x) => x[1].trim()).find((p) => /^\d\d [^/]+\/./.test(p)) ?? null;
    out.push({ name: toPlain(name), text: toPlain(rest), path });
  }
  return out;
}

export interface ProjectCard extends Project { folder: TreeNode | null; memory: TreeNode | null }

/** Finds the folder a project points at (a MEMORY.md path means its folder) and that folder's MEMORY.md for the date tile. */
export function resolveProjects(projects: Project[], nodes: Iterable<TreeNode>): ProjectCard[] {
  const byPath = new Map<string, TreeNode>();
  for (const n of nodes) byPath.set(n.path.toLowerCase(), n);
  return projects.map((p) => {
    if (!p.path) return { ...p, folder: null, memory: null };
    const clean = p.path.replace(/\/+$/, '');
    const hit = byPath.get(clean.toLowerCase());
    const folder = hit?.isFolder ? hit : hit?.isMd ? byPath.get(clean.slice(0, clean.lastIndexOf('/')).toLowerCase()) ?? null : null;
    const memory = folder ? byPath.get((folder.path + '/MEMORY.md').toLowerCase()) ?? null : null;
    return { ...p, folder: folder?.isFolder ? folder : null, memory };
  });
}
