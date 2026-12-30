// The phone's top bar: where you are and how to get back. Back carries the name of the previous screen;
// the title appears once the large one has scrolled away.
import { useEffect, useState, type ReactNode, type Ref } from 'react';
import { Back } from './ui';

/** True once the page has scrolled further than `px`. */
function useScrolledPast(px: number): boolean {
  const [past, setPast] = useState(false);
  useEffect(() => {
    const on = () => setPast(window.scrollY > px);
    on();
    addEventListener('scroll', on, { passive: true });
    return () => removeEventListener('scroll', on);
  }, [px]);
  return past;
}

export function TopBar({ back, title, barRef, children }: {
  back: { label: string; go: () => void } | null; title: string; barRef: Ref<HTMLDivElement>; children?: ReactNode;
}) {
  const under = useScrolledPast(8);
  const titled = useScrolledPast(44);
  return (
    <header className={'topbar' + (under ? ' under' : '') + (titled ? ' titled' : '')}>
      <div className="in" ref={barRef}>
        <div className="l">
          {back && (
            <button className="back glass" onClick={back.go} aria-label={'Terug naar ' + back.label}>
              <Back /><span>{back.label}</span>
            </button>
          )}
        </div>
        <div className="t" aria-hidden="true">{title}</div>
        <div className="r">{children}</div>
      </div>
    </header>
  );
}
