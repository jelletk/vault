// Holding a note row (or right-clicking it) offers its actions. One listener for the whole page:
// every row marked with data-note takes part. A short tap still just opens the note.
import { useEffect, useRef } from 'react';

const HOLD_MS = 500;
const SLOP_PX = 10;
const ROW = 'a[data-note]';

export function useNoteActions(open: (id: string) => void) {
  const openRef = useRef(open);
  openRef.current = open;

  useEffect(() => {
    let timer = 0;
    let held: { el: HTMLElement; x: number; y: number } | null = null;
    let fired = false;
    const rowOf = (e: Event) => (e.target as Element | null)?.closest?.<HTMLElement>(ROW) ?? null;
    const cancel = () => {
      clearTimeout(timer);
      held?.el.classList.remove('holding');
      held = null;
    };
    const fire = (el: HTMLElement) => {
      fired = true;
      cancel();
      openRef.current(el.dataset.id!);
    };
    const down = (e: PointerEvent) => {
      fired = false;
      cancel();
      const el = rowOf(e);
      if (!el || e.pointerType === 'mouse' || !e.isPrimary) return;
      held = { el, x: e.clientX, y: e.clientY };
      el.classList.add('holding'); // the row sinks while you hold it
      timer = window.setTimeout(() => fire(el), HOLD_MS);
    };
    const move = (e: PointerEvent) => {
      if (held && Math.hypot(e.clientX - held.x, e.clientY - held.y) > SLOP_PX) cancel();
    };
    // The click that ends a long press must not do anything: not open the note, and not press whatever
    // the sheet has just put under the finger. A keyboard click (detail 0) is never that click.
    const click = (e: MouseEvent) => {
      if (!fired || e.detail === 0) return;
      fired = false;
      e.preventDefault();
      e.stopPropagation();
    };
    const menu = (e: MouseEvent) => {
      const el = rowOf(e);
      if (!el) return;
      e.preventDefault();
      if (held) fire(el); // Android reports a long press this way too
      else if (!fired) openRef.current(el.dataset.id!); // right-click: no click follows, so nothing to swallow
    };
    const events: [string, (e: never) => void][] = [
      ['pointerdown', down], ['pointermove', move], ['pointerup', cancel], ['pointercancel', cancel],
      ['click', click], ['contextmenu', menu], ['scroll', cancel],
    ];
    events.forEach(([name, fn]) => document.addEventListener(name, fn as EventListener, true));
    return () => {
      cancel();
      events.forEach(([name, fn]) => document.removeEventListener(name, fn as EventListener, true));
    };
  }, []);
}
