// Vault: app state, navigation, sync and the top/bottom bars. The screens live in src/screens and src/views.tsx.
// Reading never needs a token: everything opens from IndexedDB. A token is only for "Bijwerken".
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type CSSProperties } from 'react';
import type { IDBPDatabase } from 'idb';
import { NeedTapError, accessToken, dropToken, googleReady, hasValidToken, loadGoogleScript, revokeToken, signInPopup } from './auth';
import { createDrive } from './sync/drive';
import { finishPendingWipe, loadContent, loadMerged, openVault, requestPersistence, wipeAll } from './sync/db';
import { SyncStoppedError, runSync, withWatchdog, WATCHDOG_MS } from './sync/sync';
import { describeIncomplete, describeSyncError, type SyncNotice } from './sync/messages';
import { buildLinkIndex } from './sync/links';
import { dropGithub, getGithub, saveGithub, type GithubLink } from './github';
import { createGithub } from './sync/github';
import { GH_HEAD, forgetGithub, runGithubSync, type GithubHead } from './sync/githubSync';
import { followFavorites, isGithubId } from './sync/source';
import type { SyncStats, TreeNode } from './sync/types';
import { noteTitle, parseRoute, screenTitle, splitPrefix, tabOf, urlFor, type Route, type Tab } from './nav';
import { defaultFavorites, favoriteNotes, loadFavorites, recentNotes, saveFavorites, toggleFavorite } from './lists';
import { AccountIcon, Chevron, FolderIcon, ListIcon, SeenIcon, StarIcon, SyncIcon } from './ui';
import { TopBar } from './TopBar';
import { endTransition, play, snapshot, type Move, type Snapshot } from './transition';
import { useBarFollow } from './useBarFollow';
import { Missing, Notice, type Attempt } from './screens/parts';
import { FolderView } from './screens/FolderView';
import { NoteView, goToHeading, scrollBehavior, type Heading } from './screens/NoteView';
import { Sheet } from './Sheet';
import { Drawer } from './Drawer';
import { useNoteActions } from './longPress';
import { SyncView } from './screens/SyncView';
import { EmptyNote, MenuIcon, SIDEBAR_QUERY, Sidebar, WIDE_QUERY, isListRoute, useMedia } from './wide';
import { maxFor, type Layout } from './columns';
import { Divider } from './Divider';
import { useColumns } from './useColumns';
import { ChangesView, FavoritesView, HomeView, RecentView, SearchView, TabBar, dropSearch, whereOf, type HomeData } from './views';
import { changeCounts, loadSeenTimes, markSeen, restoreSeen, type SeenSnapshot } from './seen';
import { SyncPill, Toast, type Pill, type Progress, type ToastData } from './Float';
import { changedNotes, loadFetchTimes, loadReplaceTimes, loadVisit, nextVisit, parseActiveProjects, resolveProjects, saveVisit } from './home';

/** Resolves with the value, or with `fallback` after `ms`: for local steps that must never keep the app busy. */
function within<T>(p: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise((resolve) => {
    const t = setTimeout(() => resolve(fallback), ms);
    p.then((v) => { clearTimeout(t); resolve(v); }, () => { clearTimeout(t); resolve(fallback); });
  });
}
const LOCAL_MS = 10_000;

/* ---------------- small helpers ---------------- */

/* ---------------- app ---------------- */

