// Fase 2: backlinks, the notes that link to a note. Pure functions, no DOM and no markdown-it,
// so the search worker can build them from the same data it already reads.
import { splitFrontmatter } from './frontmatter';
import { resolveCodePath, resolveRelativeLink, resolveWikilink, type LinkIndex } from './sync/links';
import type { TreeNode } from './sync/types';

/** One note that links here: its id, how many links, and the first line with a link, as plain text. */
export interface Backlink { id: string; n: number; line: string }

const WIKI = /!?\[\[([^\[\]\n]+)\]\]/g;
const MDLINK = /!?\[([^\]\n]*)\]\(\s*(<[^>\n]+>|[^)\s]+)(?:\s+"[^"\n]*")?\s*\)/g;

/** A line as readable text: link labels instead of link syntax, no markdown punctuation. */
export function plainLine(line: string, max = 160): string {
  const t = line
    .replace(WIKI, (_m, inner: string) => {
      const [target, ...alias] = inner.split('|');
      return alias.length ? alias.join('|').trim() : target.trim().replace(/^.*\//, '').replace(/#.*/, '').replace(/\.md$/i, '') || target.trim();
    })
    .replace(MDLINK, '$1')
    .replace(/^(\s*(#{1,6}\s+|[-*+]\s+(\[[ xX]\]\s+)?|\d+[.)]\s+|>\s?))+/, '')
    .replace(/\|/g, ' ')
    .replace(/[*_`~]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return t.length > max ? t.slice(0, max - 1).trimEnd() + '…' : t;
}

/**
 * Target note ids per line of one note: wikilinks, markdown links and note paths in backticks. Skips frontmatter, fenced code and inline code,
 * links to the note itself, links to a heading in the same note, and links to non-md files.
 */
export function linksIn(text: string, from: TreeNode, idx: LinkIndex): { id: string; line: string }[] {
  const out: { id: string; line: string }[] = [];
  let fence: string | null = null;
  for (const raw of splitFrontmatter(text).body.split(/\r?\n/)) {
    const f = raw.match(/^\s{0,3}(`{3,}|~{3,})/);
    if (f) { if (!fence) fence = f[1][0]; else if (f[1][0] === fence) fence = null; continue; }
    if (fence) continue;
    const add = (node: TreeNode | null) => {
      if (node && node.isMd && node.id !== from.id) out.push({ id: node.id, line: raw });
    };
    // a path in backticks is how Life OS mostly refers to a note
    for (const m of raw.matchAll(/`([^`\n]+)`/g)) add(resolveCodePath(m[1], from.path, idx));
    const line = raw.replace(/`[^`\n]*`/g, (m) => ' '.repeat(m.length));
    if (!line.includes('[')) continue;
    for (const m of line.matchAll(WIKI)) {
      const inner = m[1];
      if (inner.split('|')[0].trim().startsWith('#')) continue;
      add(resolveWikilink(inner, from.path, idx).node);
    }
    for (const m of line.matchAll(MDLINK)) {
      let href = m[2];
      if (href.startsWith('<')) href = href.slice(1, -1);
      if (href.startsWith('#') || /^[a-z][a-z0-9+.-]*:/i.test(href)) continue;
      add(resolveRelativeLink(href, from.path, idx));
    }
  }
  return out;
}

/** target id -> notes linking to it (each source once), sorted by path. Hidden notes (.claude etc.) are left out. */
export function buildBacklinks(nodes: Iterable<TreeNode>, texts: Map<string, string>, idx: LinkIndex, hidden: (n: TreeNode) => boolean): Map<string, Backlink[]> {
  const sources = [...nodes].filter((n) => n.isMd && !hidden(n)).sort((a, b) => (a.path < b.path ? -1 : 1));
  const map = new Map<string, Backlink[]>();
  for (const from of sources) {
    const t = texts.get(from.id);
    if (!t) continue;
    const per = new Map<string, Backlink>();
    for (const l of linksIn(t, from, idx)) {
      const b = per.get(l.id);
      if (b) b.n++;
      else per.set(l.id, { id: from.id, n: 1, line: plainLine(l.line) });
    }
    for (const [target, b] of per) {
      const list = map.get(target);
      if (list) list.push(b); else map.set(target, [b]);
    }
  }
  return map;
}
