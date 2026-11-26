/**
 * Planetary Hazards Monitor (USGS Seismic M2.5+ & NASA EONET Natural Events).
 * Clicking any quake or wildfire/storm flies the Native Earth Command Map
 * straight to its coordinates and updates the Atmosphere & Satellite panels!
 */

import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { ApiOk, EarthHazards } from '@horizon/shared';
import { apiGetWithStatus } from '../../lib/api.js';
import { useGlobeStore } from '../../lib/globeStore.js';
import { StatusBadge } from '../../components/common/StatusBadge.js';
import { Skeleton } from '../../components/common/Skeleton.js';
import { FeedFallback } from '../../components/common/FeedFallback.js';
import { formatShortUtcAndBangkok } from '../../lib/time.js';

type HazardTab = 'quakes' | 'events';
type MagFilter = 0 | 4 | 5;

function magTone(mag: number): string {
  if (mag >= 6) return 'border-mission-danger/70 bg-mission-danger/20 text-mission-danger';
  if (mag >= 5) return 'border-mission-warn/70 bg-mission-warn/15 text-mission-warn';
  if (mag >= 4) return 'border-mission-realtime/60 bg-mission-realtime/15 text-mission-realtime';
  return 'border-mission-edge bg-mission-bg text-slate-300';
}

