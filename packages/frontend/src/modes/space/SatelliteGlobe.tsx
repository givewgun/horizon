/**
 * Satellite globe panel. Cesium is lazy-loaded — the inner subtree
 * (`./SatelliteGlobeInner`) only chunks in when SPACE mode mounts. The globe
 * is also the SPACE-mode "hero", so the wrapper takes the full width and a
 * tall min-height; the inner layout splits into globe + controls sidebar.
 */

import { lazy, Suspense, useEffect } from 'react';
import { StatusBadge } from '../../components/common/StatusBadge.js';
import { Skeleton } from '../../components/common/Skeleton.js';
import { useGlobeStore } from '../../lib/globeStore.js';

const Inner = lazy(() =>
  import('./SatelliteGlobeInner.js').then((m) => ({ default: m.SatelliteGlobeInner })),
);

export function SatelliteGlobe(): JSX.Element {
  const theaterMode = useGlobeStore((s) => s.theaterMode);
  const setTheaterMode = useGlobeStore((s) => s.setTheaterMode);

  useEffect(() => {
    if (!theaterMode) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setTheaterMode(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [theaterMode, setTheaterMode]);

  return (
    <section
      className={
        theaterMode
          ? 'fixed inset-0 z-50 flex flex-col overflow-y-auto bg-[#040710] p-3 sm:p-4'
          : 'hud-panel rounded-xl p-3.5 sm:p-4'
      }
    >
      <header className="mb-3 flex items-center justify-between gap-2">
        <h2 className="font-mono text-xs uppercase tracking-widest text-slate-200">
          Satellite globe · live SGP4 · click Earth to pin
        </h2>
        <div className="flex items-center gap-2">
          {theaterMode ? (
            <button
              type="button"
              onClick={() => setTheaterMode(false)}
              className="rounded border border-mission-accent/70 bg-mission-panel/90 px-2 py-0.5 font-mono text-[10px] uppercase tracking-wider text-mission-accent hover:bg-mission-accent/20"
            >
              ✕ Exit Theater / Esc
            </button>
          ) : null}
          <StatusBadge status="REALTIME" />
        </div>
      </header>
      <Suspense fallback={<Skeleton rows={8} />}>
        <Inner />
      </Suspense>
    </section>
  );
}
