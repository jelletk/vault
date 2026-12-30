// Package 4A screens: Thuis (favorites + recent for now; 4C adds changes and Active Projects), Recent, Zoeken, and the tab bar.
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type MouseEvent, type ReactNode } from 'react';
import { dayGroup, type Change, type DayGroup, type ProjectCard } from './home';
import type { TreeNode } from './sync/types';
import { noteTitle, urlFor, type Route, type Tab } from './nav';
import { folderOf } from './search';
import type { WorkerIn, WorkerOut, WorkerHit } from './search.worker';
import type { Backlink } from './backlinks';
import { Chevron, FolderIcon, HomeIcon, SearchIcon, StarIcon, Tile, fmtDate } from './ui';

type Go = (r: Route, replace?: boolean) => void;

const PAGE = 30;

/** "01 Projects/2027 Ischgl" -> "01 Projects › 2027 Ischgl"; the root shows as "Life OS". */
export const whereOf = (n: TreeNode) => folderOf(n).split('/').filter(Boolean).join(' › ') || 'Life OS';

function noteLink(n: TreeNode, go: Go, className: string, children: ReactNode) {
  const r: Route = { kind: 'note', id: n.id, heading: null };
  return (
    <a key={n.id} data-id={n.id} data-note="" draggable={false} className={className} href={urlFor(r)} onClick={(e) => { e.preventDefault(); go(r); }}>{children}</a>
  );
}

/** Compact row: title with its folder below, date on the right. */
export function NoteRow({ n, go }: { n: TreeNode; go: Go }) {
  return noteLink(n, go, 'crow', <>
    <span className="ct">{noteTitle(n)}<small className="cf">{whereOf(n)}</small></span>
    <span className="cm">{fmtDate(n.modifiedTime)}</span>
  </>);
}

/* ---------------- Thuis ---------------- */

const HOME_CHANGES = 6;
const fmtTime = (ms: number) => {
  const d = new Date(ms), today = new Date();
  const same = d.toDateString() === today.toDateString();
  return same ? 'vandaag ' + d.toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit' }) : fmtDate(d.toISOString());
};

/** A note with an older text to compare against is changed, whatever the sync recorded. */
const label = (c: Change, n?: { added: number; removed: number }) => (n || c.kind === 'gewijzigd' ? 'Gewijzigd' : 'Nieuw');

function Counts({ n }: { n?: { added: number; removed: number } }) {
  if (!n) return null;
  return <span className="count"><span className="plus">+{n.added}</span> <span className="min">−{n.removed}</span><span className="sr"> regels</span></span>;
}

/** A changed note on Thuis: title, what kind of change and in which folder. */
function ChangeRow({ c, go, n }: { c: Change; go: Go; n?: { added: number; removed: number } }) {
  return noteLink(c.node, go, 'crow row2', <>
    <span className="ct">{noteTitle(c.node)}<small className="cf"><span className="badge">{label(c, n)}</span> <Counts n={n} /> · {folderOf(c.node).split('/').filter(Boolean).pop() ?? 'Life OS'}</small></span>
    <Chevron />
  </>);
}

function ProjectCardView({ p, go }: { p: ProjectCard; go: Go }) {
  const body = <>
    {p.memory ? <Tile iso={p.memory.modifiedTime} /> : <div className="date" aria-hidden="true"><small>geen</small><b>–</b></div>}
    <div>
      <div className="rt">{p.name}</div>
      <div className="rm">{p.folder ? p.folder.path.split('/').join(' › ') : 'Geen eigen map'}</div>
      {p.text && <div className="rx">{p.text}</div>}
    </div>
  </>;
  if (!p.folder) return <div className="row static">{body}</div>;
  const r: Route = { kind: 'folder', id: p.folder.id };
  return <a className="row" data-id={p.folder.id} href={urlFor(r)} onClick={(e) => { e.preventDefault(); go(r); }}>{body}</a>;
}

export interface HomeData {
  changes: Change[]; since: number | undefined; projects: ProjectCard[] | null;
  /** 4B: changed lines per note, against what Jelle last saw */
  counts: Map<string, { added: number; removed: number }>;
  allSeen: () => void;
}

