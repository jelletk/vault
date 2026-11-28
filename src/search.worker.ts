// Builds and queries the search index off the main thread, so the screen never freezes while ±600 notes are indexed.
// Reads IndexedDB itself and closes the connection right after, so logout can always delete the database.
import { openDB } from 'idb';
import { createIndex, makeDocs, search, snippet, type Part, type SearchIndex } from './search';
import type { ContentRecord, TreeNode } from './sync/types';

export type WorkerIn =
  | { type: 'query'; seq: number; version: number; q: string; limit: number }
  | { type: 'drop' };
export interface WorkerHit { id: string; parts: Part[] }
export type WorkerOut =
  | { type: 'building'; seq: number }
  | { type: 'results'; seq: number; q: string; total: number; hits: WorkerHit[]; buildMs?: number }
  | { type: 'error'; seq: number; message: string };

let built: { version: number; index: SearchIndex; text: Map<string, string> } | null = null;
let building: Promise<void> | null = null;
let buildingFor = -1;

async function build(version: number): Promise<number> {
  const t0 = performance.now();
  const db = await openDB('vault');
  let nodes: TreeNode[], content: ContentRecord[];
  try {
    nodes = await db.getAll('tree');
    content = await db.getAll('content');
  } finally { db.close(); }
  const docs = makeDocs(nodes, new Map(content.map((c) => [c.id, c.text])));
  built = { version, index: createIndex(docs), text: new Map(docs.map((d) => [d.id, d.text])) };
  return performance.now() - t0;
}

const post = (m: WorkerOut) => (self as unknown as Worker).postMessage(m);

self.onmessage = async (e: MessageEvent<WorkerIn>) => {
  const m = e.data;
  if (m.type === 'drop') { built = null; return; }
  try {
    let buildMs: number | undefined;
    if (!built || built.version !== m.version) {
      post({ type: 'building', seq: m.seq });
      if (!building || buildingFor !== m.version) {
        buildingFor = m.version;
        building = build(m.version).then((ms) => { buildMs = ms; });
      }
      await building;
    }
    const b = built!;
    const hits = search(b.index, m.q);
    post({
      type: 'results', seq: m.seq, q: m.q, total: hits.length, buildMs,
      hits: hits.slice(0, m.limit).map((h) => ({ id: h.id, parts: snippet(b.text.get(h.id) ?? '', h.terms) })),
    });
  } catch (err: any) {
    building = null;
    post({ type: 'error', seq: m.seq, message: String(err?.message ?? err) });
  }
};
