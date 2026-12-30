// Status: login state, last sync, Bijwerken / Uitloggen, version and log.
import { useState } from 'react';
import { getToken, hasValidToken } from '../auth';
import { summarize } from '../sync/paths';
import type { TreeNode } from '../sync/types';
import type { Attempt } from './parts';
import { GithubPanel, type GithubProps } from './GithubPanel';
import { isGithubId } from '../sync/source';
import { Sheet } from '../Sheet';

/* ---------------- sync / status ---------------- */

interface SyncProps {
  nodes: TreeNode[]; lastSyncAt: number | null; lastAttempt: Attempt | null; busy: boolean; lines: string[];
  update: () => void; login: () => void; logout: () => void; github: GithubProps;
}

export function SyncView({ nodes, lastSyncAt, lastAttempt, busy, lines, update, login, logout, github }: SyncProps) {
  const standalone = (navigator as any).standalone === true || matchMedia('(display-mode: standalone)').matches;
  const tok = getToken();
  const drive = nodes.some((n) => !isGithubId(n.id));
  const left = tok ? Math.round((tok.expires_at - Date.now()) / 60000) : 0;
  const root = nodes.find((n) => n.parent === null && n.isFolder);
  const sum = root ? summarize(new Map(nodes.map((n) => [n.id, n])), root.id) : null;
  const expired = drive && !hasValidToken();
  const [confirm, setConfirm] = useState(false);
  const wiped = (sum?.md ? `Alle ${sum.md} notities, je favorieten en wat je al gezien had` : 'Alles van Vault') + (github.link ? ' en de GitHub-sleutel' : '') + ' worden van dit toestel gewist.';
  return (
    <section>
      <h1>Status</h1>
      <p className="sub">Modus: {standalone ? 'beginscherm (standalone)' : 'browser'} · {navigator.onLine ? 'online' : 'offline'}</p>
      {sum && <p className="big">{sum.md}<small> notities lokaal</small></p>}
      <p className="sub">
        Google Drive: {hasValidToken() ? `Ingelogd, token nog ±${left} min geldig.` : tok ? 'Token verlopen. Lezen kan nog; tik op Bijwerken om te vernieuwen.' : drive ? 'Geen geldig token. Lezen kan nog; tik op Bijwerken.' : 'Niet ingelogd.'}
        {lastSyncAt ? ` Laatst bijgewerkt ${new Date(lastSyncAt).toLocaleString('nl-NL')}.` : ''}
      </p>
      {lastAttempt && !lastAttempt.ok && (
        <p className="sub">Laatste poging {new Date(lastAttempt.at).toLocaleString('nl-NL')} mislukt: {lastAttempt.text}</p>
      )}
      {nodes.length ? <button className="btn" onClick={update} disabled={busy}>{busy ? 'Bezig…' : expired ? 'Inloggen en bijwerken' : 'Bijwerken'}</button> : null}
      {!drive && <button className={nodes.length ? 'btn secondary' : 'btn'} onClick={login} disabled={busy}>Inloggen met Google</button>}
      {(nodes.length > 0 || github.link) && <button className="btn secondary" onClick={() => setConfirm(true)}>Uitloggen</button>}
      <GithubPanel {...github} />
      <p className="sub">Versie {__BUILD__}</p>
      <pre className="log">{lines.join('\n') || '(nog geen log)'}</pre>
      {confirm && (
        <Sheet title="Uitloggen?" sub={wiped} onClose={() => setConfirm(false)}>
          {(close) => <>
            <button className="btn danger" onClick={() => close(logout)}>Uitloggen en wissen</button>
            <button className="btn secondary" data-first="" onClick={() => close()}>Annuleer</button>
          </>}
        </Sheet>
      )}
    </section>
  );
}
