// In a note the tab bar (and the "Inhoud" button) leave with your scrolling, 1:1, and settle on a
// spring to shown or hidden once you stop.
import { useEffect } from 'react';
import { spring, type Spring } from './motion';

const HIDDEN = 110; // px: enough to clear the bar plus the space under it
const SETTLE_MS = 140;

function move(y: number) {
  const tabs = document.querySelector<HTMLElement>('.tabs');
  const fab = document.querySelector<HTMLElement>('.fab');
  if (tabs) tabs.style.translate = y ? `0 ${y}px` : '';
  if (fab) fab.style.translate = y ? `0 ${Math.min(y, 76)}px` : ''; // stays on screen, moves down into the free space
}

export function useBarFollow(active: boolean) {
  useEffect(() => {
    if (!active) return;
    let offset = 0, last = window.scrollY, running: Spring | null = null, timer = 0;
    const set = (v: number) => { offset = v; move(v); };
    const rest = (to: number) => {
      running?.stop();
      running = spring({ from: offset, to, response: 0.3, onUpdate: set });
    };
    const onScroll = () => {
      const y = window.scrollY, dy = y - last;
      last = y;
      if (Math.abs(dy) > 200) return; // a jump to a heading, not a finger
      running?.stop();
      const max = document.documentElement.scrollHeight - window.innerHeight;
      if (y > 0 && y < max) set(Math.max(0, Math.min(HIDDEN, offset + dy))); // the bounce at both ends does not count
      else if (y <= 0) set(0);
      clearTimeout(timer);
      timer = window.setTimeout(() => rest(window.scrollY > HIDDEN && offset > HIDDEN / 2 ? HIDDEN : 0), SETTLE_MS);
    };
    // keyboard or VoiceOver moving into the hidden bar brings it back
    const onFocus = (e: FocusEvent) => { if ((e.target as Element).closest?.('.tabs, .fab')) { running?.stop(); clearTimeout(timer); set(0); } };
    addEventListener('scroll', onScroll, { passive: true });
    addEventListener('focusin', onFocus);
    return () => {
      removeEventListener('scroll', onScroll);
      removeEventListener('focusin', onFocus);
      clearTimeout(timer);
      running?.stop();
      move(0);
    };
  }, [active]);
}
