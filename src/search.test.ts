import { describe, expect, it } from 'vitest';
import { createIndex, fold, makeDocs, search, snippet, toPlain } from './search';
import type { TreeNode } from './sync/types';

const md = (id: string, path: string): TreeNode => ({
  id, name: path.split('/').pop()!, mimeType: 'text/markdown', parent: 'root', isFolder: false, isMd: true,
  modifiedTime: '2026-11-01T00:00:00Z', md5Checksum: id, size: 0, path,
});

const nodes = [
  md('a', '01 Projects/2027 Ischgl/Route en laadstops.md'),
  md('b', '01 Projects/2027 Ischgl/MEMORY.md'),
  md('c', '_Inbox/Hotelmail.md'),
  md('d', '02 Areas/Reizen/Münster.md'),
  md('e', 'Niet gedownload.md'),
];
const texts = new Map([
  ['a', '---\ntags: reis\n---\n# Route\n\nZaterdag eerst naar **Ulm**, daar een nacht.\n\n| Dag | Plek |\n| --- | --- |\n| za | Ulm |'],
  ['b', '# MEMORY\n\n- [x] Overnachting Ulm geboekt\n- [ ] Skipassen regelen'],
  ['c', 'Bevestiging van uw reservering, aankomst 13 februari. Zie [[Route en laadstops]].'],
  ['d', 'Weekend in de stad, café aan het plein.'],
]);
const index = createIndex(makeDocs(nodes, texts));
const ids = (q: string) => search(index, q).map((h) => h.id);

describe('zoeken', () => {
  it('vindt op inhoud, titel en map', () => {
    expect(ids('ulm').sort()).toEqual(['a', 'b']);
    expect(ids('laadstops')[0]).toBe('a'); // title beats the link text in c
    expect(ids('ischgl').sort()).toEqual(['a', 'b']); // folder name
  });
  it('prefix, accenten en kleine typfouten', () => {
    expect(ids('reserv')).toEqual(['c']);
    expect(ids('munster')).toEqual(['d']);
    expect(ids('cafe')).toEqual(['d']);
    expect(ids('bevestging')).toEqual(['c']); // fuzzy for longer words
  });
  it('alle woorden moeten voorkomen', () => {
    expect(ids('ulm skipassen')).toEqual(['b']);
    expect(ids('ulm februari')).toEqual([]);
  });
  it('notitie zonder gedownloade tekst is op titel vindbaar', () => {
    expect(ids('gedownload')).toEqual(['e']);
  });
  it('de titelkop staat niet nog eens in de tekst, een andere kop wel', () => {
    const docs = makeDocs([md('t', 'a/Route.md'), md('u', 'a/Plan.md')], new Map([['t', '# Route\n\nNaar Ulm.'], ['u', '# Planning\n\nNaar Ulm.']]));
    expect(docs.map((d) => d.text)).toEqual(['Naar Ulm.', 'Planning Naar Ulm.']);
  });
  it('leeg zoeken geeft niets', () => {
    expect(search(index, '   ')).toEqual([]);
  });
  it('frontmatter en markdowntekens zitten niet in de platte tekst', () => {
    const p = toPlain(texts.get('a')!);
    expect(p).not.toContain('tags');
    expect(p).not.toContain('**');
    expect(p).not.toContain('|');
    expect(p).toContain('Zaterdag eerst naar Ulm, daar een nacht.');
  });
});

describe('fragment', () => {
  it('markeert de treffer, ook met accenten, en houdt posities gelijk', () => {
    expect(fold('Münster Café')).toBe('munster cafe');
    const parts = snippet('Weekend in Münster, café aan het plein.', ['munster']);
    expect(parts.filter((p) => p.hit).map((p) => p.text)).toEqual(['Münster']);
    expect(parts.map((p) => p.text).join('')).toBe('Weekend in Münster, café aan het plein.');
  });
  it('alleen aan het begin van een woord', () => {
    const parts = snippet('Kulm en Ulm', ['ulm']);
    expect(parts.filter((p) => p.hit).map((p) => p.text)).toEqual(['Ulm']);
  });
  it('knipt lange tekst rond de eerste treffer, met beletselteken', () => {
    const long = 'woord '.repeat(100) + 'Ulm ' + 'verder '.repeat(100);
    const parts = snippet(long, ['ulm'], 80);
    const s = parts.map((p) => p.text).join('');
    expect(s.startsWith('…')).toBe(true);
    expect(s.endsWith('…')).toBe(true);
    expect(s.length).toBeLessThan(90);
    expect(parts.some((p) => p.hit && p.text === 'Ulm')).toBe(true);
  });
  it('zonder treffer in de tekst (alleen titel) het begin van de tekst', () => {
    expect(snippet('Begin van de notitie.', ['xyz']).map((p) => p.text).join('')).toBe('Begin van de notitie.');
    expect(snippet('', ['x'])).toEqual([]);
  });
});
