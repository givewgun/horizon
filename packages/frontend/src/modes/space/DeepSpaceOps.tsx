/**
 * Deep Space Ops panel:
 *   1. Near-Earth Object (NEO) Close Approaches from NASA/JPL SBDB CAD
 *   2. Humans Currently in Space / ISS Expedition Crew Manifest
 */

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { ApiOk, CrewManifest, NearEarthObject } from '@horizon/shared';
import { apiGetWithStatus } from '../../lib/api.js';
import { StatusBadge } from '../../components/common/StatusBadge.js';
import { Skeleton } from '../../components/common/Skeleton.js';
import { FeedFallback } from '../../components/common/FeedFallback.js';
import { formatShortUtcAndBangkok } from '../../lib/time.js';

type Tab = 'neos' | 'crew';

export function DeepSpaceOps(): JSX.Element {
  const [tab, setTab] = useState<Tab>('neos');

  const neoQuery = useQuery<ApiOk<NearEarthObject[]>>({
    queryKey: ['neos', 'with-status'],
    queryFn: async () => {
      const r = await apiGetWithStatus<NearEarthObject[]>('/neos');
      if (!r.ok) throw new Error(r.error);
      return r;
    },
    staleTime: 30 * 60_000,
  });

  const crewQuery = useQuery<ApiOk<CrewManifest>>({
    queryKey: ['crew', 'with-status'],
    queryFn: async () => {
      const r = await apiGetWithStatus<CrewManifest>('/crew');
      if (!r.ok) throw new Error(r.error);
      return r;
    },
    staleTime: 30 * 60_000,
  });

  const activeAge = tab === 'neos' ? neoQuery.data?.ageMs : crewQuery.data?.ageMs;

  return (
    <section className="flex h-full flex-col rounded-lg border border-mission-edge bg-mission-panel/60 p-4">
      <header className="mb-3 flex items-center justify-between gap-2">
        <h2 className="font-mono text-xs uppercase tracking-widest text-slate-200">
          Deep space ops · JPL &amp; crew
        </h2>
        <StatusBadge status="SNAPSHOT" ageMs={activeAge} />
      </header>

      <div className="mb-3 flex gap-1.5">
        <button
          type="button"
          onClick={() => setTab('neos')}
          aria-pressed={tab === 'neos'}
          className={`rounded-full border px-2.5 py-0.5 font-mono text-[10px] uppercase tracking-wider ${
            tab === 'neos'
              ? 'border-mission-accent bg-mission-accent/15 text-mission-accent'
              : 'border-mission-edge text-slate-400 hover:bg-mission-edge/40'
          }`}
        >
          Asteroid flybys {neoQuery.data ? `(${neoQuery.data.data.length})` : ''}
        </button>
        <button
          type="button"
          onClick={() => setTab('crew')}
          aria-pressed={tab === 'crew'}
          className={`rounded-full border px-2.5 py-0.5 font-mono text-[10px] uppercase tracking-wider ${
            tab === 'crew'
              ? 'border-mission-accent bg-mission-accent/15 text-mission-accent'
              : 'border-mission-edge text-slate-400 hover:bg-mission-edge/40'
          }`}
        >
          Humans in space {crewQuery.data ? `(${crewQuery.data.data.total})` : ''}
        </button>
      </div>

      {tab === 'neos' ? (
        neoQuery.isLoading ? (
          <Skeleton rows={5} />
        ) : neoQuery.isError || !neoQuery.data ? (
          <FeedFallback
            feedName="JPL NEO feed"
            message="close approach catalog unavailable"
            onRetry={() => void neoQuery.refetch()}
          />
        ) : (
          <ul className="flex max-h-[380px] flex-col gap-2 overflow-y-auto pr-1">
            {neoQuery.data.data.map((neo) => {
              const t = formatShortUtcAndBangkok(neo.closeApproachAt);
              const closePass = neo.distanceLd < 5;
              return (
                <li
                  key={`${neo.designation}-${neo.closeApproachAt}`}
                  className="rounded border border-mission-edge bg-mission-bg/40 p-2 font-mono text-[11px]"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-100">{neo.designation}</span>
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10px] ${
                        closePass
                          ? 'bg-mission-warn/20 text-mission-warn'
                          : 'bg-mission-edge/60 text-slate-300'
                      }`}
                    >
                      {neo.distanceLd.toFixed(2)} LD
                    </span>
                  </div>
                  <div className="mt-1 flex flex-wrap justify-between gap-1 text-[10px] text-slate-400">
                    <span>
                      ~{neo.estDiameterMinM}–{neo.estDiameterMaxM} m · {neo.velocityKms.toFixed(1)} km/s
                    </span>
                    <span className="text-slate-500">H={neo.absMagnitudeH}</span>
                  </div>
                  <div className="mt-0.5 text-[9px] text-slate-500">
                    {t.utc} · {t.bangkok}
                  </div>
                </li>
              );
            })}
          </ul>
        )
      ) : crewQuery.isLoading ? (
        <Skeleton rows={5} />
      ) : crewQuery.isError || !crewQuery.data ? (
        <FeedFallback
          feedName="crew manifest"
          message="humans-in-space feed unavailable"
          onRetry={() => void crewQuery.refetch()}
        />
      ) : (
        <div className="flex flex-col gap-2">
          <div className="rounded border border-mission-edge bg-mission-bg/50 px-2.5 py-1.5 font-mono text-[11px] text-slate-300">
            <span className="text-mission-live">{crewQuery.data.data.total}</span> humans currently in orbit
            {crewQuery.data.data.issExpedition ? ` · ISS Expedition ${crewQuery.data.data.issExpedition}` : ''}
          </div>
          <ul className="flex max-h-[330px] flex-col gap-1.5 overflow-y-auto pr-1">
            {crewQuery.data.data.people.map((person) => (
              <li
                key={`${person.name}-${person.craft}`}
                className="flex items-center justify-between gap-2 rounded border border-mission-edge/70 bg-mission-bg/40 px-2.5 py-1.5 text-xs"
              >
                <div className="min-w-0">
                  <div className="truncate font-mono text-slate-100">{person.name}</div>
                  <div className="truncate font-mono text-[10px] text-slate-500">
                    {[person.position, person.agency, person.country].filter(Boolean).join(' · ') || 'Crew'}
                  </div>
                </div>
                <span className="shrink-0 rounded border border-mission-accent/40 bg-mission-accent/10 px-2 py-0.5 font-mono text-[10px] text-mission-accent">
                  {person.craft}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
