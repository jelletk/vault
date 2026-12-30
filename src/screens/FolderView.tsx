// A folder: cards on the top level and in short folders, compact rows in long ones.
import { useEffect, useMemo, useState } from 'react';
import type { IDBPDatabase } from 'idb';
import { loadContent } from '../sync/db';
import type { TreeNode } from '../sync/types';
import { isGithubId } from '../sync/source';
import { externalUrl, listFolder, noteTitle, splitPrefix, urlFor, type Route } from '../nav';
import { previewOf } from '../markdown';
import { FolderIcon, Tile, fmtDate } from '../ui';
import { Crumbs } from './parts';

const CARD_LIMIT = 5; // up to this many entries a folder shows cards; more than that gets compact rows (Jelle, 7-11; was 12). The root is always a list (Jelle, 30-12).

/* ---------------- folder ---------------- */

interface FolderProps {
  folder: TreeNode; isRoot: boolean; kids: TreeNode[]; byId: Map<string, TreeNode>; mdCount: Map<string, number>; version: number;
  db: { current: IDBPDatabase | null }; go: (r: Route, replace?: boolean) => void; goBack: (fallback: Route) => void;
}

export function FolderView({ folder, isRoot, kids, byId, mdCount, version, db, go, goBack }: FolderProps) {
  const { folders, notes, others } = useMemo(() => listFolder(kids), [kids]);
  const cards = !isRoot && folders.length + notes.length <= CARD_LIMIT;
  const title = isRoot ? 'Life OS' : splitPrefix(folder.name).label;
  const open = (n: TreeNode) => go(n.isFolder ? { kind: 'folder', id: n.id } : { kind: 'note', id: n.id, heading: null });
  return (
    <section className="A">
      {!isRoot && <Crumbs node={folder} byId={byId} go={go} />}
      <h1>{title}</h1>
      <p className="sub">{folders.length} {folders.length === 1 ? 'map' : 'mappen'} · {notes.length} {notes.length === 1 ? 'notitie' : 'notities'}{others.length ? ` · ${others.length} andere` : ''}</p>
      {cards ? (
        <div>
          {folders.map((f) => <FolderCard key={f.id} f={f} count={mdCount.get(f.id) ?? 0} open={open} />)}
          {notes.map((n) => <NoteCard key={n.id} n={n} version={version} db={db} open={open} />)}
        </div>
      ) : (
        <div className="list">
          {folders.map((f) => (
            <a key={f.id} data-id={f.id} className="crow" href={urlFor({ kind: 'folder', id: f.id })} onClick={(e) => { e.preventDefault(); open(f); }}>
              <span className="ct"><FolderIcon /> {f.name}</span><span className="cm">{mdCount.get(f.id) ?? 0}</span>
            </a>
          ))}
          {notes.map((n) => (
            <a key={n.id} data-id={n.id} data-note="" draggable={false} className="crow" href={urlFor({ kind: 'note', id: n.id, heading: null })} onClick={(e) => { e.preventDefault(); open(n); }}>
              <span className="ct">{noteTitle(n)}</span><span className="cm">{fmtDate(n.modifiedTime)}</span>
            </a>
          ))}
        </div>
      )}
      {others.length > 0 && (
        <details className="others">
          <summary>Andere bestanden ({others.length}) — openen in {others.every((o) => isGithubId(o.id)) ? 'GitHub' : others.some((o) => isGithubId(o.id)) ? 'Drive of GitHub' : 'Drive'}</summary>
          <div className="list">
            {others.map((o) => (
              <a key={o.id} className="crow" href={externalUrl(o.id)} target="_blank" rel="noopener noreferrer">
                <span className="ct">{o.name}</span><span className="cm">{isGithubId(o.id) ? 'GitHub' : 'Drive'} ↗</span>
              </a>
            ))}
          </div>
        </details>
      )}
      {kids.length === 0 && <p className="sub">Lege map.</p>}
    </section>
  );
}

function FolderCard({ f, count, open }: { f: TreeNode; count: number; open: (n: TreeNode) => void }) {
  const { prefix, label } = splitPrefix(f.name);
  return (
    <a className="row" data-id={f.id} href={urlFor({ kind: 'folder', id: f.id })} onClick={(e) => { e.preventDefault(); open(f); }}>
      <Tile prefix={prefix ?? '·'} />
      <div><div className="rt">{label}</div><div className="rm">{count} {count === 1 ? 'notitie' : 'notities'}</div></div>
    </a>
  );
}

function NoteCard({ n, version, db, open }: { n: TreeNode; version: number; db: { current: IDBPDatabase | null }; open: (n: TreeNode) => void }) {
  const [text, setText] = useState('');
  useEffect(() => {
    let alive = true;
    if (db.current) loadContent(db.current, n.id).then((c) => { if (alive) setText(c ? previewOf(c.text) : ''); });
    return () => { alive = false; };
  }, [n.id, version, db]);
  return (
    <a className="row" data-id={n.id} data-note="" draggable={false} href={urlFor({ kind: 'note', id: n.id, heading: null })} onClick={(e) => { e.preventDefault(); open(n); }}>
      <Tile iso={n.modifiedTime} />
      <div><div className="rt">{noteTitle(n)}</div><div className="rm">{fmtDate(n.modifiedTime)}</div>{text && <div className="rx">{text}</div>}</div>
    </a>
  );
}
