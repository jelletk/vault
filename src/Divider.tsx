// The draggable line between two iPad columns: drag, double tap to reset, or arrow keys when focused.
import { useRef, useState } from 'react';
import { LIMITS, type Column } from './columns';

const STEP = 16;
const DOUBLE_TAP_MS = 400;

export function Divider({ col, label, width, max, set }: { col: Column; label: string; width: number; max: number; set: (col: Column, px: number | null) => void }) {
  const drag = useRef<{ x: number; width: number; moved: boolean } | null>(null);
  const lastTap = useRef(0);
  const [active, setActive] = useState(false);
  const min = LIMITS[col].min;
  const clamp = (px: number) => Math.min(Math.max(px, min), max);
  const end = () => { drag.current = null; setActive(false); };
  return (
    <div className="divider">
      <div className={'grab' + (active ? ' active' : '')} role="separator" aria-orientation="vertical" aria-label={label}
        aria-valuenow={width} aria-valuemin={min} aria-valuemax={max} tabIndex={0}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.preventDefault();
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = { x: e.clientX, width, moved: false };
          setActive(true);
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d) return;
          const dx = e.clientX - d.x;
          // a finger that only taps wobbles a few pixels
          if (!d.moved && Math.abs(dx) < 4) return;
          d.moved = true;
          set(col, clamp(d.width + dx));
        }}
        onPointerUp={(e) => {
          const d = drag.current;
          end();
          if (!d || d.moved) { lastTap.current = 0; return; }
          // iOS does not send dblclick reliably with touch-action: none, so count the taps here
          if (e.timeStamp - lastTap.current < DOUBLE_TAP_MS) { lastTap.current = 0; set(col, null); }
          else lastTap.current = e.timeStamp;
        }}
        onPointerCancel={end}
        onLostPointerCapture={end}
        onKeyDown={(e) => {
          const next = e.key === 'ArrowLeft' ? width - STEP : e.key === 'ArrowRight' ? width + STEP : e.key === 'Home' ? min : e.key === 'End' ? max : null;
          if (next !== null) { e.preventDefault(); set(col, clamp(next)); }
          else if (e.key === 'Enter') { e.preventDefault(); set(col, null); }
        }} />
    </div>
  );
}
