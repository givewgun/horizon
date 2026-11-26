import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { CrewManifest, EarthHazards, Launch, SpaceWeather } from '@horizon/shared';
import { useMode } from '../lib/modeStore.js';
import { ModeSwitcher } from './ModeSwitcher.js';
import { GlobalClock } from '../components/common/GlobalClock.js';
import { Skeleton } from '../components/common/Skeleton.js';
import { useLocation } from '../context/LocationContext.js';
import { useGlobeStore } from '../lib/globeStore.js';
import { SpaceMode } from '../modes/space/SpaceMode.js';
import { apiGet } from '../lib/api.js';
import { countdown, formatCountdown } from '../lib/time.js';

const EarthMode = lazy(() =>
  import('../modes/earth/EarthMode.js').then((m) => ({ default: m.EarthMode })),
);
const SpaceXMode = lazy(() =>
  import('../modes/spacex/SpaceXMode.js').then((m) => ({ default: m.SpaceXMode })),
);

const MISSION_HUBS: ReadonlyArray<{ label: string; lat: number; lon: number }> = [
  { label: 'Bangkok, Thailand', lat: 13.7563, lon: 100.5018 },
  { label: 'Cape Canaveral, USA', lat: 28.5618, lon: -80.5772 },
  { label: 'Starbase, Texas', lat: 25.9972, lon: -97.1566 },
  { label: 'Tokyo, Japan', lat: 35.6762, lon: 139.6503 },
  { label: 'Kourou, French Guiana', lat: 5.239, lon: -52.768 },
  { label: 'London, UK', lat: 51.5074, lon: -0.1278 },
  { label: 'Reykjavik, Iceland', lat: 64.1466, lon: -21.9426 },
];

