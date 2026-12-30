// Package 4B: changed lines since Jelle last saw a note, and marking notes as seen.
import { diffArrays } from 'diff';
import type { IDBPDatabase } from 'idb';
import type { ContentRecord, PreviousRecord, SeenRecord } from './sync/types';

export interface DiffLine { kind: 'add' | 'del' | 'ctx' | 'gap'; text: string }
export interface LineDiff { added: number; removed: number; lines: DiffLine[] }

const split = (t: string) => t.replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n');

/**
 * Line diff from `before` to `after`: changed lines with `context` unchanged lines around them,
 * and a "gap" marker where unchanged lines are left out. Blank-only changes count but show as an empty line.
 */
export function lineDiff(before: string, after: string, context = 1, maxLines = 200): LineDiff {
  const parts = diffArrays(split(before), split(after));
  let added = 0, removed = 0;
  const flat: { kind: 'add' | 'del' | 'ctx'; text: string }[] = [];
  for (const p of parts) {
    const kind = p.added ? 'add' : p.removed ? 'del' : 'ctx';
    if (kind === 'add') added += p.value.length;
    if (kind === 'del') removed += p.value.length;
    for (const text of p.value) flat.push({ kind, text });
  }
  const keep = new Array(flat.length).fill(false);
  flat.forEach((l, i) => {
    if (l.kind === 'ctx') return;
    for (let k = Math.max(0, i - context); k <= Math.min(flat.length - 1, i + context); k++) keep[k] = true;
  });
  const lines: DiffLine[] = [];
  let skipped = false;
  flat.forEach((l, i) => {
    if (!keep[i]) { skipped = true; return; }
    if (skipped && lines.length) lines.push({ kind: 'gap', text: '' });
    skipped = false;
    lines.push(l);
  });
  if (lines.length > maxLines) { lines.length = maxLines; lines.push({ kind: 'gap', text: '' }); }
  return { added, removed, lines };
}

/**
 * The text to compare against: the last-seen baseline, or, for a change from before 4B existed
 * (no baseline yet), the previous version when it was replaced after `since`.
 */
export function baselineOf(seen: SeenRecord | undefined, prev: PreviousRecord | undefined, since: number | undefined): string | null {
  if (seen) return seen.text;
  if (prev && since !== undefined && prev.replacedAt > since) return prev.text;
  return null;
}

/** null when there is nothing to show: no baseline, or the same text. */
export function changeOf(current: ContentRecord | undefined, seen: SeenRecord | undefined, prev: PreviousRecord | undefined, since: number | undefined): LineDiff | null {
  if (!current) return null;
  const base = baselineOf(seen, prev, since);
  if (base === null || base === current.text) return null;
  return lineDiff(base, current.text);
}

/** The baselines from before a markSeen, so "Herstel" can put them back. */
export type SeenSnapshot = [id: string, before: SeenRecord | undefined][];

/** "Gezien": the current text becomes the baseline. */
export async function markSeen(db: IDBPDatabase, ids: string[], now = Date.now()): Promise<SeenSnapshot> {
  const tx = db.transaction(['content', 'seen'], 'readwrite');
  const before: SeenSnapshot = [];
  for (const id of ids) {
    const c = (await tx.objectStore('content').get(id)) as ContentRecord | undefined;
    if (!c) continue;
    before.push([id, (await tx.objectStore('seen').get(id)) as SeenRecord | undefined]);
    tx.objectStore('seen').put({ id, text: c.text, md5Checksum: c.md5Checksum, at: now } satisfies SeenRecord);
  }
  await tx.done;
  return before;
}

/** Undo of markSeen. */
export async function restoreSeen(db: IDBPDatabase, snapshot: SeenSnapshot): Promise<void> {
  const tx = db.transaction('seen', 'readwrite');
  for (const [id, before] of snapshot) {
    if (before) tx.store.put(before);
    else tx.store.delete(id);
  }
  await tx.done;
}

/** id -> when it was marked seen (or got its baseline). */
export async function loadSeenTimes(db: IDBPDatabase): Promise<Map<string, number>> {
  const m = new Map<string, number>();
  let cur = await db.transaction('seen').store.openCursor();
  while (cur) { m.set(String(cur.key), (cur.value as SeenRecord).at); cur = await cur.continue(); }
  return m;
}

/** Changed-line counts for the cards on Thuis. Reads one note at a time. */
export async function changeCounts(db: IDBPDatabase, ids: string[], since: number | undefined): Promise<Map<string, { added: number; removed: number }>> {
  const out = new Map<string, { added: number; removed: number }>();
  for (const id of ids) {
    const [c, s, p] = await Promise.all([db.get('content', id), db.get('seen', id), db.get('previous', id)]);
    const d = changeOf(c, s, p, since);
    if (d) out.set(id, { added: d.added, removed: d.removed });
  }
  return out;
}