/** The line under "Thuis" on the phone: when the notes were fetched; a tap opens Status, or signs in again. */
export interface HomeStatus { lastSyncAt: number | null; busy: boolean; expired: boolean; update: () => void }

export function HomeView({ favorites, home, go, status }: { favorites: TreeNode[]; home: HomeData; go: Go; status: HomeStatus | null }) {
  const { changes, since, projects } = home;
  const toChanges = (e: MouseEvent) => { e.preventDefault(); go({ kind: 'changes' }); };
  const toRecent = (e: MouseEvent) => { e.preventDefault(); go({ kind: 'recent' }); };
  const days: [DayGroup, Change[]][] = [];
  for (const c of changes.slice(0, HOME_CHANGES)) {
    const day = dayGroup(c.at);
    if (days.at(-1)?.[0] !== day) days.push([day, []]);
    days.at(-1)![1].push(c);
  }
  return (
    <section className="A">
      <h1>Thuis</h1>
      {status && (status.expired
        ? <button className="statusline warn" onClick={status.update} disabled={status.busy}><i aria-hidden="true" /><span>Inloggen om bij te werken{status.lastSyncAt ? <small>Laatst bijgewerkt {fmtTime(status.lastSyncAt)}</small> : null}</span><Chevron /></button>
        : <button className="statusline" onClick={() => go({ kind: 'sync' })}><i aria-hidden="true" />{status.lastSyncAt ? `Bijgewerkt ${fmtTime(status.lastSyncAt)}` : 'Nog niet bijgewerkt'}<Chevron /></button>)}

      {favorites.length
        ? <ul className="favs" aria-label="Favorieten">{favorites.map((n) => <li key={n.id}>{noteLink(n, go, 'fav', <><StarIcon on />{noteTitle(n)}</>)}</li>)}</ul>
        : <p className="sub">Nog geen favorieten. Tik in een notitie op de ster om hem hier te zetten.</p>}

      <div className="sechead">
        <h2 className="sec">Veranderd</h2>
        {changes.length > 0 && <button className="textbtn" onClick={home.allSeen}>Alles gezien</button>}
      </div>
      {changes.length
        ? days.map(([day, list]) => (
          <div key={day}>
            <h3 className="daylbl">{day}</h3>
            <div className="list">{list.map((c) => <ChangeRow key={c.node.id} c={c} go={go} n={home.counts.get(c.node.id)} />)}</div>
          </div>
        ))
        : <p className="sub">{since === undefined ? 'Vanaf je volgende bezoek zie je hier wat er sindsdien in Life OS is veranderd.' : `Niets nieuw sinds ${fmtTime(since)}.`}</p>}
      <p className="links">
        {changes.length > HOME_CHANGES && <a className="more" href={urlFor({ kind: 'changes' })} onClick={toChanges}>Alle {changes.length} wijzigingen</a>}
        <a className="more" href={urlFor({ kind: 'recent' })} onClick={toRecent}>Recent gewijzigd</a>
      </p>

      <h2 className="sec">Active Projects</h2>
      {projects && projects.length
        ? <div>{projects.map((p) => <ProjectCardView key={p.name} p={p} go={go} />)}</div>
        : <p className="sub">Geen sectie "Active Projects" gevonden in de MEMORY.md van Life OS. Kijk via <a className="more" href={urlFor({ kind: 'folder', id: null })} onClick={(e) => { e.preventDefault(); go({ kind: 'folder', id: null }); }}>Mappen</a> of Zoeken.</p>}
    </section>
  );
}

/* ---------------- Favorieten (iPad sidebar) ---------------- */

export function FavoritesView({ favorites, go }: { favorites: TreeNode[]; go: Go }) {
  return (
    <section className="A">
      <h1>Favorieten</h1>
      <p className="sub">{favorites.length ? 'Tik in een notitie op de ster om hem toe te voegen of weg te halen.' : 'Nog geen favorieten. Tik in een notitie op de ster om hem hier te zetten.'}</p>
      {favorites.length > 0 && <div className="list">{favorites.map((n) => <NoteRow key={n.id} n={n} go={go} />)}</div>}
    </section>
  );
}

/* ---------------- Wat is er veranderd (alles) ---------------- */

