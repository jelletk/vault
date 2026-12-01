// iPad column widths: drag the dividers. Remembered per orientation on this device (Jelle, 1-12-2026).
// "landscape" = sidebar fixed next to list and note; "portrait" = list and note, sidebar as overlay.

export type Layout = 'landscape' | 'portrait';
export type Column = 'side' | 'list';
export type Widths = Record<Column, number>;
export type Saved = Partial<Record<Layout, Partial<Widths>>>;

export const LIMITS: Record<Column, { min: number; max: number }> = { side: { min: 220, max: 360 }, list: { min: 240, max: 480 } };
export const NOTE_MIN = 420;
export const DEFAULTS: Record<Layout, Widths> = { landscape: { side: 270, list: 270 }, portrait: { side: 270, list: 310 } };
export const STORAGE_KEY = 'vault.columns';

const between = (v: number, min: number, max: number) => Math.min(Math.max(v, min), Math.max(min, max));

/** Largest width a column may take now, so the note keeps NOTE_MIN. */
export function maxFor(col: Column, layout: Layout, w: Widths, viewport: number): number {
  const other = layout === 'landscape' ? w[col === 'side' ? 'list' : 'side'] : 0;
  return Math.max(LIMITS[col].min, Math.min(LIMITS[col].max, viewport - NOTE_MIN - other));
}

/** The widths to draw. A narrower window shrinks the list first, then the sidebar; the saved choice stays. */
export function effective(saved: Saved, layout: Layout, viewport: number): Widths {
  const want = { ...DEFAULTS[layout], ...saved[layout] };
  let side = between(want.side, LIMITS.side.min, LIMITS.side.max);
  let list = between(want.list, LIMITS.list.min, LIMITS.list.max);
  if (layout === 'portrait') return { side: DEFAULTS.portrait.side, list: between(list, LIMITS.list.min, viewport - NOTE_MIN) };
  list = between(list, LIMITS.list.min, viewport - NOTE_MIN - side);
  side = between(side, LIMITS.side.min, viewport - NOTE_MIN - list);
  return { side, list };
}

/** Saved choice after setting one column; null puts that column back to its default. */
export function withWidth(saved: Saved, layout: Layout, col: Column, px: number | null): Saved {
  const own: Partial<Widths> = { ...saved[layout] };
  if (px === null) delete own[col];
  else own[col] = Math.round(px);
  return { ...saved, [layout]: own };
}

/** Reads the stored choice; anything unexpected is ignored. */
export function parseSaved(raw: string | null): Saved {
  const out: Saved = {};
  let data: any;
  try { data = JSON.parse(raw ?? ''); } catch { return out; }
  for (const layout of ['landscape', 'portrait'] as const) {
    const own: Partial<Widths> = {};
    for (const col of ['side', 'list'] as const) {
      const v = data?.[layout]?.[col];
      if (typeof v === 'number' && Number.isFinite(v)) own[col] = v;
    }
    out[layout] = own;
  }
  return out;
}
