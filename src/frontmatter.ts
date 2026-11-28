// Frontmatter split, kept apart from markdown-it so the search worker stays small.
/** Splits YAML frontmatter (`---` ... `---` at the very start) from the body. */
export function splitFrontmatter(src: string): { front: string | null; body: string } {
  const m = src.replace(/^﻿/, '').match(/^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/);
  if (!m) return { front: null, body: src };
  return { front: m[1], body: src.replace(/^﻿/, '').slice(m[0].length) };
}
