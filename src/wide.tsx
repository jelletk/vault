// iPad layout (approved prototype vault-ipad.html, Jelle 15-11): landscape three columns
// (sidebar = list column < note), portrait list + note with the sidebar as an overlay behind a menu button.
// The phone layout is untouched; this only decides where the same screens go.
import { useEffect, useState, type ReactNode } from 'react';
import { compareFolders, splitPrefix, urlFor, type Route } from './nav';
import type { TreeNode } from './sync/types';
import { FolderIcon, HomeIcon, SearchIcon, StarIcon } from './ui';

/** At least an iPad mini in portrait, and tall enough: a phone held sideways keeps the phone layout. */
export const WIDE_QUERY = '(min-width: 744px) and (min-height: 600px)';
/** Room for the sidebar next to list and note (every iPad in landscape, 12.9-inch also in portrait). */
export const SIDEBAR_QUERY = '(min-width: 1100px)';

export function useMedia(query: string): boolean {
  const get = () => typeof matchMedia !== 'undefined' && matchMedia(query).matches;
  const [on, setOn] = useState(get);
  useEffect(() => {
    if (typeof matchMedia === 'undefined') return;
    const m = matchMedia(query);
    const f = () => setOn(m.matches);
    m.addEventListener('change', f);
    f();
    return () => m.removeEventListener('change', f);
  }, [query]);
  return on;
}

/** Routes that belong in the list column; a note or Status goes in the reading pane. */
export const isListRoute = (r: Route) => r.kind !== 'note' && r.kind !== 'sync';

type Go = (r: Route, replace?: boolean) => void;

const ClockIcon = () => <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="8" /><path d="M12 8v4l3 2" /></svg>;
const ChangeIcon = () => <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 12a8 8 0 0 1 14-5.3L20 9M20 4v5h-5M20 12a8 8 0 0 1-14 5.3L4 15M4 20v-5h5" /></svg>;
export const MenuIcon = () => <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16" /></svg>;

function NavLink({ r, label, icon, on, n, go, small }: { r: Route; label: string; icon?: ReactNode; on: boolean; n?: number; go: Go; small?: boolean }) {
  return (
    <a href={urlFor(r)} className={small ? 'small' : undefined} aria-current={on ? 'page' : undefined}
      onClick={(e) => { e.preventDefault(); go(r); }}>
      {icon}<span className="lt">{label}</span>{n !== undefined && <span className="n">{n}</span>}
    </a>
  );
}

export interface SidebarProps {
  route: Route; listRoute: Route; go: Go;
  root: TreeNode | null; children: Map<string, TreeNode[]>; byId: Map<string, TreeNode>; mdCount: Map<string, number>;
  favoriteCount: number; changeCount: number; noteCount: number;
  lastSyncAt: number | null; busy: boolean; expired: boolean; update: () => void; openSearch: () => void;
}

export function Sidebar(p: SidebarProps) {
  const { route, listRoute, go, root, children, byId, mdCount } = p;
  // the folder you are in: the list's folder, or the folder of the open note
  const here = listRoute.kind === 'folder' ? (listRoute.id ? byId.get(listRoute.id) : root)
    : route.kind === 'note' ? byId.get(byId.get(route.id)?.parent ?? '') : undefined;
  const chain = new Set<string>();
  for (let n = here; n; n = n.parent ? byId.get(n.parent) : undefined) chain.add(n.id);
  const top = root ? (children.get(root.id) ?? []).filter((n) => n.isFolder).sort(compareFolders) : [];
  const on = (k: Route['kind']) => listRoute.kind === k;
  const synced = p.lastSyncAt ? new Date(p.lastSyncAt).toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit' }) : null;
  return (
    <nav className="side" aria-label="Navigatie">
      <div className="brand"><span className="logo" aria-hidden="true">V</span><b>Vault</b></div>
      <button className="sidesearch" onClick={p.openSearch}><SearchIcon size={18} /><span>Zoeken in Life OS</span></button>
      <div className="nav">
        <NavLink r={{ kind: 'home' }} label="Thuis" icon={<HomeIcon />} on={on('home')} go={go} />
        <NavLink r={{ kind: 'favorites' }} label="Favorieten" icon={<StarIcon on={false} />} on={on('favorites')} n={p.favoriteCount} go={go} />
        <NavLink r={{ kind: 'recent' }} label="Recent" icon={<ClockIcon />} on={on('recent')} go={go} />
        <NavLink r={{ kind: 'changes' }} label="Wat is er veranderd" icon={<ChangeIcon />} on={on('changes')} n={p.changeCount || undefined} go={go} />
      </div>
      <div className="lbl">Life OS</div>
      <div className="tree">
        {top.map((f) => (
          <div key={f.id}>
            <NavLink r={{ kind: 'folder', id: f.id }} label={f.name} icon={<FolderIcon />} on={here?.id === f.id && listRoute.kind === 'folder'} n={mdCount.get(f.id) ?? 0} go={go} />
            {chain.has(f.id) && (
              <div className="subtree">
                {(children.get(f.id) ?? []).filter((n) => n.isFolder).sort(compareFolders).map((s) => (
                  <NavLink key={s.id} r={{ kind: 'folder', id: s.id }} label={splitPrefix(s.name).label} on={chain.has(s.id) && listRoute.kind === 'folder'} n={mdCount.get(s.id) ?? 0} go={go} small />
                ))}
              </div>
            )}
          </div>
        ))}
      </div>
      <div className="syncbox">
        <a href={urlFor({ kind: 'sync' })} onClick={(e) => { e.preventDefault(); go({ kind: 'sync' }); }} aria-label="Sync-status en log">
          <b>{synced ? `Bijgewerkt ${synced}` : 'Nog niet bijgewerkt'}</b>{p.noteCount} notities lokaal
        </a>
        <button className="chip accent" onClick={p.update} disabled={p.busy} aria-label="Bijwerken vanuit Google Drive">{p.busy ? 'Bezig…' : p.expired ? 'Bijwerken ⟳' : 'Bijwerken'}</button>
      </div>
    </nav>
  );
}

/** Shown in the reading pane when no note is open. */
export function EmptyNote() {
  return (
    <section className="emptynote">
      <h1 className="sr">Geen notitie geopend</h1>
      <p className="sub">Kies links een notitie om hem hier te lezen.</p>
    </section>
  );
}
