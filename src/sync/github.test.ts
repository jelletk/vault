import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import type { IDBPDatabase } from 'idb';
import { FakeDrive } from './fakeDrive';
import { FakeGithub } from './fakeGithub';
import { GH_BATCH, batches, createGithub } from './github';
import { DATES_FILE, GH_TREE, forgetGithub, runGithubSync } from './githubSync';
import { TRIAL_FOLDER, externalUrl, followFavorites, ghId, mergeTrees } from './source';
import { buildLinkIndex, resolveWikilink } from './links';
import { loadContent, loadMerged, loadPrevious, loadSeen, openVault } from './db';
import { runSync } from './sync';
import { checkGithub } from '../github';
import type { TreeNode } from './types';

let gh: FakeGithub, db: IDBPDatabase, n = 0;
const sync = (at = 1000) => runGithubSync(createGithub(gh.repo, 't', gh.fetch, { sleep: async () => {} }), db, () => {}, () => at);
const node = async (p: string) => ((await db.get('meta', GH_TREE)) as TreeNode[]).find((x) => x.path === p);
beforeEach(async () => { gh = new FakeGithub(); db = await openVault('gh' + n++); });

describe('GitHub sync', () => {
  it('fetches notes with accents and quotes in the path, and their dates', async () => {
    gh.put('02 Areas/Financiën/a "b".md', 'crème', '2026-05-01T00:00:00Z');
    gh.put('foto.jpg', 'x');
    expect(await sync()).toMatchObject({ md: 1, downloaded: 1, failed: 0 });
    expect((await loadContent(db, ghId('o/r', '02 Areas/Financiën/a "b".md')))?.text).toBe('crème');
    expect((await node('02 Areas/Financiën/a "b".md'))?.modifiedTime).toBe('2026-05-01T00:00:00Z');
    expect(gh.requests.filter((r) => /POST/.test(r))).toHaveLength(2);
  });
  it('asks once when nothing changed, and only the changed note otherwise', async () => {
    gh.put('a.md', 'een'); gh.put('b.md', 'twee'); await sync();
    gh.requests = [];
    expect((await sync()).unchanged).toBe(true);
    expect(gh.requests).toHaveLength(1);
    gh.put('a.md', 'een!'); 
    expect(await sync(2000)).toMatchObject({ downloaded: 1 });
    const id = ghId('o/r', 'a.md');
    expect((await loadPrevious(db, id))?.text).toBe('een');
    expect((await loadSeen(db, id))?.text).toBe('een');
  });
  it('keeps the date from before the move until the text changes', async () => {
    gh.put('a.md', 'oud', '2026-12-31T00:00:00Z');
    gh.put(DATES_FILE, JSON.stringify({ 'a.md': { sha: gh.sha('oud'), date: '2026-03-03T00:00:00Z' } }));
    await sync();
    expect((await node('a.md'))?.modifiedTime).toBe('2026-03-03T00:00:00Z');
    gh.put('a.md', 'nieuw', '2027-01-05T00:00:00Z'); await sync();
    expect((await node('a.md'))?.modifiedTime).toBe('2027-01-05T00:00:00Z');
  });
  it('a rename keeps the date and drops the old id', async () => {
    gh.put('a.md', 'tekst', '2026-02-02T00:00:00Z'); await sync();
    gh.remove('a.md'); gh.put('b.md', 'tekst', '2027-01-01T00:00:00Z');
    expect(await sync()).toMatchObject({ removed: 1 });
    expect((await node('b.md'))?.modifiedTime).toBe('2026-02-02T00:00:00Z');
  });
  it('reads a cut-off note separately; an unreadable one counts as failed and is retried', async () => {
    gh.put('lang.md', 'lang'); gh.cut.add(gh.sha('lang')); gh.put('raar.md', 'raar'); gh.binary.add(gh.sha('raar'));
    expect(await sync()).toMatchObject({ downloaded: 1, failed: 1 });
    gh.binary.clear();
    expect(await sync()).toMatchObject({ downloaded: 1, failed: 0 });
  });
  it.each([[401, 'GithubAuthError'], [404, 'GithubAccessError'], [403, 'GithubAccessError'], [500, 'GithubError']])('status %i leaves the stored notes alone', async (status, name) => {
    gh.put('a.md', 'een'); await sync(); gh.put('a.md', 'twee'); gh.status = status;
    await expect(sync()).rejects.toMatchObject({ name });
    expect((await loadContent(db, ghId('o/r', 'a.md')))?.text).toBe('een');
  });
  it('stops on half a list instead of deleting notes', async () => {
    gh.put('a.md', 'een'); await sync(); gh.put('b.md', 'x'); gh.truncated = true;
    await expect(sync()).rejects.toThrow('te groot');
    expect(await loadContent(db, ghId('o/r', 'a.md'))).toBeTruthy();
  });
  it('a stopped sync writes nothing', async () => {
    gh.put('a.md', 'een'); const c = new AbortController(); c.abort(new Error('stop'));
    await expect(runGithubSync(createGithub('o/r', 't', gh.fetch), db, () => {}, Date.now, c.signal)).rejects.toThrow('stop');
    expect(await db.get('meta', GH_TREE)).toBeUndefined();
  });
  it('splits batches by count and size', () => {
    expect(batches(Array(GH_BATCH + 1).fill(1), () => 1).map((b) => b.length)).toEqual([GH_BATCH, 1]);
    expect(batches([1, 2], () => 700_000)).toHaveLength(2);
  });
});

