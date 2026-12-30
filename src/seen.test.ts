import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { openDB } from 'idb';
import { openVault } from './sync/db';
import { runSync } from './sync/sync';
import { seed } from './sync/fakeDrive';
import { baselineOf, changeCounts, changeOf, lineDiff, loadSeenTimes, markSeen, restoreSeen } from './seen';
import { changedNotes } from './home';
import type { ContentRecord, PreviousRecord, SeenRecord, TreeNode } from './sync/types';

let n = 0;
const open = () => openVault('seen-test-' + n++);

describe('regels vergelijken', () => {
  it('toegevoegd, verwijderd, context en weggelaten stukken', () => {
    const a = ['kop', 'een', 'twee', 'drie', 'vier', 'vijf', 'zes'].join('\n');
    const b = ['kop', 'een', 'TWEE', 'drie', 'vier', 'vijf', 'zes', 'zeven'].join('\n');
    const d = lineDiff(a, b);
    expect([d.added, d.removed]).toEqual([2, 1]);
    expect(d.lines.map((l) => (l.kind === 'gap' ? '…' : l.kind[0] + ':' + l.text))).toEqual(['c:een', 'd:twee', 'a:TWEE', 'c:drie', '…', 'c:zes', 'a:zeven']);
  });
  it('gelijke tekst geeft geen regels; Windows-regeleinden tellen niet', () => {
    expect(lineDiff('a\nb\n', 'a\r\nb').lines).toEqual([]);
  });
  it('lange wijziging wordt afgekapt', () => {
    const d = lineDiff('', Array.from({ length: 500 }, (_, i) => 'r' + i).join('\n'), 1, 50);
    expect(d.added).toBe(500);
    expect(d.lines.length).toBe(51);
    expect(d.lines.at(-1)!.kind).toBe('gap');
  });
});

describe('basis om mee te vergelijken', () => {
  const c = (text: string): ContentRecord => ({ id: 'x', text, md5Checksum: text, modifiedTime: '', fetchedAt: 10 });
  const seen: SeenRecord = { id: 'x', text: 'A', md5Checksum: 'A', at: 1 };
  const prev: PreviousRecord = { id: 'x', text: 'B', md5Checksum: 'B', modifiedTime: '', replacedAt: 10 };
  it('gezien gaat voor vorige versie; vorige versie alleen als hij na het startpunt verving', () => {
    expect(baselineOf(seen, prev, 5)).toBe('A');
    expect(baselineOf(undefined, prev, 5)).toBe('B');
    expect(baselineOf(undefined, prev, 20)).toBeNull();
    expect(baselineOf(undefined, undefined, 5)).toBeNull();
  });
  it('niets te tonen als de tekst gelijk is aan wat je zag', () => {
    expect(changeOf(c('A'), seen, prev, 5)).toBeNull();
    expect(changeOf(c('C'), seen, prev, 5)!.added).toBe(1);
  });
});