export function EarthHazardsPanel(): JSX.Element {
  const [tab, setTab] = useState<HazardTab>('quakes');
  const [minMag, setMinMag] = useState<MagFilter>(0);
  const setPin = useGlobeStore((s) => s.setPin);

  const { data: result, isLoading, isError, refetch } = useQuery<ApiOk<EarthHazards>>({
    queryKey: ['hazards', 'with-status'],
    queryFn: async () => {
      const r = await apiGetWithStatus<EarthHazards>('/hazards');
      if (!r.ok) throw new Error(r.error);
      return r;
    },
    staleTime: 2 * 60_000,
    refetchInterval: 2 * 60_000,
  });

  const allQuakes = useMemo(() => result?.data.earthquakes ?? [], [result]);
  const quakes = useMemo(
    () => allQuakes.filter((q) => q.magnitude >= minMag),
    [allQuakes, minMag],
  );
  const events = result?.data.events ?? [];
  const maxMag = allQuakes.length > 0 ? Math.max(...allQuakes.map((q) => q.magnitude)) : 0;

  const focusHazard = (lat: number, lon: number, label: string): void => {
    setPin({ lat, lon, label });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <section className="flex flex-col rounded-xl border border-mission-edge bg-mission-panel/70 p-3.5 shadow-lg sm:p-4">
      <header className="mb-2.5 flex items-center justify-between gap-2">
        <h2 className="font-mono text-xs font-semibold uppercase tracking-widest text-slate-100">
          Planetary Hazards · USGS &amp; EONET
        </h2>
        <StatusBadge status={result?.status ?? 'REALTIME'} ageMs={result?.ageMs} />
      </header>

      {/* Summary KPI strip */}
      <div className="mb-3 grid grid-cols-3 gap-2 font-mono">
        <div className="rounded-md border border-mission-edge/70 bg-mission-bg/60 p-2 text-center">
          <div className="text-[9px] uppercase text-slate-500">Peak 24h</div>
          <div className={`text-sm font-bold ${maxMag >= 5 ? 'text-mission-warn' : 'text-slate-100'}`}>
            {maxMag > 0 ? `M${maxMag.toFixed(1)}` : '—'}
          </div>
        </div>
        <div className="rounded-md border border-mission-edge/70 bg-mission-bg/60 p-2 text-center">
          <div className="text-[9px] uppercase text-slate-500">Quakes 24h</div>
          <div className="text-sm font-bold text-slate-100">{allQuakes.length}</div>
        </div>
        <div className="rounded-md border border-mission-edge/70 bg-mission-bg/60 p-2 text-center">
          <div className="text-[9px] uppercase text-slate-500">EONET Open</div>
          <div className="text-sm font-bold text-orange-300">{events.length}</div>
        </div>
      </div>

      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-1.5">
        <div className="flex gap-1">
          <button
            type="button"
            onClick={() => setTab('quakes')}
            aria-pressed={tab === 'quakes'}
            className={`rounded-full border px-2.5 py-0.5 font-mono text-[10px] uppercase ${
              tab === 'quakes'
                ? 'border-mission-accent bg-mission-accent/15 text-mission-accent'
                : 'border-mission-edge text-slate-400 hover:bg-mission-edge/40'
            }`}
          >
            Seismic ({allQuakes.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('events')}
            aria-pressed={tab === 'events'}
            className={`rounded-full border px-2.5 py-0.5 font-mono text-[10px] uppercase ${
              tab === 'events'
                ? 'border-mission-accent bg-mission-accent/15 text-mission-accent'
                : 'border-mission-edge text-slate-400 hover:bg-mission-edge/40'
            }`}
          >
            Wildfires &amp; Storms ({events.length})
          </button>
        </div>

        {tab === 'quakes' ? (
          <div className="flex gap-1 font-mono text-[9px]">
            {([0, 4, 5] as MagFilter[]).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setMinMag(m)}
                aria-pressed={minMag === m}
                className={`rounded border px-1.5 py-0.5 ${
                  minMag === m
                    ? 'border-mission-warn bg-mission-warn/15 text-mission-warn'
                    : 'border-mission-edge text-slate-400'
                }`}
              >
                {m === 0 ? 'All' : `M${m}+`}
              </button>
            ))}
          </div>
        ) : null}
      </div>

      {isLoading ? (
        <Skeleton rows={6} />
      ) : isError || !result ? (
        <FeedFallback
          feedName="planetary hazards"
          message="USGS / NASA EONET unavailable"
          onRetry={() => void refetch()}
        />
      ) : tab === 'quakes' ? (
        quakes.length === 0 ? (
          <div className="text-xs text-slate-500">No earthquakes matching M{minMag}+ in the past 24h.</div>
        ) : (
          <ul className="flex max-h-[340px] flex-col gap-1.5 overflow-y-auto pr-1">
            {quakes.slice(0, 30).map((q) => {
              const t = formatShortUtcAndBangkok(q.time);
              return (
                <li
                  key={q.id}
                  className="rounded-lg border border-mission-edge/80 bg-mission-bg/40 p-2 text-xs transition-colors hover:border-mission-accent/60"
                >
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => focusHazard(q.lat, q.lon, `M${q.magnitude.toFixed(1)} · ${q.place}`)}
                      className="min-w-0 flex-1 text-left"
                      title="Fly Earth Command Map to epicenter"
                    >
                      <div className="truncate font-mono text-[11px] text-slate-100">{q.place}</div>
                      <div className="mt-0.5 font-mono text-[9px] text-slate-500">
                        {t.utc} · {t.bangkok} · depth {q.depthKm.toFixed(0)} km
                      </div>
                    </button>
                    <div className="flex shrink-0 items-center gap-1">
                      {q.tsunami ? (
                        <span className="rounded bg-mission-danger/20 px-1 py-0.5 font-mono text-[9px] font-bold text-mission-danger">
                          TSUNAMI
                        </span>
                      ) : null}
                      <span className={`rounded border px-1.5 py-0.5 font-mono text-[11px] font-bold ${magTone(q.magnitude)}`}>
                        M{q.magnitude.toFixed(1)}
                      </span>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )
      ) : events.length === 0 ? (
        <div className="text-xs text-slate-500">No open NASA EONET events reported.</div>
      ) : (
        <ul className="flex max-h-[340px] flex-col gap-1.5 overflow-y-auto pr-1">
          {events.map((ev) => {
            const t = formatShortUtcAndBangkok(ev.date);
            return (
              <li
                key={ev.id}
                className="rounded-lg border border-mission-edge/80 bg-mission-bg/40 p-2 text-xs transition-colors hover:border-mission-accent/60"
              >
                <button
                  type="button"
                  onClick={() => focusHazard(ev.lat, ev.lon, ev.title)}
                  className="w-full text-left"
                  title="Fly Earth Command Map to this event"
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="font-mono text-[11px] text-slate-100">{ev.title}</span>
                    <span className="shrink-0 rounded border border-mission-warn/40 bg-mission-warn/10 px-1.5 py-0.5 font-mono text-[9px] uppercase text-mission-warn">
                      {ev.category}
                    </span>
                  </div>
                  <div className="mt-1 font-mono text-[9px] text-slate-500">
                    {t.utc} · {t.bangkok} · {ev.lat.toFixed(2)}°, {ev.lon.toFixed(2)}°
                  </div>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
