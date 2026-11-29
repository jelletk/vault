// Small pieces shared by the screens: sync notice, "Niet gevonden", breadcrumbs.
import type { TreeNode } from '../sync/types';
import type { SyncNotice } from '../sync/messages';
import { urlFor, type Route } from '../nav';

export interface Attempt { at: number; ok: boolean; text: string }

/** Shown above every screen after a failed or incomplete sync, with a way to try again. */
export function Notice({ notice, busy, retry, dismiss }: { notice: SyncNotice; busy: boolean; retry: () => void; dismiss: () => void }) {
  const title = notice.kind === 'info' ? 'Bijwerken onvolledig.' : notice.kind === 'tap' ? 'Bijna klaar.' : 'Bijwerken mislukt.';
  return (
    <div className={'notice ' + notice.kind} role={notice.kind === 'info' || notice.kind === 'tap' ? 'status' : 'alert'}>
      <p><b>{title}</b> {notice.text}</p>
      <button className="btn" onClick={retry} disabled={busy}>{busy ? 'Bezig…' : notice.kind === 'auth' || notice.kind === 'tap' ? 'Inloggen' : 'Opnieuw proberen'}</button>
      <button className="btn secondary" onClick={dismiss}>Sluiten</button>
    </div>
  );
}

export function Missing({ go, what }: { go: (r: Route, replace?: boolean) => void; what: string }) {
  return (
    <section>
      <h1>Niet gevonden</h1>
      <p className="sub">{what} staat niet (meer) op dit toestel. Misschien is het verplaatst of verwijderd; tik op Bijwerken.</p>
      <button className="btn" onClick={() => go({ kind: 'home' }, true)}>Naar Thuis</button>
    </section>
  );
}

/* ---------------- breadcrumbs ---------------- */

export function Crumbs({ node, byId, go }: { node: TreeNode; byId: Map<string, TreeNode>; go: (r: Route) => void }) {
  const chain: TreeNode[] = [];
  for (let p = node.parent ? byId.get(node.parent) : undefined; p; p = p.parent ? byId.get(p.parent) : undefined) chain.unshift(p);
  if (!chain.length) return null;
  return (
    <nav className="path" aria-label="Pad">
      {chain.map((c, i) => (
        <span key={c.id}>
          {i > 0 && <span className="sep" aria-hidden="true">/</span>}
          <a href={urlFor({ kind: 'folder', id: c.parent ? c.id : null })}
            onClick={(e) => { e.preventDefault(); go({ kind: 'folder', id: c.parent ? c.id : null }); }}>{c.parent ? c.name : 'Life OS'}</a>
        </span>
      ))}
    </nav>
  );
}
