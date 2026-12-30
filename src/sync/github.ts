// Read-only GitHub client. GitHub allows these calls straight from the browser (CORS), so there is no server.
// Texts and dates go through GraphQL in batches: one request per 50 notes instead of one per note.
import { guard, mapLimit, throwIfAborted } from './drive';

const API = 'https://api.github.com';
export const GH_BATCH = 50;
/** GitHub cuts off a GraphQL answer that gets too big, so a batch also ends at this many bytes. */
export const GH_BATCH_BYTES = 800_000;
const PARALLEL = 3;
const TIMEOUT_MS = 30_000;
const ATTEMPTS = 3;

export class GithubAuthError extends Error {
  constructor() { super('GitHub-sleutel afgewezen'); this.name = 'GithubAuthError'; }
}
export class GithubAccessError extends Error {
  constructor(repo: string) { super(`geen toegang tot ${repo}`); this.name = 'GithubAccessError'; }
}
export class GithubError extends Error {
  constructor(msg: string, public retryable = false) { super(msg); this.name = 'GithubError'; }
}

export interface GhEntry { path: string; type: 'blob' | 'tree' | 'commit'; sha: string; size?: number }

export interface Github {
  readonly repo: string;
  readonly calls: number;
  head(): Promise<string>;
  tree(commit: string): Promise<GhEntry[]>;
  /** Text per blob sha; a blob that is not text (or could not be read) is left out. */
  texts(blobs: { sha: string; size: number }[]): Promise<Map<string, string>>;
  /** Date of the last commit that touched each path. */
  dates(commit: string, paths: string[]): Promise<Map<string, string>>;
}

export interface GithubOptions {
  signal?: AbortSignal; onEvent?: (m: string) => void; onActivity?: () => void;
  /** Note texts fetched and to fetch, for the progress on screen. */
  onProgress?: (done: number, total: number) => void;
  timeoutMs?: number; sleep?: (ms: number) => Promise<void>;
}

export function batches<T>(items: T[], size: (t: T) => number): T[][] {
  const out: T[][] = [];
  let cur: T[] = [], bytes = 0;
  for (const it of items) {
    if (cur.length && (cur.length >= GH_BATCH || bytes + size(it) > GH_BATCH_BYTES)) { out.push(cur); cur = []; bytes = 0; }
    cur.push(it); bytes += size(it);
  }
  if (cur.length) out.push(cur);
  return out;
}

export function createGithub(repo: string, token: string, fetchImpl: typeof fetch = (...a) => fetch(...a), o: GithubOptions = {}): Github {
  const [owner, name] = repo.split('/');
  const base = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`;
  const wait = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const timeoutMs = o.timeoutMs ?? TIMEOUT_MS;
  let calls = 0;

  async function once(url: string, body: string | undefined, raw: boolean, signal: AbortSignal): Promise<any> {
    calls++;
    const r = await fetchImpl(API + url, {
      method: body ? 'POST' : 'GET', body, signal, cache: 'no-store',
      headers: { Authorization: 'Bearer ' + token, Accept: raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
    });
    if (r.ok) return raw ? r.text() : r.json();
    if (r.status === 401) throw new GithubAuthError();
    const text = (await r.text()).slice(0, 300);
    const limited = r.status === 429 || (r.status === 403 && /rate limit/i.test(text));
    if (!limited && (r.status === 403 || r.status === 404)) throw new GithubAccessError(repo);
    if (limited) throw new GithubError('limiet van GitHub bereikt, probeer het over een uur opnieuw');
    throw new GithubError(`GitHub ${r.status}`, r.status >= 500);
  }

  async function request(url: string, label: string, body?: string, raw = false): Promise<any> {
    for (let attempt = 1; ; attempt++) {
      throwIfAborted(o.signal);
      const ctrl = new AbortController();
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<never>((_, reject) => {
        timer = setTimeout(() => { ctrl.abort(); reject(new GithubError(`${label}: geen antwoord binnen ${Math.round(timeoutMs / 1000)} s`, true)); }, timeoutMs);
      });
      late.catch(() => {});
      const stop = () => ctrl.abort();
      o.signal?.addEventListener('abort', stop, { once: true });
      const run = once(url, body, raw, ctrl.signal);
      run.catch(() => {});
      try {
        const out = await guard(Promise.race([run, late]), o.signal);
        o.onActivity?.();
        return out;
      } catch (e: any) {
        if (o.signal?.aborted) throw o.signal.reason;
        const retry = e instanceof TypeError || (e instanceof GithubError && e.retryable);
        if (!retry || attempt >= ATTEMPTS) throw e;
        o.onEvent?.(`${label}: poging ${attempt}/${ATTEMPTS} mislukt (${e.message})`);
        await guard(wait(500 * 2 ** attempt), o.signal);
      } finally {
        clearTimeout(timer);
        o.signal?.removeEventListener('abort', stop);
      }
    }
  }

  async function graphql(selection: string, label: string): Promise<any> {
    const query = `query($o:String!,$n:String!){repository(owner:$o,name:$n){${selection}}}`;
    const d = await request('/graphql', label, JSON.stringify({ query, variables: { o: owner, n: name } }));
    if (d.data?.repository) return d.data.repository;
    if (d.errors?.some((e: any) => e.type === 'NOT_FOUND' || e.type === 'FORBIDDEN')) throw new GithubAccessError(repo);
    throw new GithubError(`${label}: ${d.errors?.[0]?.message ?? 'leeg antwoord'}`);
  }

  return {
    repo,
    get calls() { return calls; },
    // one-item list: the newest commit on the default branch, without its (large) diff
    async head() {
      const d = await request(`${base}/commits?per_page=1`, 'laatste versie');
      if (!d[0]?.sha) throw new GithubError('de repo is leeg');
      return d[0].sha;
    },
    async tree(commit) {
      const d = await request(`${base}/git/trees/${commit}?recursive=1`, 'mappen');
      // half a list would look like deleted notes, so stop instead
      if (d.truncated) throw new GithubError('de repo is te groot om in één keer te lezen');
      return d.tree;
    },
    async texts(blobs) {
      const out = new Map<string, string>();
      const cut: string[] = [];
      let done = 0;
      o.onProgress?.(0, blobs.length);
      await mapLimit(batches(blobs, (b) => b.size), PARALLEL, async (part) => {
        const d = await graphql(part.map((b, i) => `a${i}:object(oid:"${b.sha}"){...on Blob{text isTruncated isBinary}}`).join(' '), 'notities');
        part.forEach((b, i) => {
          const v = d['a' + i];
          if (v?.isTruncated) cut.push(b.sha);
          else if (typeof v?.text === 'string' && !v.isBinary) out.set(b.sha, v.text);
        });
        done += part.length;
        o.onProgress?.(done, blobs.length);
        o.onEvent?.(`GitHub: ${done}/${blobs.length} notities`);
      });
      await mapLimit(cut, PARALLEL, async (sha) => { out.set(sha, await request(`${base}/git/blobs/${sha}`, 'lange notitie', undefined, true)); });
      return out;
    },
    async dates(commit, paths) {
      const out = new Map<string, string>();
      await mapLimit(batches(paths, () => 0), PARALLEL, async (part) => {
        const d = await graphql(`object(oid:"${commit}"){...on Commit{${part.map((p, i) => `a${i}:history(first:1,path:${JSON.stringify(p)}){nodes{committedDate}}`).join(' ')}}}`, 'datums');
        part.forEach((p, i) => { const at = d.object?.['a' + i]?.nodes?.[0]?.committedDate; if (at) out.set(p, at); });
      });
      return out;
    },
  };
}
