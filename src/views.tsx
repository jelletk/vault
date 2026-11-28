// Package 4A screens: Thuis (favorites + recent for now; 4C adds changes and Active Projects), Recent, Zoeken, and the tab bar.
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import type { TreeNode } from './sync/types';
import { noteTitle, urlFor, type Route, type Tab } from './nav';
import { folderOf } from './search';
import type { WorkerIn, WorkerOut, WorkerHit } from './search.worker';
import { FolderIcon, HomeIcon, SearchIcon, Tile, fmtDate } from './ui';

type Go = (r: Route, replace?: boolean) => void;

const HOME_RECENT = 5;
const PAGE = 30;

/** "01 Projects/2027 Ischgl" -> "01 Projects › 2027 Ischgl"; the root shows as "Life OS". */
export const whereOf = (n: TreeNode) => folderOf(n).split('/').filter(Boolean).join(' › ') || 'Life OS';

function noteLink(n: TreeNode, go: Go, className: string, children: ReactNode) {
  const r: Route = { kind: 'note', id: n.id, heading: null };
  return (
    <a key={n.id} data-id={n.id} className={className} href={urlFor(r)} onClick={(e) => { e.preventDefault(); go(r); }}>{children}</a>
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

export function HomeView({ favorites, recent, go }: { favorites: TreeNode[]; recent: TreeNode[]; go: Go }) {
  const today = new Date().toLocaleDateString('nl-NL', { weekday: 'long', day: 'numeric', month: 'long' });
  return (
    <section className="A">
      <h1>Thuis</h1>
      <p className="sub">{today[0].toUpperCase() + today.slice(1)}</p>

      <h2 className="sec">Favorieten</h2>
      {favorites.length
        ? <div>{favorites.map((n) => noteLink(n, go, 'row', <>
            <Tile iso={n.modifiedTime} />
            <div><div className="rt">{noteTitle(n)}</div><div className="rm">{whereOf(n)}</div></div>
          </>))}</div>
        : <p className="sub">Nog geen favorieten. Tik in een notitie op de ster om hem hier te zetten.</p>}

      <h2 className="sec">Recent gewijzigd</h2>
      {recent.length
        ? <div className="list">{recent.slice(0, HOME_RECENT).map((n) => <NoteRow key={n.id} n={n} go={go} />)}</div>
        : <p className="sub">Nog geen notities.</p>}
      {recent.length > HOME_RECENT && (
        <a className="more" href={urlFor({ kind: 'recent' })} onClick={(e) => { e.preventDefault(); go({ kind: 'recent' }); }}>Alle recente notities</a>
      )}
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
      else { setState('idle'); setResult({ q: m.q, total: m.total, hits: m.hits }); }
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

/* ---------------- tab bar ---------------- */

export function TabBar({ tab, onTab, barRef }: { tab: Tab; onTab: (t: Tab) => void; barRef: React.Ref<HTMLElement> }) {
  const items: [Tab, string, ReactNode][] = [['home', 'Thuis', <HomeIcon />], ['folders', 'Mappen', <FolderIcon size={22} />], ['search', 'Zoeken', <SearchIcon />]];
  return (
    <nav className="tabs" aria-label="Hoofdnavigatie" ref={barRef}>
      <div className="in">
        {items.map(([t, label, icon]) => (
          <button key={t} onClick={() => onTab(t)} aria-current={tab === t ? 'page' : undefined}>{icon}<span>{label}</span></button>
        ))}
      </div>
    </nav>
  );
}
