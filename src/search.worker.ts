// Builds and queries the search index (and the backlinks) off the main thread, so the screen never freezes while ±600 notes are indexed.
// Reads IndexedDB itself and closes the connection right after, so logout can always delete the database.
import { openDB } from 'idb';
import { createIndex, makeDocs, search, snippet, type Part, type SearchIndex } from './search';
import { loadMerged } from './sync/db';
import type { ContentRecord, TreeNode } from './sync/types';
import { buildBacklinks, type Backlink } from './backlinks';
import { buildLinkIndex } from './sync/links';
import { isHidden } from './lists';

export type WorkerIn =
  | { type: 'query'; seq: number; version: number; q: string; limit: number }
  | { type: 'backlinks'; seq: number; version: number; id: string }
  | { type: 'drop' };
export interface WorkerHit { id: string; parts: Part[] }
export type WorkerOut =
  | { type: 'building'; seq: number }
  | { type: 'results'; seq: number; q: string; total: number; hits: WorkerHit[]; buildMs?: number }
  | { type: 'backlinks'; seq: number; id: string; items: Backlink[] }
  | { type: 'error'; seq: number; message: string };

// Everything is per data version: the notes are read once, the search index and the backlinks are built on first use.
interface Data { version: number; nodes: TreeNode[]; texts: Map<string, string>; index?: SearchIndex; plain?: Map<string, string>; links?: Map<string, Backlink[]> }
let data: Data | null = null;
let loading: Promise<Data> | null = null;
let loadingFor = -1;

async function load(version: number): Promise<Data> {
  const db = await openDB('vault');
  let nodes: TreeNode[], content: ContentRecord[];
  try {
    nodes = (await loadMerged(db)).nodes;
    content = await db.getAll('content');
  } finally { db.close(); }
  return { version, nodes, texts: new Map(content.map((c) => [c.id, c.text])) };
}

async function dataFor(version: number): Promise<Data> {
  if (data && data.version === version) return data;
  if (!loading || loadingFor !== version) {
    loadingFor = version;
    loading = load(version).then((d) => (data = d)).finally(() => { if (loadingFor === version) loading = null; });
  }
  return loading;
}

function indexOf(d: Data): number | undefined {
  if (d.index) return undefined;
  const t0 = performance.now();
  const docs = makeDocs(d.nodes, d.texts);
  d.index = createIndex(docs);
  d.plain = new Map(docs.map((x) => [x.id, x.text]));
  return performance.now() - t0;
}

const post = (m: WorkerOut) => (self as unknown as Worker).postMessage(m);

self.onmessage = async (e: MessageEvent<WorkerIn>) => {
  const m = e.data;
  if (m.type === 'drop') { data = null; return; }
  try {
    if (m.type === 'backlinks') {
      const d = await dataFor(m.version);
      d.links ??= buildBacklinks(d.nodes, d.texts, buildLinkIndex(d.nodes), isHidden);
      post({ type: 'backlinks', seq: m.seq, id: m.id, items: d.links.get(m.id) ?? [] });
      return;
    }
    if (!data || data.version !== m.version || !data.index) post({ type: 'building', seq: m.seq });
    const d = await dataFor(m.version);
    const t0 = performance.now();
    const built = indexOf(d);
    const buildMs = built === undefined ? undefined : performance.now() - t0;
    const hits = search(d.index!, m.q);
    post({
      type: 'results', seq: m.seq, q: m.q, total: hits.length, buildMs,
      hits: hits.slice(0, m.limit).map((h) => ({ id: h.id, parts: snippet(d.plain!.get(h.id) ?? '', h.terms) })),
    });
  } catch (err: any) {
    post({ type: 'error', seq: m.seq, message: String(err?.message ?? err) });
  }
};
