// One note, rendered from IndexedDB; re-read on every new data version.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import type { IDBPDatabase } from 'idb';
import { loadContent, loadPrevious, loadSeen } from '../sync/db';
import { changeOf, type LineDiff } from '../seen';
import { buildLinkIndex } from '../sync/links';
import { isGithubId } from '../sync/source';
import type { ContentRecord, TreeNode } from '../sync/types';
import { noteTitle, parseRoute, type Route } from '../nav';
import { renderMarkdown, splitFrontmatter } from '../markdown';
import { StarIcon, fmtDate } from '../ui';
import { Crumbs } from './parts';
import { Backlinks } from '../views';

/* ---------------- note ---------------- */

/** A heading inside the note text. A heading called "Main" must not find the app's own <main>. */
export const headingEl = (id: string) => document.querySelector<HTMLElement>(`.md [id="${CSS.escape(id)}"]`);

/** Scrolls to a heading and, with `focus`, puts keyboard and VoiceOver there too. */
export function goToHeading(id: string, focus = false) {
  const el = headingEl(id);
  if (!el) return;
  el.scrollIntoView({ behavior: scrollBehavior() });
  if (focus) { el.tabIndex = -1; el.focus({ preventScroll: true }); }
}

export interface Heading { id: string; text: string; level: number }

interface NoteProps {
  node: TreeNode; version: number; heading: string | null; db: { current: IDBPDatabase | null }; index: ReturnType<typeof buildLinkIndex>;
  byId: Map<string, TreeNode>; go: (r: Route, replace?: boolean) => void; goBack: (fallback: Route) => void; onRendered: () => void;
  /** true when a repo is linked: then a note says where it comes from */
  github: boolean;
  starred: boolean; onStar: () => void;
  /** On the phone the star sits in the top bar, not above the note. */
  starHere: boolean; update: () => void; busy: boolean;
  /** The section headings of the rendered note, for "Inhoud". */
  onHeadings: (list: Heading[]) => void;
  /** 4B: start of the current visit (fallback baseline), and "Gezien" for this note */
  since: number | undefined; onSeen: () => Promise<void>;
  /** when it was last marked as seen, also from a list beside it */
  seenMark: number | undefined;
}

