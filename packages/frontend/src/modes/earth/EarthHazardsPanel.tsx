/**
 * Planetary Hazards panel:
 *   1. USGS Earthquake Hazards Program — Live M2.5+ seismic monitor (past 24h)
 *   2. NASA EONET v3 — Active global natural events (wildfires, storms, volcanoes, sea ice)
 *
 * Clicking any earthquake or natural event pins its coordinates across EARTH & SPACE modes
 * so the Weather Map, Satellite Disk, and Local Forecast immediately inspect that site!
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
  if (mag >= 5) return 'border-mission-warn/70 bg-mission-warn/20 text-mission-warn';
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

  const quakes = useMemo(
    () => (result?.data.earthquakes ?? []).filter((q) => q.magnitude >= minMag),
    [result, minMag],
  );
  const events = result?.data.events ?? [];

  return (
    <section className="flex flex-col rounded-lg border border-mission-edge bg-mission-panel/60 p-4">
      <header className="mb-3 flex items-center justify-between gap-2">
        <h2 className="font-mono text-xs uppercase tracking-widest text-slate-200">
          Planetary hazards · USGS &amp; EONET
        </h2>
        <StatusBadge status={result?.status ?? 'REALTIME'} ageMs={result?.ageMs} />
      </header>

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
            Seismic ({result?.data.earthquakes.length ?? 0})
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
            NASA EONET ({events.length})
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
          <ul className="flex max-h-[430px] flex-col gap-1.5 overflow-y-auto pr-1">
            {quakes.slice(0, 30).map((q) => {
              const t = formatShortUtcAndBangkok(q.time);
              return (
                <li
                  key={q.id}
                  className="rounded border border-mission-edge/80 bg-mission-bg/40 p-2 text-xs transition-colors hover:border-mission-accent/60"
                >
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => setPin({ lat: q.lat, lon: q.lon, label: `M${q.magnitude.toFixed(1)} · ${q.place}` })}
                      className="min-w-0 flex-1 text-left"
                      title="Inspect weather & satellite view at epicenter"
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
        <ul className="flex max-h-[430px] flex-col gap-1.5 overflow-y-auto pr-1">
          {events.map((ev) => {
            const t = formatShortUtcAndBangkok(ev.date);
            return (
              <li
                key={ev.id}
                className="rounded border border-mission-edge/80 bg-mission-bg/40 p-2 text-xs transition-colors hover:border-mission-accent/60"
              >
                <button
                  type="button"
                  onClick={() => setPin({ lat: ev.lat, lon: ev.lon, label: ev.title })}
                  className="w-full text-left"
                  title="Inspect this event on Weather Map & Satellite Disk"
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