export function App() {
  const dbRef = useRef<IDBPDatabase | null>(null);
  const [ready, setReady] = useState(false);
  const [nodes, setNodes] = useState<TreeNode[]>([]);
  // Bumped after every reload from IndexedDB; open notes and previews re-read their text on a new version (R2-1).
  const [version, setVersion] = useState(0);
  const [lastSyncAt, setLastSyncAt] = useState<number | null>(null);
  const [driveBusy, setBusy] = useState(false);
  const [ghBusy, setGhBusy] = useState(false);
  const busy = driveBusy || ghBusy;
  const [ghLink, setGhLink] = useState<GithubLink | null>(getGithub);
  const [ghHead, setGhHead] = useState<GithubHead | null>(null);
  // Drive id -> GitHub id for notes that moved, so old links and favorites keep working
  const [alias, setAlias] = useState<Map<string, string>>(new Map());
  const ghStop = useRef<AbortController | null>(null);
  const busyRef = useRef(false);
  // Stops the running sync (logout). `session` changes on logout, so a run that started before cannot write afterwards.
  const stopRef = useRef<AbortController | null>(null);
  const session = useRef(0);
  const [notice, setNotice] = useState<SyncNotice | null>(null);
  const [syncSay, setSyncSay] = useState(''); // polite live text for sync start/end (R2-13)
  // On screen: progress while notes come in, then the result. Drive and GitHub run side by side and are added up.
  const [progress, setProgress] = useState<Progress | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const parts = useRef<Record<'drive' | 'github', Progress>>({ drive: { done: 0, total: 0 }, github: { done: 0, total: 0 } });
  const outcome = useRef({ fetched: 0, failed: false, asked: false });
  const report = useCallback((source: 'drive' | 'github', done: number, total: number) => {
    parts.current[source] = { done, total };
    const { drive, github } = parts.current;
    setProgress({ done: drive.done + github.done, total: drive.total + github.total });
  }, []);
  useEffect(() => {
    if (busy) { setResult(null); return; }
    const { fetched: n, failed, asked } = outcome.current;
    outcome.current = { fetched: 0, failed: false, asked: false };
    parts.current = { drive: { done: 0, total: 0 }, github: { done: 0, total: 0 } };
    setProgress(null);
    // a quiet GitHub check that found nothing stays quiet
    if (failed || !(asked || n)) return;
    const text = n ? `${n} ${n === 1 ? 'notitie' : 'notities'} bijgewerkt` : 'Alles is bij';
    setResult(text);
    setSyncSay(`Bijwerken klaar: ${text}.`);
  }, [busy]);
  useEffect(() => {
    if (!result) return;
    const t = setTimeout(() => setResult(null), 2200);
    return () => clearTimeout(t);
  }, [result]);
  const [toast, setToast] = useState<ToastData | null>(null);
  const toastId = useRef(0);
  const say = useCallback((text: string, undo?: () => void) => setToast({ id: ++toastId.current, text, undo }), []);
  const dismissToast = useCallback(() => setToast(null), []);
  // sheets: the actions of a held note row, and the headings of the open note
  const [actionsFor, setActionsFor] = useState<string | null>(null);
  const [headings, setHeadings] = useState<Heading[]>([]);
  useNoteActions(setActionsFor);
  const [lastAttempt, setLastAttempt] = useState<Attempt | null>(null);
  const [lines, setLines] = useState<string[]>([]);
  const [route, setRoute] = useState<Route>(() => parseRoute(location.pathname, location.hash, location.search));
  const routeRef = useRef(route);
  routeRef.current = route;
  // iPad layout (prototype vault-ipad.html): wide = list + note side by side; sidebarFixed = sidebar always visible
  const wide = useMedia(WIDE_QUERY);
  const sidebarFixed = useMedia(SIDEBAR_QUERY);
  const wideRef = useRef(wide);
  const layout: Layout = sidebarFixed ? 'landscape' : 'portrait';
  const columns = useColumns(layout);
  wideRef.current = wide;
  const [menuOpen, setMenuOpen] = useState(false);
  const [tocOpen, setTocOpen] = useState(false);
  useEffect(() => { setMenuOpen(false); setTocOpen(false); }, [route, wide]);
  // overlay menu (iPad portrait): focus moves into it, Escape closes it and returns focus to the menu button
  useEffect(() => {
    if (!menuOpen) return;
    requestAnimationFrame(() => document.querySelector<HTMLElement>('.side .sidesearch')?.focus());
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setMenuOpen(false);
      requestAnimationFrame(() => document.querySelector<HTMLElement>('[aria-label="Toon navigatie"]')?.focus());
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [menuOpen]);
  useEffect(() => { document.body.classList.toggle('wide', wide); }, [wide]);
  // undefined = never starred anything, so the defaults (root CLAUDE.md and MEMORY.md) apply (4A)
  const [favIds, setFavIds] = useState<string[] | undefined>(undefined);
  // 4C: when each note's text was fetched / its previous version replaced, the root MEMORY.md text, and the visit boundary
  const [fetched, setFetched] = useState<Map<string, number>>(new Map());
  const [replaced, setReplaced] = useState<Map<string, number>>(new Map());
  const [memoryText, setMemoryText] = useState<string | null>(null);
  const [since, setSince] = useState<number | undefined>(undefined);
  const [seenAt, setSeenAt] = useState<Map<string, number>>(new Map());
  const [counts, setCounts] = useState<Map<string, { added: number; removed: number }>>(new Map());
  const [, tick] = useState(0);
  const popped = useRef(false);

  const log = useCallback((msg: string) => {
    setLines((l) => [...l.slice(-199), new Date().toLocaleTimeString('nl-NL') + '  ' + msg]);
  }, []);

  /* --- derived data --- */
  const byId = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const nodeOf = (id: string) => byId.get(id) ?? byId.get(alias.get(id) ?? '');
  // Google is only asked for when this device uses Drive
  const usesDrive = useRef(false);
  usesDrive.current = hasValidToken() || nodes.some((n) => !isGithubId(n.id));
  const nodesRef = useRef(0);
  nodesRef.current = nodes.length;
  const rootNode = useMemo(() => nodes.find((n) => n.parent === null && n.isFolder) ?? null, [nodes]);
  const children = useMemo(() => {
    const m = new Map<string, TreeNode[]>();
    for (const n of nodes) if (n.parent) (m.get(n.parent) ?? m.set(n.parent, []).get(n.parent)!).push(n);
    return m;
  }, [nodes]);
  const index = useMemo(() => buildLinkIndex(nodes), [nodes]);
  const favList = useMemo(() => favIds ?? defaultFavorites(nodes), [favIds, nodes]);
  const favorites = useMemo(() => favoriteNotes(favList, byId), [favList, byId]);
  const recent = useMemo(() => recentNotes(nodes), [nodes]);
  const home: HomeData = useMemo(() => {
    const parsed = memoryText === null ? null : parseActiveProjects(memoryText);
    // a note marked "Gezien" after its latest download leaves the list until it changes again (4B)
    const changes = changedNotes(fetched, replaced, byId, since).filter((c) => !((seenAt.get(c.node.id) ?? -1) >= c.at));
    return { changes, since, projects: parsed ? resolveProjects(parsed, nodes) : null, counts, allSeen: () => { void seeAllUndoable(changes.map((c) => c.node.id)); } };
  }, [fetched, replaced, byId, since, memoryText, nodes, seenAt, counts]);
  const changeIds = home.changes.map((c) => c.node.id).join(',');
  useEffect(() => {
    const db = dbRef.current;
    if (!db || !changeIds) { setCounts(new Map()); return; }
    let alive = true;
    changeCounts(db, changeIds.split(','), since).then((c) => { if (alive) setCounts(c); }, () => {});
    return () => { alive = false; };
  }, [changeIds, since, version]);
  const noteCount = useMemo(() => nodes.reduce((c, n) => c + (n.isMd ? 1 : 0), 0), [nodes]);
  const mdCount = useMemo(() => {
    const c = new Map<string, number>();
    for (const n of nodes) if (n.isMd) for (let p = n.parent; p; p = byId.get(p)?.parent ?? null) c.set(p, (c.get(p) ?? 0) + 1);
    return c;
  }, [nodes, byId]);

  /* --- navigation (History API, so the iOS edge swipe goes back) --- */
  // Where keyboard/VoiceOver focus goes once the new screen is there (R2-12): the heading after opening
  // something, the card or row you came from after going back. null = leave focus alone (startup).
  const focusReq = useRef<{ itemId?: string } | null>(null);
  const pending = useRef<{ move: Move; snap: Snapshot | null } | null>(null);
  /** Remembers how to animate the next route change; the copy of the old screen has to be made now. */
  const prepare = useCallback((move: Move) => {
    pending.current = { move: wideRef.current ? 'fade' : move, snap: wideRef.current || move === 'fade' ? null : snapshot(document.getElementById('main')) };
  }, []);
  const go = useCallback((r: Route, replace = false, move: Move = 'push') => {
    if (!replace) prepare(move);
    const depth = (history.state?.depth ?? 0) + (replace ? 0 : 1);
    // remember the item being opened, so going back can return focus to it
    if (!replace) history.replaceState({ ...history.state, y: window.scrollY, from: 'id' in r ? r.id : null }, '');
    // where you came from is kept as an address, never as a title: history outlives signing out
    const back = replace ? history.state?.back : location.pathname + location.search + location.hash;
    (replace ? history.replaceState : history.pushState).call(history, { depth, back }, '', urlFor(r));
    popped.current = false;
    focusReq.current = {};
    setRoute(r);
  }, [prepare]);

  /** Tries to apply a pending focus request; called after every render and when a note has rendered. */
  const applyFocus = useCallback(() => {
    const req = focusReq.current;
    if (!req) return;
    // iPad: list screens live in #listpane, a note or Status in main (the reading pane)
    const pane = wideRef.current && isListRoute(routeRef.current) ? '#listpane' : 'main';
    const el = (req.itemId && document.querySelector<HTMLElement>(`#listpane [data-id="${CSS.escape(req.itemId)}"], main [data-id="${CSS.escape(req.itemId)}"]`))
      || document.querySelector<HTMLElement>(pane + ' h1');
    if (!el) return; // screen not there yet (note still loading); NoteView calls again
    // search results still on their way: wait for the row we came from (SearchView calls again)
    if (req.itemId && el.tagName === 'H1' && document.querySelector('[aria-busy="true"]')) return;
    if (el.tagName === 'H1') el.tabIndex = -1;
    el.focus({ preventScroll: true });
    focusReq.current = null;
  }, []);
  useEffect(() => { applyFocus(); });

  useEffect(() => {
    const onPop = () => {
      // Not from our own back button: the iOS swipe (or browser button) has animated already.
      if (pending.current?.move !== 'pop') { pending.current = null; endTransition(); }
      popped.current = true;
      setActionsFor(null); setTocOpen(false);
      focusReq.current = { itemId: history.state?.from ?? undefined };
      setRoute(parseRoute(location.pathname, location.hash, location.search));
    };
    addEventListener('popstate', onPop);
    return () => removeEventListener('popstate', onPop);
  }, []);

  useLayoutEffect(() => {
    if (!ready) return;
    const next = pending.current;
    pending.current = null;
    // with a heading in the route, NoteView scrolls there itself once the note has rendered
    if (!(route.kind === 'note' && route.heading)) window.scrollTo(0, popped.current ? (history.state?.y ?? 0) : 0);
    const main = document.getElementById('main');
    if (next && main) play(next.move, main, next.snap);
  }, [route, ready]);

  const goBack = useCallback((fallback: Route) => {
    prepare('pop');
    if ((history.state?.depth ?? 0) > 0) history.back(); else go(fallback, true);
  }, [go, prepare]);

  /* --- data --- */
  // "Sinds je vorige bezoek" (4C): a new visit starts when the app opens or returns after VISIT_GAP_MS away.
  const markVisit = useCallback(async (db: IDBPDatabase, hasData: boolean) => {
    try {
      const next = nextVisit(await loadVisit(db), Date.now(), hasData);
      await saveVisit(db, next);
      setSince(next.changesSince);
    } catch { /* the list just stays as it was */ }
  }, []);
  useEffect(() => {
    const onVis = () => {
      const db = dbRef.current;
      if (!db) return;
      // hidden: remember when we were last seen; visible: maybe a new visit
      if (document.visibilityState === 'hidden') loadVisit(db).then((v) => saveVisit(db, { ...v, lastSeenAt: Date.now() })).catch(() => {});
      else markVisit(db, nodesRef.current > 0);
    };
    document.addEventListener('visibilitychange', onVis);
    const beat = setInterval(() => { if (document.visibilityState === 'visible') onVis(); }, 5 * 60_000);
    return () => { document.removeEventListener('visibilitychange', onVis); clearInterval(beat); };
  }, [markVisit]);
  const reload = useCallback(async () => {
    const db = dbRef.current;
    if (!db) { setNodes([]); setLastSyncAt(null); return; }
    const merged = await loadMerged(db);
    const tree = merged.nodes;
    setNodes(tree);
    setAlias(merged.alias);
    const head = ((await db.get('meta', GH_HEAD)) as GithubHead | undefined) ?? null;
    setGhHead(head);
    setVersion((v) => v + 1);
    setLastSyncAt(((await db.get('meta', 'lastSyncAt')) as number | undefined) ?? head?.at ?? null);
    setLastAttempt(((await db.get('meta', 'lastAttempt')) as Attempt | undefined) ?? null);
    const favs = await loadFavorites(db);
    setFavIds(favs && followFavorites(favs, merged));
    const root = tree.find((n) => n.parent === null && n.isFolder);
    const mem = root ? tree.find((n) => n.parent === root.id && n.isMd && n.name === 'MEMORY.md') : undefined;
    const [f, r, m] = await Promise.all([loadFetchTimes(db), loadReplaceTimes(db), mem ? loadContent(db, mem.id) : undefined]);
    setFetched(f); setReplaced(r); setMemoryText(m?.text ?? null);
    setSeenAt(await loadSeenTimes(db).catch(() => new Map<string, number>()));
    await markVisit(db, tree.length > 0);
  }, [markVisit]);

  // "Gezien" (4B): the current text becomes the baseline; the note leaves Wat is er veranderd.
  const seeAll = useCallback(async (ids: string[]): Promise<SeenSnapshot> => {
    const db = dbRef.current;
    if (!db || !ids.length) return [];
    try {
      const before = await markSeen(db, ids);
      setSeenAt(await loadSeenTimes(db));
      return before;
    } catch { return []; /* stays in the list; try again */ }
  }, []);
  /** Like seeAll, with a few seconds to take it back. */
  const seeAllUndoable = useCallback(async (ids: string[]) => {
    const before = await seeAll(ids);
    if (!before.length) return;
    say(before.length === 1 ? 'Als gezien gemarkeerd' : `${before.length} als gezien gemarkeerd`, () => {
      const db = dbRef.current;
      if (db) restoreSeen(db, before).then(() => loadSeenTimes(db)).then(setSeenAt).catch(() => {});
    });
  }, [seeAll, say]);

  const toggleFav = useCallback((id: string) => {
    const next = toggleFavorite(favList, id);
    setFavIds(next);
    const db = dbRef.current;
    if (db) within(saveFavorites(db, next), LOCAL_MS, undefined).catch(() => { /* stays starred for this session */ });
  }, [favList]);

  // Typing in Zoeken updates the URL in place: no history entry per letter, and focus stays in the field.
  const lastQuery = useRef(route.kind === 'search' ? route.q : '');
  const setQuery = useCallback((q: string) => {
    lastQuery.current = q;
    const r: Route = { kind: 'search', q };
    history.replaceState(history.state, '', urlFor(r));
    setRoute(r);
  }, []);

  // Remembered on the device, so Status still shows why the last try failed after a restart.
  const saveAttempt = useCallback(async (a: Attempt) => {
    setLastAttempt(a);
    try { if (dbRef.current) await within(dbRef.current.put('meta', a, 'lastAttempt'), LOCAL_MS, undefined); } catch { /* reading still works */ }
  }, []);

  // One path for both buttons. The popup call is the first thing that happens in the tap (Safari needs the gesture).
  // A sync always ends: every Drive request has a deadline, and the watchdog stops the run after
  // WATCHDOG_MS without progress. `busy` is cleared in `finally`, whatever happened.
  const runUpdate = useCallback(async (prompt: '' | 'consent') => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setNotice(null);
    setSyncSay('Bijwerken gestart.');
    outcome.current.asked = true;
    const at = Date.now();
    const mine = session.current;
    const stop = new AbortController();
    stopRef.current = stop;
    const stillMine = () => { if (session.current !== mine || stop.signal.aborted) throw new SyncStoppedError(); };
    try {
      if (prompt === 'consent' || !hasValidToken()) {
        if (!googleReady()) {
          // Offline at startup, so the Google script is missing. Load it now; the popup needs a fresh tap.
          log('Google-login nog niet geladen: nu laden');
          await loadGoogleScript();
          log('Google-login geladen');
          throw new NeedTapError();
        }
        log(prompt === 'consent' ? "popup-login (prompt='consent')" : "token verlopen: popup-login (prompt='')");
        await signInPopup(prompt);
        log('popup-login ok');
      }
      stillMine();
      if (!dbRef.current) {
        const opened = await within(openVault(), LOCAL_MS, null);
        if (!opened) throw new Error('de opslag op dit toestel reageert niet; sluit de app helemaal en open hem opnieuw');
        dbRef.current = opened;
      }
      stillMine();
      const db = dbRef.current;
      log('sync gestart');
      const stats: SyncStats = await withWatchdog((signal, ping) => {
        const step = (m: string) => { ping(m); log(m); };
        const drive = createDrive(accessToken, fetch, { signal, onEvent: step, onActivity: () => ping() });
        return runSync(drive, db, step, Date.now, { signal, onActivity: () => ping(), onProgress: (d, t) => report('drive', d, t) });
      }, WATCHDOG_MS, stop.signal);
      log(`sync klaar (${stats.mode === 'full' ? 'volledig' : 'incrementeel'}${stats.fullReason ? ', omdat ' + stats.fullReason : ''}) in ${(stats.durationMs / 1000).toFixed(1)} s: ${stats.md} md, ${stats.folders} mappen, ${stats.otherFiles} andere; `
        + `${stats.downloaded} gedownload, ${stats.skippedUnchanged} ongewijzigd, +${stats.added} ~${stats.modified} -${stats.removed}, ${stats.apiCalls} API-calls`
        + (stats.failedDownloads ? `, ${stats.failedDownloads} MISLUKT` : ''));
      outcome.current.fetched += stats.downloaded;
      if (stats.failedDownloads) { outcome.current.failed = true; setNotice(describeIncomplete(stats.failedDownloads)); }
      await saveAttempt({ at, ok: true, text: stats.failedDownloads ? describeIncomplete(stats.failedDownloads).text : '' });
      await within(reload(), LOCAL_MS, undefined);
    } catch (e: any) {
      if (session.current === mine) outcome.current.failed = true; // after signing out this run is nobody's
      if (e?.name === 'SyncStoppedError' || session.current !== mine) { log('sync gestopt'); setSyncSay('Bijwerken gestopt.'); return; }
      setSyncSay(''); // the notice card itself is the live message
      const n = describeSyncError(e);
      if (n.kind === 'auth') dropToken();
      setNotice(n);
      if (n.kind === 'tap') { log(n.text); return; } // not a failure: the popup just needs a fresh tap
      log('FOUT: ' + n.text + (e?.message && !n.text.includes(e.message) ? ` [${e.message}]` : ''));
      await saveAttempt({ at, ok: false, text: n.text });
    } finally {
      if (stopRef.current === stop) stopRef.current = null;
      if (session.current === mine) { busyRef.current = false; setBusy(false); }
      tick((x) => x + 1);
    }
  }, [log, reload, saveAttempt, report]);
  /**
   * GitHub needs no login window, so this also runs quietly at start and on return to the app.
   * Returns the error text, or null. Quiet runs do not complain about a missing connection.
   */
  const ghRunning = useRef<Promise<string | null> | null>(null);
  const runGithub = useCallback((link: GithubLink | null, quiet = false): Promise<string | null> => {
    if (!link) return Promise.resolve(null);
    if (ghRunning.current) return ghRunning.current;
    const mine = session.current;
    const stop = new AbortController();
    ghStop.current = stop;
    setGhBusy(true);
    const run = (async () => {
      try {
        dbRef.current ??= await within(openVault(), LOCAL_MS, null);
        const db = dbRef.current;
        if (!db) throw new Error('de opslag op dit toestel reageert niet; sluit de app helemaal en open hem opnieuw');
        const s = await withWatchdog((signal, ping) => {
          const step = (m: string) => { ping(m); log(m); };
          return runGithubSync(createGithub(link.repo, link.token, undefined, { signal, onEvent: step, onActivity: () => ping(), onProgress: (d, t) => report('github', d, t) }), db, step, Date.now, signal);
        }, WATCHDOG_MS, stop.signal);
        log(s.unchanged ? `GitHub: niets nieuws (${s.md} notities)` : `GitHub klaar in ${(s.durationMs / 1000).toFixed(1)} s: ${s.md} notities, ${s.downloaded} opgehaald, -${s.removed}, ${s.calls} verzoeken` + (s.failed ? `, ${s.failed} MISLUKT` : ''));
        if (session.current !== mine || stop.signal.aborted) return null;
        outcome.current.fetched += s.downloaded - s.failed;
        if (s.failed) { outcome.current.failed = true; setNotice(describeIncomplete(s.failed)); }
        await within(reload(), LOCAL_MS, undefined);
        return null;
      } catch (e: any) {
        if (session.current === mine) outcome.current.failed = true;
        if (e?.name === 'SyncStoppedError' || session.current !== mine) return null;
        const n = e instanceof TypeError ? { kind: 'error' as const, text: 'Geen verbinding met GitHub. Je notities blijven leesbaar.' } : describeSyncError(e);
        log('FOUT: ' + n.text);
        if (!quiet || e?.name === 'GithubAuthError' || e?.name === 'GithubAccessError') setNotice(n);
        // the caller is the key form: say what to do there, not "go to Status"
        return e?.name === 'GithubAuthError' ? 'GitHub wijst deze sleutel af. Controleer of je hem helemaal hebt gekopieerd.' : n.text;
      } finally {
        if (ghStop.current === stop) { ghStop.current = null; ghRunning.current = null; setGhBusy(false); }
      }
    })();
    ghRunning.current = run;
    return run;
  }, [log, reload, report]);

  // The key is only kept once GitHub accepted it.
  const connectGithub = useCallback(async (l: GithubLink) => {
    await ghRunning.current;
    const mine = session.current;
    const wrong = await runGithub(l);
    if (session.current !== mine) return null;
    if (wrong) { setNotice(null); return wrong; }
    saveGithub(l); setGhLink(l);
    return null;
  }, [runGithub]);
  const disconnectGithub = useCallback(async () => {
    setToast(null); // its "Herstel" would write back what is wiped here
    ghStop.current?.abort(new SyncStoppedError());
    await ghRunning.current;
    // Notes first, key last: when the app closes halfway, GitHub is still linked and unlinking can be repeated.
    // Holding `ghRunning` keeps a quiet sync from writing the notes back meanwhile.
    const db = dbRef.current;
    const wipe = (db ? forgetGithub(db) : Promise.resolve()).then(() => null);
    ghRunning.current = wipe;
    try { await wipe; } finally { ghRunning.current = null; }
    dropGithub(); setGhLink(null);
    await reload();
    log('GitHub ontkoppeld; notities van GitHub en de sleutel zijn van dit toestel gewist');
  }, [log, reload]);

  // Both sources at once. Drive goes first in the tap when it needs its login window.
  const update = useCallback(() => {
    const link = getGithub();
    outcome.current.asked = true;
    if (!link || usesDrive.current) void runUpdate(''); else setNotice(null);
    void runGithub(link);
  }, [runUpdate, runGithub]);
  const firstLogin = useCallback(() => runUpdate('consent'), [runUpdate]);

  // Always possible, also while a sync runs or hangs: it stops that sync first (H2a, 15-11: "Uitloggen" stayed blocked).
  const logout = useCallback(async () => {
    // only a run that is still going must end without a result message
    const wasSyncing = busyRef.current || ghStop.current !== null;
    session.current++;
    stopRef.current?.abort(new SyncStoppedError());
    stopRef.current = null;
    ghStop.current?.abort(new SyncStoppedError());
    ghStop.current = null; ghRunning.current = null; setGhBusy(false);
    dropGithub(); setGhLink(null); setGhHead(null); setAlias(new Map());
    revokeToken(); dropToken();
    const db = dbRef.current;
    dbRef.current = null;
    setNodes([]); setLastSyncAt(null); setLastAttempt(null); setNotice(null); setFavIds(undefined);
    setFetched(new Map()); setReplaced(new Map()); setMemoryText(null); setSince(undefined); setSeenAt(new Map()); setCounts(new Map());
    dropSearch(); lastQuery.current = '';
    outcome.current = { fetched: 0, failed: wasSyncing, asked: false }; setResult(null); setToast(null); setActionsFor(null); setTocOpen(false);
    busyRef.current = false; setBusy(false);
    const wiped = await wipeAll(db);
    log(wiped ? 'uitgelogd; lokale notities en caches gewist' : 'uitgelogd; het wissen van de opslag wordt bij de volgende start afgemaakt');
    go({ kind: 'home' }, true);
  }, [go, log]);

  // startup: open IndexedDB (no token needed), ask for persistent storage, sync only if the token is still valid
  useEffect(() => {
    (async () => {
      log(`Vault versie ${__BUILD__}`);
      try {
        if (await within(finishPendingWipe(), LOCAL_MS, false)) log('wissen van een eerdere uitlog afgemaakt');
        dbRef.current = await openVault();
        const persisted = await requestPersistence();
        log(`opslag blijvend: ${persisted === null ? 'onbekend (niet ondersteund)' : persisted ? 'ja' : 'nee (kan door iOS gewist worden)'}`);
        await reload();
      } catch (e: any) { log('IndexedDB: ' + e.message); }
      setReady(true);
      loadGoogleScript().catch((e) => log(e.message));
      addEventListener('online', () => { if (!googleReady()) loadGoogleScript().then(() => log('weer online: Google-login geladen'), () => {}); });
      if (hasValidToken()) { log('bestaand token gebruikt'); }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const startedSync = useRef(false);
  useEffect(() => {
    if (ready && !startedSync.current && hasValidToken()) { startedSync.current = true; void runUpdate(''); }
  }, [ready, runUpdate]);
  const lastQuiet = useRef(0);
  useEffect(() => {
    if (!ready) return;
    const quiet = () => {
      if (document.visibilityState !== 'visible' || Date.now() - lastQuiet.current < 60_000) return;
      lastQuiet.current = Date.now();
      void runGithub(getGithub(), true);
    };
    quiet();
    document.addEventListener('visibilitychange', quiet);
    addEventListener('online', quiet);
    return () => { document.removeEventListener('visibilitychange', quiet); removeEventListener('online', quiet); };
  }, [ready, runGithub]);

  /* --- top bar --- */
  // The bar may wrap to more rows at large text sizes (R2-14); the page padding follows its real height.
  const barRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = barRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => document.documentElement.style.setProperty('--bar-real', el.offsetHeight + 'px'));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  /* --- rendering --- */
  const pill: Pill = busy && (outcome.current.asked || !!progress?.total) ? { kind: 'busy', progress } : result ? { kind: 'done', text: result } : null;
  const hasData = nodes.length > 0;
  const expired = usesDrive.current && !hasValidToken();
  const github = { link: ghLink, head: ghHead, count: nodes.reduce((c, n) => c + (n.isMd && isGithubId(n.id) ? 1 : 0), 0), busy: ghBusy, connect: connectGithub, disconnect: disconnectGithub };
  const rootRoute: Route = { kind: 'folder', id: null };
  const screenFor = (route: Route): ReactNode => {
  let screen: ReactNode;
  if (!ready) screen = <p className="sub">Laden…</p>;
  else if (route.kind === 'sync') {
    screen = <SyncView nodes={nodes} lastSyncAt={lastSyncAt} lastAttempt={lastAttempt} busy={busy} lines={lines} update={update} login={firstLogin} logout={logout} github={github} />;
  } else if (!hasData) {
    screen = (
      <section>
        <h1>Vault</h1>
        <p className="sub">Nog geen notities op dit toestel. Log eenmalig in met Google om Life OS binnen te halen; daarna lees je ook zonder internet. Staat Life OS op GitHub? Koppel dat op Status.</p>
        <button className="btn" onClick={hasValidToken() ? update : firstLogin} disabled={busy}>{busy ? 'Bezig…' : hasValidToken() ? 'Bijwerken' : 'Inloggen met Google'}</button>
        {lines.length > 0 && <pre className="log">{lines.slice(-6).join('\n')}</pre>}
      </section>
    );
  } else if (route.kind === 'home') {
    screen = <HomeView favorites={favorites} home={home} go={go} status={wide ? null : { lastSyncAt, busy, expired, update }} />;
  } else if (route.kind === 'changes') {
    screen = <ChangesView home={home} go={go} />;
  } else if (route.kind === 'favorites') {
    screen = <FavoritesView favorites={favorites} go={go} />;
  } else if (route.kind === 'recent') {
    screen = <RecentView recent={recent} go={go} />;
  } else if (route.kind === 'search') {
    screen = <SearchView q={route.q} setQ={setQuery} version={version} byId={byId} noteCount={noteCount} go={go} onRendered={applyFocus} />;
  } else if (route.kind === 'note') {
    const n = nodeOf(route.id);
    screen = n && n.isMd
      ? <NoteView key={n.id} node={n} version={version} heading={route.heading} db={dbRef} index={index} byId={byId} go={go} goBack={goBack} onRendered={applyFocus} github={!!ghLink}
          starred={favList.includes(n.id)} onStar={() => toggleFav(n.id)} starHere={wide} update={update} busy={busy} onHeadings={setHeadings} since={since} seenMark={seenAt.get(n.id)} onSeen={async () => { await seeAll([n.id]); }} />
      : <Missing go={go} what="Deze notitie" />;
  } else {
    const folder = route.id ? nodeOf(route.id) : rootNode;
    screen = folder && folder.isFolder
      ? <FolderView key={folder.id} folder={folder} isRoot={folder === rootNode} kids={children.get(folder.id) ?? []} byId={byId} mdCount={mdCount} version={version} db={dbRef} go={go} goBack={goBack} />
      : <Missing go={go} what="Deze map" />;
  }
  return screen;
  };
  const screen = screenFor(route);

  const held = actionsFor ? nodeOf(actionsFor) : undefined;
  const heldFav = !!held && favList.includes(held.id);
  const heldFolder: Route = { kind: 'folder', id: held?.parent && byId.get(held.parent)?.parent ? held.parent : null };
  const actions = held && (
    <Sheet key={held.id} title={noteTitle(held)} sub={whereOf(held)} onClose={() => setActionsFor(null)}>
      {(close) => (
        <div className="list">
          <button className="crow act" onClick={() => close(() => { toggleFav(held.id); say(heldFav ? 'Uit favorieten gehaald' : 'Favoriet toegevoegd'); })}>
            <StarIcon on={heldFav} /><b>{heldFav ? 'Uit favorieten' : 'Favoriet maken'}</b>
          </button>
          {home.changes.some((c) => c.node.id === held.id) && (
            <button className="crow act" onClick={() => close(() => { void seeAllUndoable([held.id]); })}><SeenIcon /><b>Als gezien markeren</b></button>
          )}
          {urlFor(heldFolder) !== urlFor(route) && (
            <button className="crow act" onClick={() => close(() => go(heldFolder))}>
              <FolderIcon size={22} /><b>Toon in map</b>
            </button>
          )}
          <button className="crow act" onClick={() => close(() => { navigator.clipboard.writeText(held.path).then(() => say('Pad gekopieerd'), () => say('Kopiëren lukte niet')); })}>
            <ListIcon /><b>Kopieer pad</b>
          </button>
        </div>
      )}
    </Sheet>
  );
  const floats = <><SyncPill pill={pill} /><Toast toast={toast} dismiss={dismissToast} />{actions}</>;

  // iPad: the list column keeps the last list you opened (a folder, Thuis, Zoeken, …) next to the note.
  const listRef = useRef<Route | null>(null);
  if (isListRoute(route)) listRef.current = route;
  const noteParent = route.kind === 'note' ? byId.get(nodeOf(route.id)?.parent ?? '') : undefined;
  const listRoute: Route = listRef.current ?? (noteParent ? { kind: 'folder', id: noteParent.parent ? noteParent.id : null } : { kind: 'home' });
  const listPaneRef = useRef<HTMLElement>(null);
  const readPaneRef = useRef<HTMLElement>(null);
  const listKey = urlFor(listRoute);
  useLayoutEffect(() => { if (wide && !popped.current) listPaneRef.current?.scrollTo(0, 0); }, [listKey, wide]);
  // mark the open note in the list column
  const openId = route.kind === 'note' ? route.id : '';
  useEffect(() => {
    if (!wide) return;
    const pane = listPaneRef.current;
    if (!pane) return;
    pane.querySelectorAll('[aria-current="true"]').forEach((e) => e.removeAttribute('aria-current'));
    if (openId) pane.querySelectorAll(`[data-id="${CSS.escape(openId)}"]`).forEach((e) => e.setAttribute('aria-current', 'true'));
  });
  useLayoutEffect(() => { if (wide && !(route.kind === 'note' && route.heading)) readPaneRef.current?.scrollTo(0, 0); }, [route.kind, 'id' in route ? route.id : null, wide]);

  const shownNode = route.kind === 'note' || route.kind === 'folder' ? (route.id ? nodeOf(route.id) : undefined) : undefined;
  const showBack = ready && (route.kind === 'sync' || route.kind === 'recent' || route.kind === 'changes' || (!!shownNode && shownNode !== rootNode));
  const backTo: Route = route.kind === 'recent' || route.kind === 'changes' || route.kind === 'sync' ? { kind: 'home' }
    : shownNode?.parent && byId.get(shownNode.parent)?.parent ? { kind: 'folder', id: shownNode.parent } : rootRoute;

  const backName = backTo.kind === 'home' ? 'Thuis' : backTo.kind === 'folder' && backTo.id ? splitPrefix(byId.get(backTo.id)?.name ?? 'Map').label : 'Life OS';
  const barNote = ready && route.kind === 'note' && shownNode?.isMd ? shownNode : undefined;
  // the account button: on the start screen of each tab, and as long as there are no notes yet
  const tabRoot = route.kind !== 'sync' && (!hasData || route.kind === 'home' || route.kind === 'search' || (route.kind === 'folder' && (!route.id || shownNode === rootNode)));

  // Bottom tab bar (direction A prototype): a note keeps the tab it was opened from.
  const tabRef = useRef<Tab>('home');
  const tab = tabOf(route, tabRef.current);
  tabRef.current = tab;
  const onTab = (t: Tab) => {
    const r: Route = t === 'home' ? { kind: 'home' } : t === 'folders' ? rootRoute : { kind: 'search', q: lastQuery.current };
    if (urlFor(r) === location.pathname + location.search) { window.scrollTo({ top: 0, behavior: scrollBehavior() }); return; }
    go(r, false, 'fade');
  };
  const showTabs = ready && hasData;
  useBarFollow(showTabs && !wide && route.kind === 'note', route.kind === 'note' ? route.id : '');
  const tabsRef = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const el = tabsRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => document.documentElement.style.setProperty('--tabs-real', el.offsetHeight + 'px'));
    ro.observe(el);
    return () => ro.disconnect();
  }, [showTabs]);

  // Page title per screen, and a polite announcement after a route change (R2-12/13).
  const title = !ready ? 'Vault' : screenTitle(route, route.kind === 'note' || route.kind === 'folder' ? (route.id ? nodeOf(route.id) : rootNode ?? undefined) : undefined, hasData);
  const screenName = title.replace(/ – Vault$/, '');
  // the name on the back button, looked up now, so it is gone when the notes are
  const cameFrom = (): string | null => {
    const url: unknown = history.state?.depth > 0 ? history.state.back : null;
    if (!hasData || typeof url !== 'string' || !url.startsWith('/')) return null;
    const u = new URL(url, location.origin);
    const r = parseRoute(u.pathname, u.hash, u.search);
    const item = r.kind === 'note' || r.kind === 'folder' ? (r.id ? nodeOf(r.id) : rootNode ?? undefined) : undefined;
    if ((r.kind === 'note' || r.kind === 'folder') && !item) return null;
    return screenTitle(r, item, hasData).replace(/ – Vault$/, '');
  };
  const [routeSay, setRouteSay] = useState('');
  const firstTitle = useRef(true);
  useEffect(() => {
    document.title = title;
    if (firstTitle.current) { firstTitle.current = false; return; }
    setRouteSay(screenName + ' geopend');
  }, [title]);

  if (wide && ready && hasData) {
    const openSearch = () => {
      if (listRoute.kind !== 'search') go({ kind: 'search', q: lastQuery.current });
      requestAnimationFrame(() => document.querySelector<HTMLInputElement>('#listpane input[type=search]')?.focus());
    };
    return (
      <div className={'wideapp' + (sidebarFixed ? ' fixed' : ' overlay') + (menuOpen ? ' open' : '')}
        style={{ '--side-w': columns.widths.side + 'px', '--list-w': columns.widths.list + 'px' } as CSSProperties}>
        {(() => {
          const sidebar = (
            <Sidebar route={route} listRoute={listRoute} go={(r, replace) => go(r, replace, 'fade')} root={rootNode} children={children} byId={byId} mdCount={mdCount}
              favoriteCount={favorites.length} changeCount={home.changes.length} noteCount={noteCount}
              lastSyncAt={lastSyncAt} busy={busy} expired={expired} update={update} openSearch={openSearch} />
          );
          return sidebarFixed ? sidebar : <Drawer open={menuOpen} onClose={() => setMenuOpen(false)}>{sidebar}</Drawer>;
        })()}
        {sidebarFixed && <Divider col="side" label="Breedte van de zijbalk" width={columns.widths.side} max={maxFor('side', layout, columns.widths, columns.viewport)} set={columns.set} />}
        <section id="listpane" className="listpane" aria-label="Lijst" ref={listPaneRef}>
          {!sidebarFixed && (
            <div className="panebar">
              <button className="chip icon" onClick={() => setMenuOpen(true)} aria-label="Toon navigatie" aria-expanded={menuOpen}><MenuIcon /></button>
            </div>
          )}
          {screenFor(listRoute)}
        </section>
        <Divider col="list" label="Breedte van de lijst" width={columns.widths.list} max={maxFor('list', layout, columns.widths, columns.viewport)} set={columns.set} />
        <main id="main" className="readpane" ref={readPaneRef}>
          <div className="panebar">
            <span className="sp" />
            {!sidebarFixed && <button className="chip accent" onClick={update} disabled={busy} aria-label="Notities bijwerken">{busy ? 'Bezig…' : expired ? 'Inloggen' : 'Bijwerken'}</button>}
            <button className="chip" onClick={() => go({ kind: 'sync' })} aria-label="Sync-status en log">Status</button>
          </div>
          {notice && <Notice notice={notice} busy={busy} retry={update} dismiss={() => setNotice(null)} />}
          {isListRoute(route) ? <EmptyNote /> : screen}
        </main>
        {floats}
        <div className="sr" aria-live="polite" aria-atomic="true">{routeSay}</div>
        <div className="sr" role="status" aria-atomic="true">{syncSay}</div>
      </div>
    );
  }

  return (
    <div className={'app' + (showTabs ? ' with-tabs' : '')}>
      <TopBar barRef={barRef} title={screenName}
        back={showBack ? { label: cameFrom() ?? backName, go: () => goBack(backTo) } : null}>
        {ready && route.kind === 'home' && hasData && (
          <button className={'barbtn glass' + (busy ? ' busy' : '')} onClick={update} disabled={busy} aria-label="Notities bijwerken"><SyncIcon /></button>
        )}
        {barNote && (
          <button className={'barbtn glass star' + (favList.includes(barNote.id) ? ' on' : '')} onClick={() => toggleFav(barNote.id)} aria-pressed={favList.includes(barNote.id)} aria-label="Favoriet"><StarIcon on={favList.includes(barNote.id)} /></button>
        )}
        {ready && tabRoot && <button className="barbtn glass" onClick={() => go({ kind: 'sync' })} aria-label="Account en status"><AccountIcon /></button>}
      </TopBar>
      {notice && ready && <Notice notice={notice} busy={busy} retry={update} dismiss={() => setNotice(null)} />}
      <main id="main">{screen}</main>
      {showTabs && <TabBar tab={tab} onTab={onTab} barRef={tabsRef} />}
      {showTabs && route.kind === 'note' && headings.length > 1 && (
        <button className="fab glass" onClick={() => setTocOpen(true)} aria-haspopup="dialog"><ListIcon />Inhoud</button>
      )}
      {tocOpen && (
        <Sheet title="Inhoud" sub={screenName} onClose={() => setTocOpen(false)}>
          {(close) => (
            <div className="list">
              {headings.map((h) => (
                <button key={h.id} className={'crow toc l' + h.level} onClick={() => close(() => goToHeading(h.id, true))}>
                  <span className="ct">{h.text}</span><Chevron />
                </button>
              ))}
            </div>
          )}
        </Sheet>
      )}
      {floats}
      <div className="sr" aria-live="polite" aria-atomic="true">{routeSay}</div>
      <div className="sr" role="status" aria-atomic="true">{syncSay}</div>
    </div>
  );
}
