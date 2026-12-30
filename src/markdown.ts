// Markdown -> safe HTML for notes. markdown-it runs with html:false, so raw HTML in a note is shown as text,
// and every piece of text we add ourselves (file names, link labels) is escaped.
import MarkdownIt from 'markdown-it';
import taskLists from 'markdown-it-task-lists';
import { resolveCodePath, resolveRelativeLink, resolveWikilink, type LinkIndex } from './sync/links';
import { externalUrl } from './nav';

export interface RenderEnv {
  fromPath: string;
  index: LinkIndex;
  /** heading ids already used in this note (for unique anchors) */
  slugs?: Map<string, number>;
}

import { splitFrontmatter } from './frontmatter';
export { splitFrontmatter };

export function slugify(s: string): string {
  return s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/[^\p{L}\p{N}\s-]/gu, '').trim().replace(/\s+/g, '-');
}

const md = new MarkdownIt({ html: false, linkify: true, breaks: false });
md.use(taskLists, { enabled: false, label: false }); // checkboxes are shown, never changed (read-only app)
const esc = md.utils.escapeHtml;

// Task checkboxes get the task text as their accessible name (R2-13); they stay disabled (read-only).
// Runs after the task-list plugin, which put the <input> as the first child of the item's inline token.
md.core.ruler.after('github-task-lists', 'task-names', (state) => {
  for (const tok of state.tokens) {
    const first = tok.type === 'inline' ? tok.children?.[0] : undefined;
    if (!first || first.type !== 'html_inline' || !first.content.startsWith('<input class="task-list-item-checkbox"')) continue;
    const name = tok.children!.slice(1).map((c) => {
      if (c.type === 'text' || c.type === 'code_inline') return c.content;
      if (c.type === 'softbreak' || c.type === 'hardbreak') return ' ';
      if (c.type === 'wikilink') { const [target, ...alias] = c.content.split('|'); return alias.length ? alias.join('|') : target.replace(/^.*\//, '').replace(/#.*/, '').replace(/\.md$/i, ''); }
      return '';
    }).join('').replace(/\s+/g, ' ').trim();
    if (name) first.content = first.content.replace('<input ', `<input aria-label="${esc(name)}" `);
  }
});

// --- [[wikilinks]] as an inline rule ---
md.inline.ruler.before('link', 'wikilink', (state, silent) => {
  const s = state.src, p = state.pos;
  if (s.charCodeAt(p) !== 0x5b || s.charCodeAt(p + 1) !== 0x5b) return false;
  const end = s.indexOf(']]', p + 2);
  if (end < 0) return false;
  const inner = s.slice(p + 2, end);
  if (!inner.trim() || inner.includes('\n') || inner.includes('[')) return false;
  if (!silent) {
    const t = state.push('wikilink', '', 0);
    t.content = inner;
  }
  state.pos = end + 2;
  return true;
});

function noteHref(id: string, heading: string | null): string {
  return `/n/${encodeURIComponent(id)}` + (heading ? '#' + encodeURIComponent(slugify(heading)) : '');
}

md.renderer.rules.wikilink = (tokens, i, _o, env: any) => {
  const inner = tokens[i].content;
  const targetPart = inner.split('|')[0];
  if (targetPart.trim().startsWith('#')) {
    const heading = targetPart.trim().slice(1);
    const label = inner.includes('|') ? inner.split('|').slice(1).join('|').trim() : heading;
    return `<a class="wl" href="#${encodeURIComponent(slugify(heading))}" data-anchor="${esc(slugify(heading))}">${esc(label)}</a>`;
  }
  const t = resolveWikilink(inner, env.fromPath, env.index);
  const shown = t.alias ?? targetPart.trim().replace(/^.*\//, '').replace(/\.md$/i, '');
  const label = t.alias ?? (t.heading ? `${shown} › ${t.heading}` : shown);
  if (!t.node) return `<a class="broken" title="niet gevonden">${esc(label)}</a>`;
  if (t.node.isMd) return `<a class="wl" href="${noteHref(t.node.id, t.heading)}" data-nav="1">${esc(label)}</a>`;
  return `<a class="wl ext" href="${esc(externalUrl(t.node.id))}" target="_blank" rel="noopener noreferrer">${esc(label)}</a>`;
};

// --- normal links: external, anchors, relative paths ---
md.renderer.rules.link_open = (tokens, i, _o, env: any) => {
  const tok = tokens[i];
  const href = String(tok.attrGet('href') ?? '');
  if (/^https?:\/\//i.test(href)) {
    return `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer">`;
  }
  if (/^(mailto|tel):/i.test(href)) return `<a href="${esc(href)}">`;
  if (href.startsWith('#')) {
    let a = href.slice(1);
    try { a = decodeURIComponent(a); } catch { /* keep raw */ }
    return `<a href="${esc(href)}" data-anchor="${esc(slugify(a))}">`;
  }
  const hashAt = href.indexOf('#');
  const frag = hashAt >= 0 ? href.slice(hashAt + 1) : null;
  const node = resolveRelativeLink(href, env.fromPath, env.index);
  if (!node) return `<a class="broken" title="niet gevonden">`;
  if (node.isMd) {
    let heading: string | null = null;
    if (frag) { try { heading = decodeURIComponent(frag); } catch { heading = frag; } }
    return `<a class="wl" href="${noteHref(node.id, heading)}" data-nav="1">`;
  }
  return `<a class="wl ext" href="${esc(externalUrl(node.id))}" target="_blank" rel="noopener noreferrer">`;
};

// A note path in backticks (`02 Areas/Werk/MEMORY.md`) opens that note, unless it already sits inside a link.
md.renderer.rules.code_inline = (tokens, i, _o, env: any) => {
  const code = `<code>${esc(tokens[i].content)}</code>`;
  let depth = 0;
  for (let k = 0; k < i; k++) depth += tokens[k].type === 'link_open' ? 1 : tokens[k].type === 'link_close' ? -1 : 0;
  if (depth > 0 || !env?.index) return code;
  const node = resolveCodePath(tokens[i].content, env.fromPath, env.index);
  return node ? `<a class="wl codelink" href="${noteHref(node.id, null)}" data-nav="1">${code}</a>` : code;
};

// Images are not loaded (no network for them, CSP img-src 'self'): show the alt text instead.
md.renderer.rules.image = (tokens, i) => `<span class="img">${esc(tokens[i].content || 'afbeelding')}</span>`;

// Headings get stable ids for #anchors.
md.renderer.rules.heading_open = (tokens, i, _o, env: any, self) => {
  const text = tokens[i + 1]?.content ?? '';
  const base = slugify(text) || 'kop';
  const seen = (env.slugs ??= new Map());
  const n = seen.get(base) ?? 0;
  seen.set(base, n + 1);
  tokens[i].attrSet('id', n ? `${base}-${n}` : base);
  return self.renderToken(tokens, i, _o);
};

// Tables scroll inside their own card on a phone.
md.renderer.rules.table_open = () => '<div class="tablewrap"><table>';
md.renderer.rules.table_close = () => '</table></div>';

export function renderMarkdown(body: string, env: any): string {
  return md.render(body, { ...env, slugs: new Map() });
}

/** First readable lines of a note, as plain text, for the preview on a card. */
export function previewOf(src: string, max = 180): string {
  const { body } = splitFrontmatter(src);
  const out: string[] = [];
  let inCode = false;
  for (const raw of body.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith('```')) { inCode = !inCode; continue; }
    if (inCode || !line || /^#{1,6}\s/.test(line) || /^[-*_]{3,}$/.test(line) || /^\|/.test(line)) continue;
    out.push(line.replace(/!?\[\[([^\]|]*\|)?([^\]]*)\]\]/g, '$2').replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/^[-*+]\s+(\[[ xX]\]\s+)?/, '').replace(/^>\s?/, '').replace(/[*_`~]/g, ''));
    if (out.join(' ').length >= max) break;
  }
  const text = out.join(' ');
  return text.length > max ? text.slice(0, max - 1).trimEnd() + '…' : text;
}
