/**
 * REAL Live Global & Country-Aware 24/7 Webcams.
 *
 * Automatically creates a dedicated first tab for the country the observer is
 * in (defaulting to Thailand — Bangkok, Koh Samui, Koh Phangan, Phuket, etc. —
 * and dynamically switching to major cities in Japan, UK, USA, France, etc.
 * whenever the observer location changes!).
 */

import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { ApiOk, LiveCamCategory, LiveWebcamFeed } from '@horizon/shared';
import { apiGetWithStatus } from '../../lib/api.js';
import { useLocation } from '../../context/LocationContext.js';
import { StatusBadge } from '../../components/common/StatusBadge.js';
import { Skeleton } from '../../components/common/Skeleton.js';
import { FeedFallback } from '../../components/common/FeedFallback.js';

type CatFilter = 'local' | 'all' | Exclude<LiveCamCategory, 'local'>;

const COUNTRY_ALIASES: Record<string, string> = {
  usa: 'United States',
  us: 'United States',
  texas: 'United States',
  florida: 'United States',
  california: 'United States',
  uk: 'United Kingdom',
  england: 'United Kingdom',
  scotland: 'United Kingdom',
  th: 'Thailand',
  jp: 'Japan',
};

/** Extract `{ city, country }` from a ResolvedLocation label like "Bangkok, Thailand (default)". */
export function parseCountryAndCity(label: string | undefined): { country: string; city?: string } {
  if (!label) return { country: 'Thailand', city: 'Bangkok' };
  const cleaned = label.replace(/\s*\([^)]*\)\s*/g, '').trim();
  const parts = cleaned
    .split(',')
    .map((p) => p.trim())
    .filter((p) => p.length > 0);
  if (parts.length === 0) return { country: 'Thailand', city: 'Bangkok' };
  const rawCountry = parts[parts.length - 1]!;
  const country = COUNTRY_ALIASES[rawCountry.toLowerCase()] ?? rawCountry;
  const city = parts.length > 1 ? parts[0] : undefined;
  return city ? { country, city } : { country };
}

export function CityWebcams(): JSX.Element {
  const { location } = useLocation();
  const { country, city } = useMemo(() => parseCountryAndCity(location.label), [location.label]);

  const [category, setCategory] = useState<CatFilter>('local');
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const { data: result, isLoading, isError, refetch } = useQuery<ApiOk<LiveWebcamFeed>>({
    queryKey: ['webcams', 'live', country, city ?? ''],
    queryFn: async () => {
      const params = new URLSearchParams({ country });
      if (city) params.set('city', city);
      const r = await apiGetWithStatus<LiveWebcamFeed>(`/webcams/live?${params.toString()}`);
      if (!r.ok) throw new Error(r.error);
      return r;
    },
    staleTime: 10 * 60_000,
    refetchInterval: 10 * 60_000,
  });

  const cams = useMemo(() => result?.data.cameras ?? [], [result]);
  const localCount = useMemo(() => cams.filter((c) => c.category === 'local').length, [cams]);
  const activeCountry = result?.data.country ?? country;

  // If the current country happens to have 0 live streams, gracefully fall back to All Live.
  const effectiveCategory: CatFilter =
    category === 'local' && localCount === 0 && cams.length > 0 ? 'all' : category;

  const filtered = useMemo(
    () => (effectiveCategory === 'all' ? cams : cams.filter((c) => c.category === effectiveCategory)),
    [cams, effectiveCategory],
  );
  const active = useMemo(
    () => filtered.find((c) => c.id === selectedId) ?? filtered[0] ?? null,
    [filtered, selectedId],
  );

  const categories: ReadonlyArray<{ id: CatFilter; label: string }> = [
    { id: 'local', label: `📍 ${activeCountry}${localCount > 0 ? ` (${localCount})` : ''}` },
    { id: 'all', label: 'All Live' },
    { id: 'cities', label: 'Global Cities' },
    { id: 'asia', label: 'Tokyo & Asia' },
    { id: 'aurora', label: 'Aurora & Weather' },
    { id: 'space', label: 'ISS & Space Pads' },
  ];

  return (
    <section className="flex flex-col rounded-xl border border-mission-edge bg-mission-panel/70 p-3.5 shadow-lg sm:p-4">
      <header className="mb-2.5 flex items-center justify-between gap-2">
        <h2 className="truncate font-mono text-xs font-semibold uppercase tracking-widest text-slate-100">
          Live Webcams · {effectiveCategory === 'local' ? activeCountry : `${cams.length} global`}
        </h2>
        <StatusBadge status={active ? (result?.status ?? 'LIVE') : 'SNAPSHOT'} ageMs={result?.ageMs} />
      </header>

      <div className="mb-3 flex flex-wrap gap-1">
        {categories.map((c) => {
          const isLocal = c.id === 'local';
          const pressed = effectiveCategory === c.id;
          return (
            <button
              key={c.id}
              type="button"
              onClick={() => {
                setCategory(c.id);
                setSelectedId(null);
              }}
              aria-pressed={pressed}
              className={`rounded-full border px-2.5 py-0.5 font-mono text-[10px] uppercase tracking-wider ${
                pressed
                  ? isLocal
                    ? 'border-orange-400 bg-orange-500/15 text-orange-300'
                    : 'border-mission-accent bg-mission-accent/15 text-mission-accent'
                  : 'border-mission-edge text-slate-400 hover:bg-mission-edge/40'
              }`}
            >
              {c.label}
            </button>
          );
        })}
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
