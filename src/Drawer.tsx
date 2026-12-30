// iPad in portrait: the sidebar slides in from the left, follows a swipe and leaves the way it came.
import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type PointerEvent, type ReactNode } from 'react';
import { project, rubberband, spring, velocityTracker, type Spring } from './motion';

const SLOP = 10;

export function Drawer({ open, onClose, children }: { open: boolean; onClose: () => void; children: ReactNode }) {
  const [mounted, setMounted] = useState(open);
  if (open && !mounted) setMounted(true);
  const panel = useRef<HTMLDivElement>(null);
  const scrim = useRef<HTMLDivElement>(null);
  const x = useRef<number | null>(null); // null = not on screen yet
  const running = useRef<Spring | null>(null);
  const speed = useRef(velocityTracker());
  const drag = useRef<{ x: number; y: number; from: number; on: boolean } | null>(null);
  const dragged = useRef(false);

  const width = () => panel.current?.offsetWidth || 1;
  const show = (v: number) => {
    x.current = v;
    if (panel.current) panel.current.style.transform = v ? `translateX(${v}px)` : '';
    if (scrim.current) scrim.current.style.opacity = String(Math.min(1, Math.max(0, 1 + v / width())));
  };
  const settle = (to: number, velocity = 0, after?: () => void) => {
    running.current?.stop();
    running.current = spring({ from: x.current ?? -width(), to, velocity, damping: velocity ? 0.85 : 1, response: 0.35, onUpdate: show, onDone: after });
  };

  const leave = (velocity: number) => settle(-width(), velocity, () => { x.current = null; setMounted(false); });

  useLayoutEffect(() => {
    if (!mounted) return;
    if (x.current === null) show(-width());
    if (scrim.current) scrim.current.style.pointerEvents = open ? '' : 'none';
    if (open) settle(0);
    else leave(speed.current.get(performance.now()));
    speed.current.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, mounted]);
  useEffect(() => () => { running.current?.stop(); }, []);

  if (!mounted) return null;

  const down = (e: PointerEvent) => {
    if (!e.isPrimary) return;
    running.current?.stop();
    dragged.current = false;
    speed.current.reset();
    drag.current = { x: e.clientX, y: e.clientY, from: x.current ?? 0, on: false };
  };
  const move = (e: PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x, dy = e.clientY - d.y;
    if (!d.on) {
      if (Math.abs(dx) < SLOP || Math.abs(dx) < Math.abs(dy)) return;
      d.on = true;
      dragged.current = true;
      d.x = e.clientX; // start from here, no jump over the threshold
      e.currentTarget.setPointerCapture(e.pointerId);
      return;
    }
    const next = d.from + e.clientX - d.x;
    show(next > 0 ? rubberband(next, width()) : next);
    speed.current.add(e.clientX, e.timeStamp);
  };
  const up = (e: PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    const v = d.on ? speed.current.get(e.timeStamp) : 0;
    if (!open) leave(v); // touched while on its way out: finish leaving, never stop halfway
    else if (d.on && (x.current ?? 0) + project(v) < -width() / 2) onClose(); // the effect above takes over, at this speed
    else if ((x.current ?? 0) !== 0) settle(0, v);
  };
  const click = (e: MouseEvent) => { if (dragged.current) { e.preventDefault(); e.stopPropagation(); dragged.current = false; } };

  return <>
    <div className="scrim" ref={scrim} onClick={onClose} aria-hidden="true" />
    <div className="drawer" ref={panel} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onClickCapture={click} onDragStart={(e) => e.preventDefault()}>
      {children}
    </div>
  </>;
}
