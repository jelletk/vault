// Bottom sheet: comes in on a spring, follows the finger 1:1 by its header, resists above its resting
// place and closes when a flick would carry it past half its height. It can be caught mid-motion.
import { useEffect, useId, useLayoutEffect, useRef, type PointerEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { project, rubberband, spring, velocityTracker, type Spring } from './motion';

const MAX_VELOCITY = 5000; // px/s; above this a jittery last sample would fling the sheet

/** The app behind an open sheet is out of reach, also for VoiceOver, and does not scroll. */
function setInert(on: boolean) {
  const root = document.getElementById('root');
  if (root) root.inert = on;
  document.documentElement.style.overflow = on ? 'hidden' : '';
}

/** Closes the sheet; `then` runs at once, the sheet leaves on its own. */
export type CloseSheet = (then?: () => void) => void;

export function Sheet({ title, sub, onClose, children }: {
  title: string; sub?: string; onClose: () => void; children: (close: CloseSheet) => ReactNode;
}) {
  const subId = useId();
  const panel = useRef<HTMLDivElement>(null);
  const scrim = useRef<HTMLDivElement>(null);
  const offset = useRef(0);
  const running = useRef<Spring | null>(null);
  const closing = useRef(false);
  const drag = useRef<{ y: number; from: number } | null>(null);
  const speed = useRef(velocityTracker());
  const done = useRef(onClose);
  done.current = onClose;

  const height = () => panel.current?.offsetHeight || 1;
  const show = (v: number) => {
    offset.current = v;
    if (panel.current) panel.current.style.transform = `translateY(${v}px)`;
    if (scrim.current) scrim.current.style.opacity = String(Math.min(1, Math.max(0, 1 - v / height())));
  };
  const settle = (to: number, velocity: number, damping: number, after?: () => void) => {
    running.current?.stop();
    running.current = spring({ from: offset.current, to, velocity, damping, response: 0.3, onUpdate: show, onDone: after });
  };
  const leave = (velocity = 0) => {
    if (closing.current) return;
    closing.current = true;
    setInert(false); // whatever the choice opens can take focus right away
    if (scrim.current) scrim.current.style.pointerEvents = 'none';
    settle(height(), velocity, 1, () => done.current());
  };
  const close: CloseSheet = (then) => { leave(); then?.(); };

  useLayoutEffect(() => {
    show(height());
    settle(0, 0, 1);
    return () => { running.current?.stop(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // While open: the app behind is out of reach (also for VoiceOver), Escape closes, focus goes back after.
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    setInert(true);
    const first = panel.current?.querySelector<HTMLElement>('.sheetbody [data-first]') ?? panel.current?.querySelector<HTMLElement>('.sheetbody button, .sheetbody a');
    first?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); leave(); } };
    addEventListener('keydown', onKey, true);
    return () => {
      removeEventListener('keydown', onKey, true);
      setInert(false);
      if (before?.isConnected && document.activeElement === document.body) before.focus({ preventScroll: true });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const down = (e: PointerEvent) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    running.current?.stop(); // catch it from where it is on screen
    closing.current = false;
    setInert(true);
    if (scrim.current) scrim.current.style.pointerEvents = '';
    speed.current.reset();
    speed.current.add(e.clientY, e.timeStamp);
    drag.current = { y: e.clientY, from: offset.current };
  };
  const move = (e: PointerEvent) => {
    if (!drag.current) return;
    const next = drag.current.from + e.clientY - drag.current.y;
    show(next < 0 ? rubberband(next, height()) : next);
    speed.current.add(e.clientY, e.timeStamp);
  };
  const up = (e: PointerEvent) => {
    if (!drag.current) return;
    drag.current = null;
    const v = Math.max(-MAX_VELOCITY, Math.min(MAX_VELOCITY, speed.current.get(e.timeStamp)));
    if (e.type === 'pointerup' && offset.current + project(v) > height() / 2) leave(v);
    else settle(0, v, Math.abs(v) > 200 ? 0.8 : 1);
  };

  return createPortal(
    <div className="sheetlayer">
      <div className="sheetscrim" ref={scrim} onClick={() => leave()} aria-hidden="true" />
      <div className="sheet" ref={panel} role="dialog" aria-modal="true" aria-label={title} aria-describedby={sub ? subId : undefined}>
        <div className="grab" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
          <i aria-hidden="true" />
          <h2>{title}</h2>
          {sub && <p id={subId}>{sub}</p>}
        </div>
        <div className="sheetbody">{children(close)}</div>
      </div>
    </div>,
    document.body,
  );
}
