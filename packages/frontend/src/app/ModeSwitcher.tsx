import { useMode, type AppMode } from '../lib/modeStore.js';

const MODES: { id: AppMode; label: string; hint: string; keyHint: string }[] = [
  { id: 'SPACE', label: 'SPACE', hint: 'orbits · launches · sky', keyHint: '1' },
  { id: 'EARTH', label: 'EARTH', hint: 'weather · sat · hazards', keyHint: '2' },
  { id: 'SPACEX', label: 'SPACEX', hint: 'starship · fleet · pads', keyHint: '3' },
];

export function ModeSwitcher(): JSX.Element {
  const { mode, setMode } = useMode();
  return (
    <nav
      aria-label="application mode"
      className="flex shrink-0 flex-row gap-2 border-b border-mission-edge bg-mission-panel/50 p-2 md:w-44 md:flex-col md:border-b-0 md:border-r md:p-3"
    >
      {MODES.map((m) => {
        const active = m.id === mode;
        const isSpaceX = m.id === 'SPACEX';
        return (
          <button
            key={m.id}
            type="button"
            onClick={() => setMode(m.id)}
            aria-pressed={active}
            className={`flex-1 rounded-md border px-3 py-2 text-left font-mono text-xs uppercase tracking-widest transition-colors md:flex-none ${
              active
                ? isSpaceX
                  ? 'border-orange-400 bg-orange-500/15 text-orange-300 shadow-[0_0_14px_rgba(251,146,60,0.2)]'
                  : 'border-mission-accent bg-mission-accent/15 text-mission-accent shadow-[0_0_12px_rgba(56,189,248,0.15)]'
                : 'border-mission-edge text-slate-300 hover:bg-mission-edge/40'
            }`}
          >
            <div className="flex items-center justify-between">
              <span>{m.label}</span>
              <kbd className="hidden rounded border border-mission-edge px-1 text-[9px] text-slate-500 md:inline">
                {m.keyHint}
              </kbd>
            </div>
            <div className="mt-0.5 text-[10px] normal-case tracking-normal text-slate-400">
              {m.hint}
            </div>
          </button>
        );
      })}
    </nav>
  );
}
