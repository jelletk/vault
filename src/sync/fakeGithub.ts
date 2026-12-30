// In-memory GitHub for tests: answers the same requests as api.github.com, for one repo.
export class FakeGithub {
  files = new Map<string, { text: string; date: string }>();
  commit = 1; status = 0; truncated = false; cut = new Set<string>(); binary = new Set<string>(); requests: string[] = [];
  constructor(public repo = 'o/r') {}
  put(path: string, text: string, date = '2026-01-01T00:00:00Z') { this.files.set(path, { text, date }); this.commit++; }
  remove(path: string) { this.files.delete(path); this.commit++; }
  sha = (t: string) => { let h = 7; for (const c of t) h = (h * 31 + c.codePointAt(0)!) >>> 0; return h.toString(16).padStart(8, '0') + t.length.toString(16); };
  fetch = (async (url: string, init: any = {}) => {
    const u = url.replace('https://api.github.com', '');
    this.requests.push((init.method ?? 'GET') + ' ' + u);
    const res = (b: any, s = 200) => new Response(typeof b === 'string' ? b : JSON.stringify(b), { status: s });
    if (this.status) return res({ message: 'x' }, this.status);
    const bySha = (s: string) => [...this.files.values()].find((f) => this.sha(f.text) === s);
    if (u.includes('/commits?')) return res([{ sha: 'c' + this.commit }]);
    if (u.includes('/git/trees/')) {
      const dirs = new Set<string>();
      for (const p of this.files.keys()) { const s = p.split('/'); for (let i = 1; i < s.length; i++) dirs.add(s.slice(0, i).join('/')); }
      return res({ truncated: this.truncated, tree: [...[...dirs].map((path) => ({ path, type: 'tree', sha: 'd' })), ...[...this.files].map(([path, f]) => ({ path, type: 'blob', sha: this.sha(f.text), size: f.text.length }))] });
    }
    if (u.includes('/git/blobs/')) return res(bySha(u.split('/').pop()!)!.text);
    const q: string = JSON.parse(init.body).query;
    const blobs = [...q.matchAll(/(a\d+):object\(oid:"(\w+)"\)/g)];
    const d: any = {};
    if (blobs.length) for (const [, a, s] of blobs) d[a] = { text: this.binary.has(s) ? null : bySha(s)?.text, isTruncated: this.cut.has(s), isBinary: this.binary.has(s) };
    else { d.object = {}; for (const [, a, p] of q.matchAll(/(a\d+):history\(first:1,path:("(?:[^"\\]|\\.)*")\)/g)) d.object[a] = { nodes: [{ committedDate: this.files.get(JSON.parse(p))?.date }] }; }
    return res({ data: { repository: d } });
  }) as unknown as typeof fetch;
}
