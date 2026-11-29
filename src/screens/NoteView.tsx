// One note, rendered from IndexedDB; re-read on every new data version.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import type { IDBPDatabase } from 'idb';
import { loadContent } from '../sync/db';
import { buildLinkIndex } from '../sync/links';
import type { ContentRecord, TreeNode } from '../sync/types';
import { noteTitle, parseRoute, type Route } from '../nav';
import { renderMarkdown, splitFrontmatter } from '../markdown';
import { StarIcon, fmtDate } from '../ui';
import { Crumbs } from './parts';

/* ---------------- note ---------------- */

interface NoteProps {
  node: TreeNode; version: number; heading: string | null; db: { current: IDBPDatabase | null }; index: ReturnType<typeof buildLinkIndex>;
  byId: Map<string, TreeNode>; go: (r: Route, replace?: boolean) => void; goBack: (fallback: Route) => void; onRendered: () => void;
  starred: boolean; onStar: () => void;
}

/** 'smooth' unless the system asks for reduced motion, like the CSS does (R2-15). */
export const scrollBehavior = (): ScrollBehavior => (matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth');

export function NoteView({ node, version, heading, db, index, byId, go, goBack, onRendered, starred, onStar }: NoteProps) {
  // undefined = loading, null = not downloaded. Re-read on every new data version, so an open note shows
  // the synced text; the date shown is the date of that text, not of the newest tree entry (R2-1).
  const [rec, setRec] = useState<ContentRecord | null | undefined>(undefined);
  useEffect(() => {
    let alive = true;
    (async () => {
      const c = db.current ? await loadContent(db.current, node.id) : undefined;
      if (alive) setRec(c ?? null);
    })();
    return () => { alive = false; };
  }, [node.id, version, db]);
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
    if (heading) document.getElementById(heading)?.scrollIntoView();
    else if (history.state?.y !== undefined && window.scrollY === 0) window.scrollTo(0, history.state.y);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [parsed, heading, rec === undefined]);


  function onClick(e: MouseEvent<HTMLElement>) {
    const a = (e.target as HTMLElement).closest('a');
    if (!a) return;
    if (a.classList.contains('broken')) { e.preventDefault(); return; }
    const anchor = a.getAttribute('data-anchor');
    if (anchor !== null) { e.preventDefault(); document.getElementById(anchor)?.scrollIntoView({ behavior: scrollBehavior() }); return; }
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
          <p className="meta">Gewijzigd {fmtDate(rec?.modifiedTime || node.modifiedTime)}</p>
          <button className={'star' + (starred ? ' on' : '')} onClick={onStar} aria-pressed={starred} aria-label="Favoriet"><StarIcon on={starred} /></button>
        </div>
        {behind && <p className="sub">Er staat een nieuwere versie in Google Drive die nog niet is opgehaald. Tik op Bijwerken.</p>}
        {parsed?.front && (
          <details className="fm"><summary><span>Frontmatter</span></summary><pre>{parsed.front}</pre></details>
        )}
        {text === undefined && <p className="sub">Laden…</p>}
        {text === null && <p className="sub">Deze notitie is nog niet gedownload. Tik op Bijwerken (internet en een token nodig).</p>}
        {parsed && <div className="md" dangerouslySetInnerHTML={{ __html: parsed.html }} />}
      </article>
    </section>
  );
}