/** 'smooth' unless the system asks for reduced motion, like the CSS does (R2-15). */
export const scrollBehavior = (): ScrollBehavior => (matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth');

export function NoteView({ node, version, heading, db, index, byId, go, onRendered, github, starred, onStar, starHere, update, busy, onHeadings, since, onSeen, seenMark }: NoteProps) {
  // undefined = loading, null = not downloaded. Re-read on every new data version, so an open note shows
  // the synced text; the date shown is the date of that text, not of the newest tree entry (R2-1).
  const [rec, setRec] = useState<ContentRecord | null | undefined>(undefined);
  const [change, setChange] = useState<LineDiff | null>(null);
  const [seenTick, setSeenTick] = useState(0);
  const [seenSay, setSeenSay] = useState('');
  useEffect(() => {
    let alive = true;
    (async () => {
      const d = db.current;
      const c = d ? await loadContent(d, node.id) : undefined;
      const [s, p] = d && c ? await Promise.all([loadSeen(d, node.id), loadPrevious(d, node.id)]) : [undefined, undefined];
      if (alive) { setRec(c ?? null); setChange(changeOf(c, s, p, since)); }
    })();
    return () => { alive = false; };
  }, [node.id, version, db, since, seenTick, seenMark]);
  const text = rec === undefined ? undefined : rec === null ? null : rec.text;
  const behind = !!rec && (node.md5Checksum ? rec.md5Checksum !== node.md5Checksum : rec.modifiedTime !== node.modifiedTime);

  const parsed = useMemo(() => {
    if (text == null) return null;
    const { front, body } = splitFrontmatter(text);
    const html = renderMarkdown(body, { fromPath: node.path, index });
    return { front, html, hasH1: /^\s*#\s/.test(body) };
  }, [text, node.path, index]);

  const articleRef = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (rec === undefined) return;
    onRendered(); // the heading exists now, so a pending focus can land (R2-12)
    if (!parsed) return;
    if (heading) headingEl(heading)?.scrollIntoView();
    else if (history.state?.y !== undefined && window.scrollY === 0) window.scrollTo(0, history.state.y);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [parsed, heading, rec === undefined]);


  useEffect(() => {
    const found = Array.from(articleRef.current?.querySelectorAll<HTMLElement>('.md h2, .md h3') ?? []);
    onHeadings(found.filter((h) => h.id).map((h) => ({ id: h.id, text: h.textContent ?? '', level: h.tagName === 'H2' ? 2 : 3 })));
    return () => onHeadings([]);
  }, [parsed, onHeadings]);

  function onClick(e: MouseEvent<HTMLElement>) {
    const a = (e.target as HTMLElement).closest('a');
    if (!a) return;
    if (a.classList.contains('broken')) { e.preventDefault(); return; }
    const anchor = a.getAttribute('data-anchor');
    if (anchor !== null) { e.preventDefault(); goToHeading(anchor); return; }
    if (a.hasAttribute('data-nav')) {
      e.preventDefault();
      const u = new URL(a.getAttribute('href')!, location.origin);
      go(parseRoute(u.pathname, u.hash, u.search));
    }
  }

  return (
    <section className="A">
      <Crumbs node={node} byId={byId} go={go} />
      <article className="note" ref={articleRef} onClick={onClick}>
        {/* own title only once we know the note has no H1 of its own, so focus never lands on a heading that disappears */}
        {(parsed ? !parsed.hasH1 : text === null) && <h1>{noteTitle(node)}</h1>}
        <div className="metarow">
          <p className="meta">Gewijzigd {fmtDate(rec?.modifiedTime || node.modifiedTime)}{github ? ` · ${isGithubId(node.id) ? 'GitHub' : 'Drive'}` : ''}</p>
          {starHere && <button className={'star' + (starred ? ' on' : '')} onClick={onStar} aria-pressed={starred} aria-label="Favoriet"><StarIcon on={starred} /></button>}
        </div>
        {change && (
          <details className="changes" open>
            <summary><span>Veranderd sinds je hem zag</span> <span className="count"><span className="plus">+{change.added}</span> <span className="min">−{change.removed}</span><span className="sr"> regels</span></span></summary>
            <div className="difflines">
              {change.lines.map((l, i) => l.kind === 'gap'
                ? <div key={i} className="gap" aria-hidden="true">⋯</div>
                : <div key={i} className={l.kind}><span className="sr">{l.kind === 'add' ? 'Toegevoegd: ' : l.kind === 'del' ? 'Verwijderd: ' : ''}</span>{l.text || ' '}</div>)}
            </div>
            <button className="btn secondary" onClick={async () => { await onSeen(); setSeenTick((t) => t + 1); setSeenSay('Gemarkeerd als gezien.');
              // the block (and the button) goes away: put focus on the note title instead of nowhere
              requestAnimationFrame(() => { const h = document.querySelector<HTMLElement>('main h1'); if (h) { h.tabIndex = -1; h.focus({ preventScroll: true }); } }); }}>Gezien</button>
          </details>
        )}
        <div className="sr" role="status">{seenSay}</div>
        {behind && (
          <div className="behind">
            <p className="sub">Er staat een nieuwere versie in {isGithubId(node.id) ? 'GitHub' : 'Google Drive'} die nog niet is opgehaald.</p>
            <button className="btn" onClick={update} disabled={busy}>{busy ? 'Bezig…' : 'Nu ophalen'}</button>
          </div>
        )}
        {parsed?.front && (
          <details className="fm"><summary><span>Frontmatter</span></summary><pre>{parsed.front}</pre></details>
        )}
        {text === undefined && <p className="sub">Laden…</p>}
        {text === null && <p className="sub">Deze notitie is nog niet gedownload. Werk bij op Thuis (internet en een token nodig).</p>}
        {parsed && <div className="md" dangerouslySetInnerHTML={{ __html: parsed.html }} />}
      </article>
      {rec && <Backlinks id={node.id} version={version} byId={byId} go={go} />}
    </section>
  );
}