export function ChangesView({ home, go }: { home: HomeData; go: Go }) {
  return (
    <section className="A">
      <h1>Wat is er veranderd</h1>
      <p className="sub">{home.since === undefined ? 'Nog geen vorig bezoek.' : `Sinds ${fmtTime(home.since)}, nieuwste eerst.`}</p>
      {home.changes.length
        ? <div className="list">{home.changes.map((c) => noteLink(c.node, go, 'crow', <>
            <span className="ct">{noteTitle(c.node)}<small className="cf">{label(c, home.counts.get(c.node.id))} <Counts n={home.counts.get(c.node.id)} /> · {whereOf(c.node)}</small></span>
            <span className="cm">{fmtTime(c.at)}</span>
          </>))}</div>
        : <p className="sub">Niets nieuw.</p>}
      {home.changes.length > 0 && <button className="btn secondary" onClick={home.allSeen}>Alles gezien</button>}
    </section>
  );
}

/* ---------------- Recent ---------------- */

export function RecentView({ recent, go }: { recent: TreeNode[]; go: Go }) {
  return (
    <section className="A">
      <h1>Recent</h1>
      <p className="sub">De {recent.length} laatst gewijzigde notities, nieuwste eerst.</p>
      <div className="list">{recent.map((n) => <NoteRow key={n.id} n={n} go={go} />)}</div>
    </section>
  );
}

/* ---------------- Zoeken ---------------- */

