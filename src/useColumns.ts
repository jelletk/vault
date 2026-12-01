import { useCallback, useEffect, useState } from 'react';
import { effective, parseSaved, STORAGE_KEY, withWidth, type Column, type Layout, type Saved } from './columns';

const read = (): Saved => {
  try { return parseSaved(localStorage.getItem(STORAGE_KEY)); } catch { return {}; }
};

export function useColumns(layout: Layout) {
  const [saved, setSaved] = useState<Saved>(read);
  const [viewport, setViewport] = useState(() => window.innerWidth);
  useEffect(() => {
    const f = () => setViewport(window.innerWidth);
    addEventListener('resize', f);
    return () => removeEventListener('resize', f);
  }, []);
  useEffect(() => {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(saved)); } catch { /* private mode: only for this visit */ }
  }, [saved]);
  const set = useCallback((col: Column, px: number | null) => setSaved((s) => withWidth(s, layout, col, px)), [layout]);
  return { widths: effective(saved, layout, viewport), viewport, set };
}
