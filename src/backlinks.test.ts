import { describe, expect, it } from 'vitest';
import { buildBacklinks, linksIn, plainLine } from './backlinks';
import { buildLinkIndex } from './sync/links';
import { isHidden } from './lists';
import type { TreeNode } from './sync/types';

const node = (id: string, path: string): TreeNode => {
  const name = path.slice(path.lastIndexOf('/') + 1);
  const isFolder = !name.includes('.');
  return { id, name, path, mimeType: '', parent: null, isFolder, isMd: name.endsWith('.md'), modifiedTime: '', md5Checksum: '', size: 0 };
};
const nodes = [
  node('mem', 'MEMORY.md'),
  node('werk', '02 Areas/Werk/MEMORY.md'),
  node('plan', '02 Areas/Werk/Plan.md'),
  node('ski', '01 Projects/2027 Ischgl/Ski.md'),
  node('pdf', '01 Projects/2027 Ischgl/route.pdf'),
  node('hid', '.claude/notes.md'),
];
const idx = buildLinkIndex(nodes);
const by = (id: string) => nodes.find((n) => n.id === id)!;

describe('links in een notitie', () => {
  it('wikilinks, paden, kop, alias en relatieve links', () => {
    const t = ['Zie [[Plan]] en [[Werk/MEMORY|werk]].', 'Ook [ski](../../01%20Projects/2027%20Ischgl/Ski.md#dag-1)', '[[Ski#Dag 2]]'].join('\n');
    expect(linksIn(t, by('werk'), idx).map((l) => l.id)).toEqual(['plan', 'ski', 'ski']);
    // the link to itself ([[Werk/MEMORY]] from werk) is left out
  });
  it('slaat code, frontmatter, eigen koppen, externe links en niet-md over', () => {
    const t = ['---', 'rel: "[[Plan]]"', '---', '```', '[[Plan]]', '```', '`[[Plan]]`', '[[#Kop]] [x](https://e.nl) [[route.pdf]] [[Bestaat niet]]', '~~~', '[[Ski]]', '~~~'].join('\n');
    expect(linksIn(t, by('mem'), idx)).toEqual([]);
  });
  it('pad met spaties tussen < >', () => {
    expect(linksIn('[a](<../../01 Projects/2027 Ischgl/Ski.md>)', by('plan'), idx).map((l) => l.id)).toEqual(['ski']);
  });
});

describe('paden tussen backticks', () => {
  it('vanaf de Life OS-root, vanuit de eigen map, of een naam die maar één keer bestaat', () => {
    const t = ['Zie `02 Areas/Werk/Plan.md` en `Life OS/01 Projects/2027 Ischgl/Ski.md`.', 'Hier: `Plan.md`', 'Uniek: `Ski.md`', 'Dubbel: `MEMORY.md` vanuit de root'].join('\n');
    expect(linksIn(t, by('mem'), idx).map((l) => l.id)).toEqual(['plan', 'ski', 'plan', 'ski']);
  });
  it('MEMORY.md vanuit een map met een eigen MEMORY gaat naar die map', () => {
    expect(linksIn('`MEMORY.md`', by('plan'), idx).map((l) => l.id)).toEqual(['werk']);
  });
  it('geen md, opdracht of map: geen link', () => {
    expect(linksIn('`npm run build` `route.pdf` `01 Projects/2027 Ischgl/` `https://x.nl/a.md`', by('mem'), idx)).toEqual([]);
  });
});

describe('backlinks', () => {
  const texts = new Map([
    ['mem', '- **Werk:** [[Werk/MEMORY]] en [[Plan]]\n- nog eens [[Plan]]'],
    ['plan', 'Terug naar [[MEMORY]]'],
    ['ski', '# Ski\n[[Plan|het plan]]'],
    ['hid', '[[Plan]]'],
  ]);
  const b = buildBacklinks(nodes, texts, idx, isHidden);
  it('per doel: elke bron één keer, met aantal en eerste regel, gesorteerd op pad', () => {
    expect(b.get('plan')).toEqual([
      { id: 'ski', n: 1, line: 'het plan' },
      { id: 'mem', n: 2, line: 'Werk: MEMORY en Plan' },
    ]);
  });
  it('[[MEMORY]] vanuit Werk/Plan gaat naar de dichtstbijzijnde MEMORY', () => {
    expect(b.get('werk')!.map((x) => x.id)).toEqual(['plan', 'mem']);
    expect(b.get('mem')).toBeUndefined();
  });
  it('verborgen mappen tellen niet mee', () => {
    expect(b.get('plan')!.some((x) => x.id === 'hid')).toBe(false);
  });
});

describe('regel als tekst', () => {
  it('lange regels worden afgekapt', () => {
    expect(plainLine('x'.repeat(300)).length).toBe(160);
    expect(plainLine('> - [ ] **taak** met [[A/B|label]]')).toBe('taak met label');
  });
});
