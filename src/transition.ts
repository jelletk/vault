// Screen changes on the phone. Opening something slides the new screen in from the right over the old
// one; our back button reverses that along the same path. The iOS back swipe animates by itself, so
// nothing is added there. The old screen is a static copy of <main>, removed when the spring rests.
import { reducedMotion, spring, type Spring } from './motion';

export type Move = 'push' | 'pop' | 'fade';
export interface Snapshot { content: Node[]; top: number; left: number; width: number; x: number }

const PARALLAX = 0.28, DIM = 0.14, RESPONSE = 0.4;

let live: { offset: () => number; end: () => void } | null = null;

/** Stops a running transition and jumps to its end state. */
export const endTransition = () => live?.end();

/** Copies what is on screen now, before the route changes. A running slide is caught where it is. */
export function snapshot(main: HTMLElement | null): Snapshot | null {
  if (!main) return null;
  const x = Math.max(0, live?.offset() ?? 0);
  endTransition();
  const r = main.getBoundingClientRect();
  const copy = main.cloneNode(true) as HTMLElement;
  copy.querySelectorAll('[id]').forEach((e) => e.removeAttribute('id'));
  return { content: Array.from(copy.childNodes), top: r.top, left: r.left, width: r.width, x };
}

/** A short cross-fade: tab changes, and every change when the system asks for less motion. */
function fade(main: HTMLElement) {
  main.classList.remove('fade-in');
  void main.offsetWidth; // restart the animation
  main.classList.add('fade-in');
}

export function play(move: Move, main: HTMLElement, snap: Snapshot | null) {
  endTransition();
  if (move === 'fade' || !snap || reducedMotion()) { fade(main); return; }
  main.classList.remove('fade-in');

  const width = window.innerWidth;
  const ghost = document.createElement('div');
  ghost.className = 'ghost ' + move;
  ghost.setAttribute('aria-hidden', 'true');
  ghost.inert = true;
  const old = document.createElement('div'); // not a <main>, so focus and scroll code never finds it
  old.append(...snap.content);
  old.style.position = 'absolute';
  old.style.top = snap.top + 'px';
  old.style.left = snap.left + 'px';
  old.style.width = snap.width + 'px';
  ghost.append(old);
  document.body.append(ghost);
  main.style.setProperty('--bleed', snap.left + 'px');
  main.classList.add(move === 'push' ? 'over' : 'under');
  document.documentElement.classList.add('moving');

  // x = how far the upper screen is from covering the page (0) towards gone (width)
  let x = move === 'push' ? width : snap.x;
  const show = (v: number) => {
    x = v;
    const behind = -(width - v) * PARALLAX;
    if (move === 'push') {
      main.style.transform = v ? `translateX(${v}px)` : '';
      ghost.style.transform = `translateX(${behind}px)`;
      ghost.style.setProperty('--dim', String(DIM * (1 - v / width)));
    } else {
      ghost.style.transform = `translateX(${v}px)`;
      main.style.transform = `translateX(${behind}px)`;
    }
  };
  let running: Spring | null = null;
  const end = () => {
    if (live?.end !== end) return;
    live = null;
    running?.stop();
    ghost.remove();
    main.classList.remove('over', 'under');
    main.style.transform = '';
    document.documentElement.classList.remove('moving');
  };
  live = { offset: () => (move === 'push' ? x : -(width - x) * PARALLAX), end };
  show(x);
  running = spring({ from: x, to: move === 'push' ? 0 : width, response: RESPONSE, onUpdate: show, onDone: end });
}
