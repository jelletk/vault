// Full-text search over all notes (package 4A). Pure functions, no DOM, so they are unit-testable.
// One index per data version (R2-9): App builds it from IndexedDB when Zoeken opens and drops it on a new sync.
import MiniSearch from 'minisearch';
import { splitFrontmatter } from './frontmatter';
import type { TreeNode } from './sync/types';

export interface SearchDoc { id: string; title: string; folder: string; text: string }
export interface Hit { id: string; score: number; terms: string[] }

/** Lowercase without accents, one output char per input char, so positions stay the same ("Münster" -> "munster"). */
export function fold(s: string): string {
  let out = '';
  for (const c of s) {
    const f = c.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase();
    out += f.length === c.length ? f : c.length === 1 ? (f[0] ?? c) : c;
  }
  return out;
}

/** Note text as plain readable text: no frontmatter, no markdown punctuation, one line. */
export function toPlain(src: string): string {
  const { body } = splitFrontmatter(src);
  return body
    .replace(/^\s*```.*$/gm, ' ')
    .replace(/!?\[\[([^\]|]*\|)?([^\]]*)\]\]/g, '$2')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/^\s*[-*+]\s+(\[[ xX]\]\s+)?/gm, '')
    .replace(/^\s*>\s?/gm, '')
    .replace(/^\s*\|?\s*:?-{3,}.*$/gm, ' ')
    .replace(/\|/g, ' ')
    .replace(/[*_`~]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Folder path of a note, e.g. "01 Projects/2027 Ischgl"; empty for notes in the root. */
export const folderOf = (n: TreeNode) => (n.path.includes('/') ? n.path.slice(0, n.path.lastIndexOf('/')) : '');

/** A note that starts with its own title as heading would repeat the title in every fragment. */
function dropTitleHeading(plain: string, title: string): string {
  return fold(plain.slice(0, title.length)) === fold(title) && !isWordChar(plain[title.length]) ? plain.slice(title.length).trimStart() : plain;
}

export function makeDocs(nodes: Iterable<TreeNode>, texts: Map<string, string>): SearchDoc[] {
  const docs: SearchDoc[] = [];
  for (const n of nodes) {
    if (!n.isMd) continue;
    const t = texts.get(n.id);
    const title = n.name.slice(0, -3);
    docs.push({ id: n.id, title, folder: folderOf(n), text: t ? dropTitleHeading(toPlain(t), title) : '' });
  }
  return docs;
}

export type SearchIndex = MiniSearch<SearchDoc>;

export function createIndex(docs: SearchDoc[]): SearchIndex {
  const ms = new MiniSearch<SearchDoc>({
    fields: ['title', 'folder', 'text'],
    storeFields: [],
    processTerm: (t) => fold(t),
    searchOptions: {
      boost: { title: 4, folder: 1.5 },
      prefix: true,
      fuzzy: (term) => (term.length > 4 ? 0.2 : false),
      combineWith: 'AND',
    },
  });
  ms.addAll(docs);
  return ms;
}

export function search(index: SearchIndex, query: string, limit = 200): Hit[] {
  if (!query.trim()) return [];
  return index.search(query).slice(0, limit).map((r) => ({ id: String(r.id), score: r.score, terms: r.terms }));
}

export interface Part { text: string; hit: boolean }

const isWordChar = (c: string | undefined) => !!c && /[\p{L}\p{N}]/u.test(c);

/** Start positions of the terms in `folded`, only at the start of a word. */
function positions(folded: string, terms: string[]): { at: number; len: number }[] {
  const out: { at: number; len: number }[] = [];
  for (const t of terms) {
    if (!t) continue;
    for (let i = folded.indexOf(t); i >= 0; i = folded.indexOf(t, i + 1)) {
      if (!isWordChar(folded[i - 1])) out.push({ at: i, len: t.length });
    }
  }
  return out.sort((a, b) => a.at - b.at || b.len - a.len);
}

/**
 * A short fragment of `text` around the first match, split into plain and highlighted parts.
 * Rendered as React text (never as HTML), so note content cannot inject markup.
 */
export function snippet(text: string, terms: string[], max = 160): Part[] {
  if (!text) return [];
  const folded = fold(text);
  const pos = positions(folded, terms.map(fold));
  let start = 0;
  if (pos.length) {
    start = Math.max(0, pos[0].at - Math.floor(max / 3));
    if (start > 0) { const sp = text.indexOf(' ', start); if (sp >= 0 && sp < pos[0].at) start = sp + 1; }
  }
  let end = Math.min(text.length, start + max);
  if (end < text.length) { const sp = text.lastIndexOf(' ', end); if (sp > start + max / 2) end = sp; }
  const parts: Part[] = [];
  if (start > 0) parts.push({ text: '…', hit: false });
  let cur = start;
  for (const p of pos) {
    if (p.at < cur || p.at >= end) continue;
    if (p.at > cur) parts.push({ text: text.slice(cur, p.at), hit: false });
    const stop = Math.min(end, p.at + p.len);
    parts.push({ text: text.slice(p.at, stop), hit: true });
    cur = stop;
  }
  if (cur < end) parts.push({ text: text.slice(cur, end), hit: false });
  if (end < text.length) parts.push({ text: '…', hit: false });
  return parts;
}
