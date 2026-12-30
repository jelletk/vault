import { describe, expect, it } from 'vitest';
import 'fake-indexeddb/auto';
import { VISIT_GAP_MS, changedNotes, loadFetchTimes, loadReplaceTimes, loadVisit, nextVisit, parseActiveProjects, resolveProjects, saveVisit, dayGroup } from './home';
import { openVault } from './sync/db';
import type { TreeNode } from './sync/types';

const node = (id: string, path: string, isFolder = false): TreeNode => ({
  id, name: path.split('/').pop() || 'Life OS', mimeType: '', parent: path ? 'root' : null, isFolder, isMd: !isFolder && path.endsWith('.md'),
  modifiedTime: '2026-11-20T00:00:00Z', md5Checksum: id, size: 0, path,
});
const MIN = 60_000;

describe('bezoeken', () => {
  it('eerste keer zonder data: nog geen startpunt, dus de eerste download telt niet als wijziging', () => {
    expect(nextVisit({}, 1000, false)).toEqual({ lastSeenAt: 1000 });
    expect(nextVisit({ lastSeenAt: 1000 }, 2000, true)).toEqual({ changesSince: 2000, lastSeenAt: 2000 });
  });
  it('kort weg = zelfde bezoek, lang weg = nieuw bezoek vanaf het einde van het vorige', () => {
    const s = { changesSince: 0, lastSeenAt: 100 * MIN };
    expect(nextVisit(s, 100 * MIN + 5 * MIN, true)).toEqual({ changesSince: 0, lastSeenAt: 105 * MIN });
    expect(nextVisit(s, 100 * MIN + VISIT_GAP_MS, true)).toEqual({ changesSince: 100 * MIN, lastSeenAt: 100 * MIN + VISIT_GAP_MS });
  });
  it('bewaart in IndexedDB', async () => {
    const db = await openVault('visit-test');
    expect(await loadVisit(db)).toEqual({ lastSeenAt: undefined, changesSince: undefined });
    await saveVisit(db, { lastSeenAt: 5, changesSince: 3 });
    expect(await loadVisit(db)).toEqual({ lastSeenAt: 5, changesSince: 3 });
    db.close();
  });
});

describe('wat is er veranderd', () => {
  const nodes = [node('a', 'a.md'), node('b', 'b.md'), node('c', 'c.md'), node('h', '.claude/h.md'), node('p', 'scan.pdf')];
  const byId = new Map(nodes.map((n) => [n.id, n]));
  it('alleen na het startpunt, nieuwste eerst, nieuw of gewijzigd, zonder verborgen mappen', () => {
    const fetched = new Map([['a', 50], ['b', 200], ['c', 300], ['h', 400], ['weg', 500]]);
    const replaced = new Map([['b', 200], ['c', 10]]);
    const r = changedNotes(fetched, replaced, byId, 100);
    expect(r.map((c) => [c.node.id, c.kind])).toEqual([['c', 'nieuw'], ['b', 'gewijzigd']]);
  });
  it('zonder startpunt niets', () => {
    expect(changedNotes(new Map([['a', 9]]), new Map(), byId, undefined)).toEqual([]);
  });
  it('leest de tijden uit IndexedDB', async () => {
    const db = await openVault('times-test');
    await db.put('content', { id: 'a', text: 'x', md5Checksum: '', modifiedTime: '', fetchedAt: 7 });
    await db.put('previous', { id: 'a', text: 'y', md5Checksum: '', modifiedTime: '', replacedAt: 7 });
    expect([...(await loadFetchTimes(db))]).toEqual([['a', 7]]);
    expect([...(await loadReplaceTimes(db))]).toEqual([['a', 7]]);
    db.close();
  });
});

describe('Active Projects', () => {
  const memory = [
    '# MEMORY', '', '## Active Projects', '',
    '- **Ischgl** — Skiweek in februari. Zie `01 Projects/2027 Ischgl/`.',
    '- **Vault** — Leesapp; status in `~/Developer/vault` en `01 Projects/2026 Vault App/MEMORY.md`.',
    '- **Loopbaan** — Traject, zie `02 Areas/Carrière/`.',
    '- **GVB halen** — Nog plannen, <b>geen</b> map.',
    '- **Weg** — Map bestaat niet: `01 Projects/2099 Weg/`.',
    '', '## Afspraken', '- **Niet dit** — hoort er niet bij',
  ].join('\n');
  it('leest naam, tekst en het eerste Life OS-pad', () => {
    const p = parseActiveProjects(memory)!;
    expect(p.map((x) => x.name)).toEqual(['Ischgl', 'Vault', 'Loopbaan', 'GVB halen', 'Weg']);
    expect(p[0]).toEqual({ name: 'Ischgl', text: 'Skiweek in februari. Zie 01 Projects/2027 Ischgl/.', path: '01 Projects/2027 Ischgl/' });
    expect(p[1].path).toBe('01 Projects/2026 Vault App/MEMORY.md'); // ~/Developer is not a Life OS path
    expect(p[3].path).toBeNull();
    expect(p[3].text).toBe('Nog plannen, <b>geen</b> map.'); // shown as text, never as HTML
  });
  it('geen sectie = null', () => {
    expect(parseActiveProjects('# MEMORY\n\n## Iets anders\n- a')).toBeNull();
  });
  it('koppelt map en MEMORY.md, geen gok bij ontbrekende map', () => {
    const nodes = [
      node('root', '', true),
      node('i', '01 Projects/2027 Ischgl', true), node('im', '01 Projects/2027 Ischgl/MEMORY.md'),
      node('v', '01 Projects/2026 Vault App', true), node('vm', '01 Projects/2026 Vault App/MEMORY.md'),
      node('c', '02 Areas/Carrière', true),
    ];
    const r = resolveProjects(parseActiveProjects(memory)!, nodes);
    expect(r.map((x) => [x.folder?.id ?? null, x.memory?.id ?? null])).toEqual([['i', 'im'], ['v', 'vm'], ['c', null], [null, null], [null, null]]);
  });
});

describe('dagkoppen op Thuis', () => {
  it('telt in kalenderdagen, niet in 24 uur', () => {
    const now = new Date(2026, 11, 30, 0, 30).getTime();
    expect(dayGroup(new Date(2026, 11, 30, 0, 1).getTime(), now)).toBe('Vandaag');
    expect(dayGroup(new Date(2026, 11, 29, 23, 59).getTime(), now)).toBe('Gisteren');
    expect(dayGroup(new Date(2026, 11, 29, 0, 0).getTime(), now)).toBe('Gisteren');
    expect(dayGroup(new Date(2026, 11, 28, 23, 59).getTime(), now)).toBe('Eerder');
  });
});