let worker: Worker | null = null;
const listeners = new Set<(m: WorkerOut) => void>();
function getWorker(): Worker {
  if (!worker) {
    worker = new Worker(new URL('./search.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<WorkerOut>) => listeners.forEach((l) => l(e.data));
  }
  return worker;
}
/** Logout: stop the worker, so no index of the old notes stays in memory. */
export function dropSearch() { worker?.terminate(); worker = null; }
let seqNo = 0;

interface Result { q: string; total: number; hits: WorkerHit[] }

export function SearchView({ q, setQ, version, byId, noteCount, go, onRendered }: {
  q: string; setQ: (q: string) => void; version: number; byId: Map<string, TreeNode>; noteCount: number; go: Go; onRendered: () => void;
}) {
  const [result, setResult] = useState<Result | null>(null);
  const [state, setState] = useState<'idle' | 'building' | 'error'>('idle');
  const [limit, setLimit] = useState(PAGE);
  const mine = useRef(-1);

  useEffect(() => {
    const on = (m: WorkerOut) => {
      if (m.seq !== mine.current) return;
      if (m.type === 'building') setState('building');
      else if (m.type === 'error') setState('error');
      else if (m.type === 'results') { setState('idle'); setResult({ q: m.q, total: m.total, hits: m.hits }); }
    };
    listeners.add(on);
    return () => { listeners.delete(on); };
  }, []);

  useEffect(() => { setLimit(PAGE); }, [q]);
  useEffect(() => {
    const query = q.trim();
    if (!query) { mine.current = -1; setResult(null); setState('idle'); return; }
    const t = setTimeout(() => {
      const seq = ++seqNo;
      mine.current = seq;
      try { getWorker().postMessage({ type: 'query', seq, version, q: query, limit } satisfies WorkerIn); }
      catch { setState('error'); }
    }, 150);
    return () => clearTimeout(t);
  }, [q, version, limit]);

  const submit = (e: FormEvent) => { e.preventDefault(); (document.activeElement as HTMLElement | null)?.blur(); }; // hides the iOS keyboard
  const shown = result && result.q === q.trim() ? result : null;
  const waiting = !!q.trim() && !shown && state !== 'error';
  // after going back, focus returns to the result you came from once it is there (R2-12)
  useLayoutEffect(() => { if (!waiting) onRendered(); }, [waiting, shown, onRendered]);
  const status = !q.trim() ? '' : state === 'error' ? 'Zoeken lukte niet. Sluit de app helemaal en open hem opnieuw.'
    : state === 'building' ? 'Zoekindex opbouwen…'
    : shown ? (shown.total === 0 ? 'Niets gevonden.' : `${shown.total === 200 ? '200+' : shown.total} ${shown.total === 1 ? 'resultaat' : 'resultaten'}`) : '';

  return (
    <section className="A" aria-busy={waiting}>
      <h1>Zoeken</h1>
      <form role="search" onSubmit={submit}>
        <label className="search">
          <SearchIcon size={20} />
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} enterKeyHint="search"
            autoCapitalize="off" autoCorrect="off" spellCheck={false}
            aria-label="Zoek in Life OS" placeholder={`Zoek in ${noteCount} notities`} />
        </label>
      </form>
      <p className="sub" role="status" aria-atomic="true">{status}</p>
      {shown && shown.hits.length > 0 && (
        <div>
          {shown.hits.map((h) => {
            const n = byId.get(h.id);
            if (!n) return null; // removed by a sync since the index was built
            return noteLink(n, go, 'row', <>
              <Tile iso={n.modifiedTime} />
              <div>
                <div className="rt">{noteTitle(n)}</div>
                <div className="rm">{whereOf(n)}</div>
                {h.parts.length > 0 && <div className="rx">{h.parts.map((p, i) => (p.hit ? <mark key={i}>{p.text}</mark> : p.text))}</div>}
              </div>
            </>);
          })}
          {shown.total > shown.hits.length && (
            <button className="btn secondary" onClick={() => setLimit((l) => l + PAGE)}>Meer tonen</button>
          )}
        </div>
      )}
    </section>
  );
}

/* ---------------- backlinks (fase 2) ---------------- */

const BACKLINKS_PAGE = 20;

/** "Links naar deze notitie" at the bottom of a note: other notes that link here, with the line the link is on. */
export function Backlinks({ id, version, byId, go }: { id: string; version: number; byId: Map<string, TreeNode>; go: Go }) {
  const [items, setItems] = useState<Backlink[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [limit, setLimit] = useState(BACKLINKS_PAGE);
  useEffect(() => {
    const seq = ++seqNo;
    setItems(null); setFailed(false); setLimit(BACKLINKS_PAGE);
    const on = (m: WorkerOut) => {
      if (m.seq !== seq) return;
      if (m.type === 'backlinks') setItems(m.items);
      else if (m.type === 'error') setFailed(true);
    };
    listeners.add(on);
    try { getWorker().postMessage({ type: 'backlinks', seq, version, id } satisfies WorkerIn); }
    catch { setFailed(true); }
    return () => { listeners.delete(on); };
  }, [id, version]);

  const shown = (items ?? []).filter((b) => byId.has(b.id));
  if (failed) return null; // a missing extra is better than an error under every note
  return (
    <section className="backlinks" aria-labelledby="bl-h">
      <h2 className="sec" id="bl-h">Links naar deze notitie{items && shown.length > 0 && <span className="n"> {shown.length}</span>}</h2>
      {items === null ? <p className="sub">Zoeken…</p>
        : shown.length === 0 ? <p className="sub">Geen andere notitie linkt hierheen.</p>
        : <>
          <div className="list">
            {shown.slice(0, limit).map((b) => {
              const n = byId.get(b.id)!;
              return noteLink(n, go, 'crow blrow', <span className="ct">{noteTitle(n)}<small className="cf">{whereOf(n)}</small>
                {b.line && <span className="bl">{b.line}</span>}</span>);
            })}
          </div>
          {shown.length > limit && <button className="btn secondary" onClick={() => setLimit((l) => l + BACKLINKS_PAGE)}>Meer tonen</button>}
        </>}
    </section>
  );
}

/* ---------------- tab bar ---------------- */

export function TabBar({ tab, onTab, barRef }: { tab: Tab; onTab: (t: Tab) => void; barRef: React.Ref<HTMLElement> }) {
  const items: [Tab, string, ReactNode][] = [['home', 'Thuis', <HomeIcon />], ['folders', 'Mappen', <FolderIcon size={22} />]];
  return (
    <nav className="tabs" aria-label="Hoofdnavigatie" ref={barRef}>
      <div className="capsule glass">
        {items.map(([t, label, icon]) => (
          <button key={t} onClick={() => onTab(t)} aria-current={tab === t ? 'page' : undefined}>{icon}<span>{label}</span></button>
        ))}
      </div>
      <button className="orb glass" onClick={() => onTab('search')} aria-current={tab === 'search' ? 'page' : undefined} aria-label="Zoeken"><SearchIcon size={24} /></button>
    </nav>
  );
}
