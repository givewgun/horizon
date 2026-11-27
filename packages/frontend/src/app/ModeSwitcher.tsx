import { useMode, type AppMode } from '../lib/modeStore.js';
import { useGlobeStore } from '../lib/globeStore.js';

interface ModeDef {
  id: AppMode;
  label: string;
  hint: string;
  keyHint: string;
  icon: JSX.Element;
}

const MODES: ModeDef[] = [
  {
    id: 'SPACE',
    label: 'SPACE',
    hint: '3D planet · DSN · sun · sky',
    keyHint: '1',
    icon: (
      <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8">
        <circle cx="12" cy="12" r="5" />
        <ellipse cx="12" cy="12" rx="10" ry="4" transform="rotate(-28 12 12)" />
      </svg>
    ),
  },
  {
    id: 'EARTH',
    label: 'EARTH',
    hint: 'radar · air · plates · cams',
    keyHint: '2',
    icon: (
      <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8">
        <circle cx="12" cy="12" r="9" />
        <path d="M3.6 9h16.8M3.6 15h16.8M12 3a13 13 0 0 1 0 18M12 3a13 13 0 0 0 0 18" />
      </svg>
    ),
  },
  {
    id: 'SPACEX',
    label: 'SPACEX',
    hint: 'starship · theater · pads',
    keyHint: '3',
    icon: (
      <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8">
        <path d="M12 2c3.5 3 5 7.5 5 12l-5 4-5-4c0-4.5 1.5-9 5-12Z" />
        <path d="M9 17.5 7 21l5-1.5L17 21l-2-3.5" />
        <circle cx="12" cy="10" r="1.5" fill="currentColor" />
      </svg>
    ),
  },
];

export function ModeSwitcher({ onOpenPalette }: { onOpenPalette?: () => void }): JSX.Element {
  const { mode, setMode } = useMode();
  const setSelectedSat = useGlobeStore((s) => s.setSelectedSat);
  const setCameraMode = useGlobeStore((s) => s.setCameraMode);
  const toggleTheaterMode = useGlobeStore((s) => s.toggleTheaterMode);
  const setLaunchTheaterOpen = useGlobeStore((s) => s.setLaunchTheaterOpen);

  return (
    <>
      {/* Desktop sticky left command rail */}
      <nav
        aria-label="application mode"
        className="hidden md:sticky md:top-[82px] md:flex md:h-[calc(100vh-82px)] md:w-52 md:shrink-0 md:flex-col md:gap-2 md:border-r md:border-mission-edge/80 md:bg-mission-panel/45 md:p-3 md:backdrop-blur"
      >
        <div className="px-1 font-mono text-[9px] uppercase tracking-[0.22em] text-slate-500">
          command deck
        </div>
        {MODES.map((m) => {
          const active = m.id === mode;
          const isSpaceX = m.id === 'SPACEX';
          return (
            <button
              key={m.id}
              type="button"
              onClick={() => setMode(m.id)}
              aria-pressed={active}
              className={`group relative rounded-lg border px-3 py-2.5 text-left font-mono text-xs uppercase tracking-widest transition-all ${
                active
                  ? isSpaceX
                    ? 'border-orange-400/70 bg-orange-500/15 text-orange-300 shadow-[0_0_20px_rgba(251,146,60,0.18)]'
                    : 'border-mission-accent/70 bg-mission-accent/15 text-mission-accent shadow-[0_0_20px_rgba(56,189,248,0.18)]'
                  : 'border-mission-edge/70 bg-mission-bg/40 text-slate-300 hover:border-slate-600 hover:bg-mission-edge/40'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-2 font-semibold">
                  {m.icon}
                  {m.label}
                </span>
                <kbd className="rounded border border-mission-edge/80 bg-mission-bg/70 px-1.5 py-0.5 text-[9px] text-slate-500">
                  {m.keyHint}
                </kbd>
              </div>
              <div className="mt-1 text-[10px] normal-case tracking-normal text-slate-400">
                {m.hint}
              </div>
            </button>
          );
        })}

        {/* Quick Cinematic Shortcuts */}
        <div className="mt-3 border-t border-mission-edge/70 pt-3">
          <div className="mb-1.5 px-1 font-mono text-[9px] uppercase tracking-[0.2em] text-slate-500">
            quick jump
          </div>
          <div className="flex flex-col gap-1.5 font-mono text-[10px]">
            <button
              type="button"
              onClick={() => {
                setMode('SPACE');
                setSelectedSat(25544);
                setCameraMode('cupola');
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              className="rounded-md border border-mission-live/40 bg-mission-live/10 px-2.5 py-1.5 text-left text-mission-live hover:bg-mission-live/20"
            >
              ◎ ISS Cupola POV
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('SPACE');
                toggleTheaterMode();
              }}
              className="rounded-md border border-mission-accent/40 bg-mission-accent/10 px-2.5 py-1.5 text-left text-mission-accent hover:bg-mission-accent/20"
            >
              ⛶ Glass Theater (F)
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('SPACEX');
                setLaunchTheaterOpen(true);
              }}
              className="rounded-md border border-orange-400/40 bg-orange-500/10 px-2.5 py-1.5 text-left text-orange-300 hover:bg-orange-500/20"
            >
              🚀 Launch Theater
            </button>
            {onOpenPalette ? (
              <button
                type="button"
                onClick={onOpenPalette}
                className="rounded-md border border-mission-edge bg-mission-bg/60 px-2.5 py-1.5 text-left text-slate-400 hover:border-slate-500 hover:text-slate-200"
              >
                ⌘K All Commands
              </button>
            ) : null}
          </div>
        </div>
      </nav>

      {/* Mobile fixed bottom navigation bar — thumb-friendly, zero wasted top space */}
      <nav
        aria-label="mobile application mode"
        className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-3 border-t border-mission-edge bg-mission-panel/95 px-2 py-1.5 backdrop-blur-md md:hidden"
      >
        {MODES.map((m) => {
          const active = m.id === mode;
          const isSpaceX = m.id === 'SPACEX';
          return (
            <button
              key={m.id}
              type="button"
              onClick={() => {
                setMode(m.id);
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              aria-pressed={active}
              className={`flex min-h-[48px] flex-col items-center justify-center gap-1 rounded-lg font-mono text-[10px] font-semibold uppercase tracking-wider transition-colors ${
                active
                  ? isSpaceX
                    ? 'bg-orange-500/15 text-orange-300'
                    : 'bg-mission-accent/15 text-mission-accent'
                  : 'text-slate-400 active:bg-mission-edge/50'
              }`}
            >
              {m.icon}
              <span>{m.label}</span>
            </button>
          );
        })}
      </nav>
    </>
  );
}
