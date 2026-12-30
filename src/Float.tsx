// Small floating messages over the screen: sync progress and result (top), short confirmations with
// an optional "Herstel" (bottom). They never push the content around.
import { useEffect, useState } from 'react';

export interface Progress { done: number; total: number }

export type Pill = { kind: 'busy'; progress: Progress | null } | { kind: 'done'; text: string } | null;

export function SyncPill({ pill }: { pill: Pill }) {
  // keep the last message while it leaves
  const [last, setLast] = useState(pill);
  useEffect(() => { if (pill) setLast(pill); }, [pill]);
  const p = pill ?? last;
  const prog = p?.kind === 'busy' && p.progress && p.progress.total > 0 ? p.progress : null;
  return (
    // the screen reader hears the same news from the live region in App, so this one is silent
    <div className={'pill glass' + (pill ? ' on' : '')} aria-hidden="true">
      {p?.kind === 'done' && <><span className="check">✓</span>{p.text}</>}
      {p?.kind === 'busy' && <>
        <svg className={'ring' + (prog ? '' : ' spin')} viewBox="0 0 20 20" width="20" height="20" fill="none" strokeWidth="3">
          <circle cx="10" cy="10" r="8" className="track" />
          <circle cx="10" cy="10" r="8" className="arc" pathLength="100" strokeDasharray={`${prog ? (prog.done / prog.total) * 100 : 25} 100`} />
        </svg>
        {prog ? `Ophalen ${prog.done} van ${prog.total}` : 'Bijwerken…'}
      </>}
    </div>
  );
}

export interface ToastData { id: number; text: string; undo?: () => void }

const UNDO_MS = 8000, PLAIN_MS = 2800;

export function Toast({ toast, dismiss }: { toast: ToastData | null; dismiss: () => void }) {
  const [held, setHeld] = useState(false);
  useEffect(() => { setHeld(false); }, [toast]);
  useEffect(() => {
    if (!toast || held) return;
    const t = setTimeout(dismiss, toast.undo ? UNDO_MS : PLAIN_MS);
    return () => clearTimeout(t);
  }, [toast, held, dismiss]);
  return (
    <div className="toastslot" role="status">
      {toast && (
        <div className="toast glass" key={toast.id} onFocus={() => setHeld(true)} onBlur={() => setHeld(false)}>
          <span>{toast.text}</span>
          {toast.undo && <button onClick={() => { toast.undo!(); dismiss(); }}>Herstel</button>}
        </div>
      )}
    </div>
  );
}
