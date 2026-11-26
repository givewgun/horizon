/**
 * REAL Live Global City, Tokyo, Aurora & Space Webcams.
 *
 * Replaces the broken Windy weather-map iframe with dynamically resolved,
 * actively-live 24/7 YouTube camera streams from `/api/webcams/live`
 * (SkylineWebcams, EarthCam, TBS Tokyo Shinjuku/Haneda, Weathernews Alaska
 * Aurora, NASA ISS HD, NASASpaceflight, LabPadre Starbase).
 */

import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { ApiOk, LiveCamCategory, LiveCamera } from '@horizon/shared';
import { apiGetWithStatus } from '../../lib/api.js';
import { StatusBadge } from '../../components/common/StatusBadge.js';
import { Skeleton } from '../../components/common/Skeleton.js';
import { FeedFallback } from '../../components/common/FeedFallback.js';

type CatFilter = 'all' | LiveCamCategory;

const CATEGORIES: ReadonlyArray<{ id: CatFilter; label: string }> = [
  { id: 'all', label: 'All Live' },
  { id: 'cities', label: 'Global Cities' },
  { id: 'asia', label: 'Tokyo & Asia' },
  { id: 'aurora', label: 'Aurora & Weather' },
  { id: 'space', label: 'ISS & Space Pads' },
];

export function CityWebcams(): JSX.Element {
  const [category, setCategory] = useState<CatFilter>('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const { data: result, isLoading, isError, refetch } = useQuery<ApiOk<LiveCamera[]>>({
    queryKey: ['webcams', 'live'],
    queryFn: async () => {
      const r = await apiGetWithStatus<LiveCamera[]>('/webcams/live');
      if (!r.ok) throw new Error(r.error);
      return r;
    },
    staleTime: 10 * 60_000,
    refetchInterval: 10 * 60_000,
  });

  const cams = useMemo(() => result?.data ?? [], [result]);
  const filtered = useMemo(
    () => (category === 'all' ? cams : cams.filter((c) => c.category === category)),
    [cams, category],
  );
  const active = useMemo(
    () => filtered.find((c) => c.id === selectedId) ?? filtered[0] ?? null,
    [filtered, selectedId],
  );

  return (
    <section className="flex flex-col rounded-xl border border-mission-edge bg-mission-panel/70 p-3.5 shadow-lg sm:p-4">
      <header className="mb-2.5 flex items-center justify-between gap-2">
        <h2 className="font-mono text-xs font-semibold uppercase tracking-widest text-slate-100">
          Live Global Webcams · {cams.length > 0 ? `${cams.length} active` : '24/7'}
        </h2>
        <StatusBadge status={active ? (result?.status ?? 'LIVE') : 'SNAPSHOT'} ageMs={result?.ageMs} />
      </header>

      <div className="mb-3 flex flex-wrap gap-1">
        {CATEGORIES.map((c) => (
          <button
            key={c.id}
            type="button"
            onClick={() => {
              setCategory(c.id);
              setSelectedId(null);
            }}
            aria-pressed={category === c.id}
            className={`rounded-full border px-2.5 py-0.5 font-mono text-[10px] uppercase tracking-wider ${
              category === c.id
                ? 'border-mission-accent bg-mission-accent/15 text-mission-accent'
                : 'border-mission-edge text-slate-400 hover:bg-mission-edge/40'
            }`}
          >
            {c.label}
          </button>
        ))}
      </div>

      {isLoading ? (
        <Skeleton rows={6} />
      ) : isError || !active ? (
        <FeedFallback
          feedName="live webcams"
          message="couldn't resolve active camera streams right now"
          onRetry={() => void refetch()}
        />
      ) : (
        <div className="flex flex-col gap-3">
          {/* Active 16:9 Live Camera Player */}
          <div className="overflow-hidden rounded-lg border border-mission-edge bg-black">
            <div className="aspect-video w-full">
              <iframe
                key={active.videoId}
                title={active.title}
                src={`https://www.youtube.com/embed/${active.videoId}?autoplay=1&mute=1`}
                allow="autoplay; encrypted-media; picture-in-picture"
                allowFullScreen
                referrerPolicy="origin"
                className="h-full w-full border-0"
              />
            </div>
            <div className="flex items-center justify-between gap-2 border-t border-mission-edge/80 bg-mission-bg/80 px-3 py-2 font-mono text-[11px]">
              <div className="min-w-0">
                <div className="truncate font-semibold text-slate-100">{active.title}</div>
                <div className="text-[10px] text-slate-400">
                  {active.source} · {active.region}
                </div>
              </div>
              <a
                href={active.watchUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="shrink-0 rounded border border-mission-edge px-2 py-1 text-[10px] text-mission-accent hover:border-mission-accent"
              >
                YouTube ↗
              </a>
            </div>
          </div>

          {/* Clickable Live Camera Thumbnail Grid */}
          <div className="grid max-h-[250px] grid-cols-2 gap-2 overflow-y-auto pr-1 sm:grid-cols-3">
            {filtered.map((cam) => {
              const selected = cam.id === active.id;
              return (
                <button
                  key={cam.id}
                  type="button"
                  onClick={() => setSelectedId(cam.id)}
                  className={`group overflow-hidden rounded-lg border text-left transition-all ${
                    selected
                      ? 'border-mission-accent bg-mission-accent/10 ring-1 ring-mission-accent/40'
                      : 'border-mission-edge/80 bg-mission-bg/50 hover:border-slate-500'
                  }`}
                >
                  <div className="relative aspect-video w-full overflow-hidden bg-black">
                    <img
                      src={cam.thumbnailUrl}
                      alt={cam.title}
                      loading="lazy"
                      className="h-full w-full object-cover transition-transform group-hover:scale-105"
                    />
                    <span className="absolute left-1.5 top-1.5 inline-flex items-center gap-1 rounded bg-black/75 px-1.5 py-0.5 font-mono text-[8px] font-bold uppercase text-mission-live">
                      <span className="h-1.5 w-1.5 rounded-full bg-mission-live" />
                      LIVE
                    </span>
                  </div>
                  <div className="p-1.5 font-mono">
                    <div className="line-clamp-1 text-[10px] font-medium text-slate-200">
                      {cam.title}
                    </div>
                    <div className="truncate text-[9px] text-slate-500">{cam.source}</div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}