describe('met de sync (R2: A → B → C zonder gezien)', () => {
  it('twee syncs zonder gezien: vergelijking blijft tegen A, niet tegen B', async () => {
    const d = seed(), db = await open();
    await runSync(d, db);
    const A = (await db.get('content', 'mem-werk')).text;
    d.setText('mem-werk', A + '\nregel B');
    await runSync(d, db);
    d.setText('mem-werk', A + '\nregel B\nregel C');
    await runSync(d, db);
    const s = (await db.get('seen', 'mem-werk')) as SeenRecord;
    expect(s.text).toBe(A);
    const diff = changeOf(await db.get('content', 'mem-werk'), s, await db.get('previous', 'mem-werk'), 0)!;
    expect(diff.lines.filter((l) => l.kind === 'add').map((l) => l.text)).toEqual(['regel B', 'regel C']);
  });
  it('gezien: daarna alleen nieuwe regels; terug naar de geziene tekst = niets', async () => {
    const d = seed(), db = await open();
    await runSync(d, db);
    const A = (await db.get('content', 'mem-werk')).text;
    d.setText('mem-werk', A + '\nB');
    await runSync(d, db);
    await markSeen(db, ['mem-werk'], 999);
    d.setText('mem-werk', A + '\nB\nC');
    await runSync(d, db);
    const counts = await changeCounts(db, ['mem-werk'], 0);
    expect(counts.get('mem-werk')).toEqual({ added: 1, removed: 0 });
    d.setText('mem-werk', A + '\nB');
    await runSync(d, db);
    expect((await changeCounts(db, ['mem-werk'], 0)).size).toBe(0);
  });
  it('alleen metadata gewijzigd (hernoemd): geen basis, niets in de lijst', async () => {
    const d = seed(), db = await open();
    await runSync(d, db);
    d.rename('mem-werk', 'Werk-memory.md');
    await runSync(d, db);
    expect(await db.get('seen', 'mem-werk')).toBeUndefined();
  });
  it('verwijderde notitie verliest zijn basis', async () => {
    const d = seed(), db = await open();
    await runSync(d, db);
    d.setText('prof', '# nieuw');
    await runSync(d, db);
    expect(await db.get('seen', 'prof')).toBeDefined();
    d.remove('prof');
    await runSync(d, db);
    expect(await db.get('seen', 'prof')).toBeUndefined();
  });
  it('mislukte download zet geen basis', async () => {
    const d = seed(), db = await open();
    await runSync(d, db);
    d.setText('prof', '# nieuw');
    d.failDownload.add('prof');
    await runSync(d, db);
    expect(await db.get('seen', 'prof')).toBeUndefined();
  });
  it('gezien haalt de notitie uit Wat is er veranderd, een latere wijziging zet hem terug', async () => {
    const d = seed(), db = await open();
    await runSync(d, db, undefined, () => 100);
    d.setText('prof', '# v2');
    await runSync(d, db, undefined, () => 200);
    const tree = (await db.getAll('tree')) as TreeNode[];
    const byId = new Map(tree.map((t) => [t.id, t]));
    const fetched = new Map(((await db.getAll('content')) as ContentRecord[]).map((c) => [c.id, c.fetchedAt]));
    const list = () => changedNotes(fetched, new Map(), byId, 150).filter((c) => !((seenAt.get(c.node.id) ?? -1) >= c.at));
    let seenAt = await loadSeenTimes(db);
    expect(list().map((c) => c.node.id)).toEqual(['prof']);
    await markSeen(db, ['prof'], 300);
    seenAt = await loadSeenTimes(db);
    expect(list()).toEqual([]);
    fetched.set('prof', 400);
    expect(list().map((c) => c.node.id)).toEqual(['prof']);
  });
});

describe('nieuwere versie van de app', () => {
  it('een open verbinding laat los als een andere tab wil upgraden of wissen', async () => {
    await openVault('vc-test'); // left open on purpose
    const { deleteDB } = await import('idb');
    const r = await Promise.race([deleteDB('vc-test').then(() => 'gewist'), new Promise((res) => setTimeout(() => res('blijft hangen'), 1000))]);
    expect(r).toBe('gewist');
  });
});

describe('database-upgrade 1 → 2', () => {
  it('bestaande notities blijven, de nieuwe opslag komt erbij', async () => {
    const name = 'upgrade-test';
    const v1 = await openDB(name, 1, { upgrade(db) { for (const s of ['tree', 'content', 'previous']) db.createObjectStore(s, { keyPath: 'id' }); db.createObjectStore('meta'); } });
    await v1.put('content', { id: 'a', text: 'hallo', md5Checksum: 'm', modifiedTime: '', fetchedAt: 1 });
    await v1.put('meta', 'root', 'rootId');
    v1.close();
    const db = await openVault(name);
    expect(db.version).toBe(2);
    expect((await db.get('content', 'a')).text).toBe('hallo');
    expect(await db.get('meta', 'rootId')).toBe('root');
    expect(db.objectStoreNames.contains('seen')).toBe(true);
    db.close();
  });
});

describe('herstel na "Alles gezien"', () => {
  it('zet de oude basis terug, en haalt een nieuwe weer weg', async () => {
    const db = await open();
    await db.put('content', { id: 'a', text: 'nieuw', md5Checksum: '2', modifiedTime: '', fetchedAt: 5 });
    await db.put('content', { id: 'b', text: 'b', md5Checksum: 'b', modifiedTime: '', fetchedAt: 5 });
    await db.put('seen', { id: 'a', text: 'oud', md5Checksum: '1', at: 1 });
    const before = await markSeen(db, ['a', 'b', 'weg'], 9);
    expect((await db.get('seen', 'a')).text).toBe('nieuw');
    await restoreSeen(db, before);
    expect(await db.get('seen', 'a')).toEqual({ id: 'a', text: 'oud', md5Checksum: '1', at: 1 });
    expect(await db.get('seen', 'b')).toBeUndefined();
  });
});