function LocationPicker(): JSX.Element {
  const { location, setManualCity, setCoordinates, requestBrowserLocation, loading, error, clearError } =
    useLocation();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const target = e.target as HTMLElement | null;
      const typing =
        target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);
      if (e.key === '/' && !typing) {
        e.preventDefault();
        setOpen(true);
        setTimeout(() => inputRef.current?.focus(), 0);
      } else if (e.key === 'Escape' && open) {
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  const handleSubmit = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    const ok = await setManualCity(query);
    if (ok) {
      setQuery('');
      setOpen(false);
    }
  };

  const shortLabel = location.label
    ? location.label.split(',')[0]
    : `${location.lat.toFixed(2)}, ${location.lon.toFixed(2)}`;

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => {
          clearError();
          setOpen((v) => !v);
          setTimeout(() => inputRef.current?.focus(), 0);
        }}
        className="flex items-center gap-1.5 rounded-md border border-mission-edge bg-mission-bg/70 px-2.5 py-1.5 text-left font-mono text-[11px] text-slate-200 transition-colors hover:border-mission-accent/70"
        title="Change observer location (press /)"
      >
        <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-mission-accent" />
        <span className="max-w-[110px] truncate sm:max-w-[180px]">{shortLabel}</span>
        <span className="hidden text-[9px] text-slate-500 sm:inline">▾</span>
      </button>

      {open ? (
        <>
          <div
            className="fixed inset-0 z-40 bg-black/50 backdrop-blur-[1px] sm:hidden"
            onClick={() => setOpen(false)}
          />
          <div
            role="dialog"
            aria-label="Observer location picker"
            className="fixed inset-x-3 top-14 z-50 rounded-xl border border-mission-edge bg-mission-panel p-3.5 shadow-2xl sm:absolute sm:inset-auto sm:right-0 sm:top-full sm:mt-2 sm:w-80"
          >
            <div className="mb-2 flex items-center justify-between font-mono text-[10px] uppercase tracking-wider text-slate-400">
              <span>Observer Location</span>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="rounded px-1.5 py-0.5 text-slate-400 hover:bg-mission-edge hover:text-slate-100"
              >
                ✕
              </button>
            </div>
            <form onSubmit={(e) => void handleSubmit(e)} className="flex gap-1.5">
              <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search any city (e.g. Osaka)"
                className="flex-1 rounded-md border border-mission-edge bg-mission-bg px-2.5 py-2 font-mono text-xs text-slate-100 placeholder:text-slate-500 focus:border-mission-accent focus:outline-none"
              />
              <button
                type="submit"
                disabled={loading}
                className="rounded-md border border-mission-accent/60 bg-mission-accent/15 px-3 py-2 font-mono text-xs font-semibold text-mission-accent hover:bg-mission-accent/25 disabled:opacity-50"
              >
                {loading ? '…' : 'Go'}
              </button>
            </form>

            {error ? (
              <div className="mt-1.5 font-mono text-[10px] text-mission-danger">{error}</div>
            ) : null}

            <div className="mt-3 flex items-center justify-between border-t border-mission-edge pt-2.5">
              <span className="font-mono text-[10px] uppercase tracking-wider text-slate-500">
                Mission Hubs
              </span>
              <button
                type="button"
                onClick={() => {
                  requestBrowserLocation();
                  setOpen(false);
                }}
                className="rounded border border-mission-edge px-2 py-1 font-mono text-[10px] text-mission-accent hover:bg-mission-edge"
              >
                ◎ Use GPS
              </button>
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {MISSION_HUBS.map((hub) => (
                <button
                  key={hub.label}
                  type="button"
                  onClick={() => {
                    setCoordinates(hub.lat, hub.lon, hub.label);
                    setOpen(false);
                  }}
                  className="rounded-md border border-mission-edge bg-mission-bg/60 px-2.5 py-1 font-mono text-[10px] text-slate-300 hover:border-mission-accent hover:text-mission-accent"
                >
                  {hub.label.split(',')[0]}
                </button>
              ))}
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}

function MissionTicker(): JSX.Element {
  const { location } = useLocation();
  const pin = useGlobeStore((s) => s.pin);
  const issTelemetry = useGlobeStore((s) => s.issTelemetry);
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const { data: launches } = useQuery<Launch[]>({
    queryKey: ['launches', 'upcoming'],
    queryFn: () => apiGet<Launch[]>('/launches/upcoming'),
    staleTime: 60_000,
  });

  const lat = pin?.lat ?? location.lat;
  const { data: sw } = useQuery<SpaceWeather>({
    queryKey: ['spaceweather-ticker', Math.round(lat)],
    queryFn: () => apiGet<SpaceWeather>(`/spaceweather?lat=${lat}`),
    staleTime: 5 * 60_000,
  });

  const { data: crew } = useQuery<CrewManifest>({
    queryKey: ['crew'],
    queryFn: () => apiGet<CrewManifest>('/crew'),
    staleTime: 30 * 60_000,
  });

  const { data: hazards } = useQuery<EarthHazards>({
    queryKey: ['hazards'],
    queryFn: () => apiGet<EarthHazards>('/hazards'),
    staleTime: 2 * 60_000,
  });

  const nextLaunch = launches?.[0];
  const strongQuakes = hazards?.earthquakes.filter((q) => q.magnitude >= 4.5).length ?? 0;

  return (
    <div className="flex items-center gap-2 overflow-x-auto border-b border-mission-edge/70 bg-mission-bg/85 px-3 py-1.5 font-mono text-[10px] text-slate-400 backdrop-blur sm:px-4">
      <div className="flex shrink-0 items-center gap-1.5 rounded-full border border-mission-edge/80 bg-mission-panel/70 px-2.5 py-0.5">
        <span className="text-slate-500">NEXT</span>
        {nextLaunch ? (
          <span className="text-slate-200">
            {nextLaunch.provider.name}{' '}
            <strong className="text-mission-accent">{formatCountdown(countdown(nextLaunch.net, now))}</strong>
          </span>
        ) : (
          <span>—</span>
        )}
      </div>

      {issTelemetry ? (
        <div className="flex shrink-0 items-center gap-1.5 rounded-full border border-mission-edge/80 bg-mission-panel/70 px-2.5 py-0.5">
          <span className="h-1.5 w-1.5 rounded-full bg-mission-live" />
          <span className="text-slate-500">ISS</span>
          <span className="text-mission-live">
            {issTelemetry.lat.toFixed(1)}°, {issTelemetry.lon.toFixed(1)}° · {issTelemetry.altKm.toFixed(0)} km
          </span>
        </div>
      ) : null}

      <div className="flex shrink-0 items-center gap-1.5 rounded-full border border-mission-edge/80 bg-mission-panel/70 px-2.5 py-0.5">
        <span className="text-slate-500">SOLAR</span>
        {sw ? (
          <span className={sw.current.kp >= 5 ? 'text-mission-warn' : 'text-slate-200'}>
            Kp {sw.current.kp.toFixed(1)}
            {sw.noaaScales ? ` · G${sw.noaaScales.g.scale}` : ''}
            {sw.xray ? ` · ${sw.xray.flareClass}` : ''}
          </span>
        ) : (
          <span>—</span>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-1.5 rounded-full border border-mission-edge/80 bg-mission-panel/70 px-2.5 py-0.5">
        <span className="text-slate-500">ORBIT CREW</span>
        <span className="text-slate-200">{crew ? crew.total : '—'}</span>
      </div>

      <div className="flex shrink-0 items-center gap-1.5 rounded-full border border-mission-edge/80 bg-mission-panel/70 px-2.5 py-0.5">
        <span className="text-slate-500">M4.5+ QUAKES</span>
        <span className={strongQuakes >= 10 ? 'text-mission-warn' : 'text-slate-200'}>
          {hazards ? strongQuakes : '—'}
        </span>
      </div>
    </div>
  );
}

export function Shell(): JSX.Element {
  const { mode, setMode } = useMode();
  const reducedMotion = useGlobeStore((s) => s.reducedMotion);
  const toggleReducedMotion = useGlobeStore((s) => s.toggleReducedMotion);

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
        return;
      }
      if (e.key === '1') setMode('SPACE');
      if (e.key === '2') setMode('EARTH');
      if (e.key === '3') setMode('SPACEX');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [setMode]);

  return (
    <div className="mission-backdrop flex min-h-screen flex-col text-slate-100">
      <div className="sticky top-0 z-30">
        <header className="flex h-12 items-center justify-between gap-2 border-b border-mission-edge/80 bg-mission-panel/90 px-3 backdrop-blur-md sm:h-14 sm:px-4">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-mission-accent/50 bg-mission-accent/15 font-mono text-xs font-bold text-mission-accent shadow-[0_0_12px_rgba(56,189,248,0.2)]">
              HZ
            </div>
            <div className="min-w-0">
              <div className="truncate font-mono text-xs font-bold uppercase tracking-[0.2em] text-mission-accent sm:text-sm">
                Horizon
              </div>
              <div className="hidden font-mono text-[9px] uppercase tracking-widest text-slate-500 sm:block">
                orbit &amp; atmosphere command
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-3">
            <button
              type="button"
              onClick={toggleReducedMotion}
              aria-pressed={reducedMotion}
              title="Toggle eco / reduced-motion mode"
              className={`hidden rounded-md border px-2 py-1 font-mono text-[10px] uppercase tracking-wider lg:inline-block ${
                reducedMotion
                  ? 'border-mission-warn/60 bg-mission-warn/15 text-mission-warn'
                  : 'border-mission-edge text-slate-400 hover:bg-mission-edge/40'
              }`}
            >
              {reducedMotion ? 'eco: on' : 'eco'}
            </button>
            <LocationPicker />
            <div className="hidden sm:block">
              <GlobalClock />
            </div>
          </div>
        </header>

        <MissionTicker />
      </div>

      <main className="flex flex-1 flex-col md:flex-row">
        <ModeSwitcher />
        <section className="min-w-0 flex-1 p-3 pb-24 sm:p-4 md:pb-6">
          <Suspense fallback={<Skeleton rows={8} />}>
            {mode === 'SPACE' ? <SpaceMode /> : mode === 'EARTH' ? <EarthMode /> : <SpaceXMode />}
          </Suspense>
        </section>
      </main>
    </div>
  );
}