describe('Drive and GitHub together', () => {
  async function both() {
    const d = new FakeDrive();
    d.put('root', 'Life OS', 'myroot', { folder: true });
    d.put('fin', 'Financiën'.normalize('NFD'), 'root', { folder: true });
    d.put('d1', 'MEMORY.md', 'fin', { text: 'oud op Drive' });
    d.put('d2', 'gegevens.md', 'fin', { text: 'bedragen' });
    gh.put('Financiën/MEMORY.md', 'nieuw op GitHub'); gh.put('Projecten/plan.md', 'plan');
    return d;
  }
  it('one folder per path, GitHub wins for the same file, and a Drive sync keeps GitHub notes', async () => {
    const d = await both();
    await runSync(d, db); await sync(); d.setText('d2', 'nieuwe bedragen'); await runSync(d, db);
    const m = await loadMerged(db);
    expect(m.nodes.filter((x) => x.isFolder)).toHaveLength(3);
    const kids = m.nodes.filter((x) => x.parent === 'fin').map((x) => x.id).sort();
    expect(kids).toEqual(['d2', ghId('o/r', 'Financiën/MEMORY.md')]);
    expect(m.nodes.filter((x) => x.parent === null)).toHaveLength(1);
    expect((await loadContent(db, kids[1]))?.text).toBe('nieuw op GitHub');
    expect((await loadContent(db, 'd2'))?.text).toBe('nieuwe bedragen');
    expect(followFavorites(['d1', 'd2'], m)).toEqual([kids[1], 'd2']);
  });
  it('unlinking removes only GitHub; the Drive note and favorite come back', async () => {
    const d = await both(); await runSync(d, db); await sync(); await forgetGithub(db);
    const m = await loadMerged(db);
    expect(m.nodes.some((x) => x.id.startsWith('gh:'))).toBe(false);
    expect((await db.getAllKeys('content')).sort()).toEqual(['d1', 'd2']);
    expect(followFavorites([ghId('o/r', 'Financiën/MEMORY.md')], m)).toEqual(['d1']);
  });
  it('a trial repo gets its own folder and hides nothing', async () => {
    gh = new FakeGithub('o/life-os-proef');
    const d = await both(); d.put('m', 'MEMORY.md', 'root', { text: 'echt' }); gh.put('MEMORY.md', 'nep');
    await runSync(d, db); await sync();
    const { nodes, alias } = await loadMerged(db);
    expect(alias.size).toBe(0);
    expect(nodes.filter((x) => x.parent === null).map((x) => x.id)).toEqual(['root']);
    expect(nodes.filter((x) => x.parent === 'root').map((x) => x.name).sort()).toEqual(['Financiën'.normalize('NFD'), 'MEMORY.md', TRIAL_FOLDER].sort());
    const ids = new Set(nodes.map((x) => x.id));
    expect(ids.size).toBe(nodes.length);
    expect(nodes.every((x) => x.parent === null || ids.has(x.parent))).toBe(true);
    const nep = nodes.find((x) => x.path === TRIAL_FOLDER + '/MEMORY.md')!;
    expect((await loadContent(db, nep.id))?.text).toBe('nep');
    expect(externalUrl(nep.id)).toBe('https://github.com/o/life-os-proef/blob/HEAD/MEMORY.md');
    const idx = buildLinkIndex(nodes);
    expect(resolveWikilink('MEMORY', '02 Areas/Werk/x.md', idx).node?.id).toBe('m');
    expect(resolveWikilink('MEMORY', nep.path, idx).node?.id).toBe(nep.id);
    await forgetGithub(db);
    expect((await loadMerged(db)).nodes.some((x) => x.path.startsWith(TRIAL_FOLDER))).toBe(false);
  });
  it('a trial repo also works without Drive', async () => {
    gh = new FakeGithub('o/life-os-proef'); gh.put('A/b.md', 'x'); await sync();
    const { nodes } = await loadMerged(db);
    expect(nodes.map((x) => x.path).sort()).toEqual(['', TRIAL_FOLDER, TRIAL_FOLDER + '/A', TRIAL_FOLDER + '/A/b.md']);
  });
  it('works with only one of the two', () => {
    expect(mergeTrees([], []).nodes).toEqual([]);
  });
});

it('links and key check', () => {
  expect(externalUrl(ghId('o/r', '01 A/b c.pdf'))).toBe('https://github.com/o/r/blob/HEAD/01%20A/b%20c.pdf');
  expect(externalUrl('abc')).toContain('drive.google.com');
  expect(checkGithub('o/r', 'ghp_abc')).toContain('meer dan één repo');
  expect(checkGithub('o', 'github_pat_a1')).toContain('eigenaar/naam');
  expect(checkGithub('o/r', 'github_pat_a1')).toBeNull();
});
