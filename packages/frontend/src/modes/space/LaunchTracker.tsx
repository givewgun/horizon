/**
 * Launch tracker panel. Polls `/api/launches/upcoming` with status envelope,
 * renders provider filter chips, live T-minus countdowns in BOTH UTC and
 * Asia/Bangkok, and an accessible detail drawer with conditional webcast embed
 * and one-click "Fly to Pad on Globe".
 */

import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { ApiOk, Launch } from '@horizon/shared';
import { apiGetWithStatus } from '../../lib/api.js';
import { useGlobeStore } from '../../lib/globeStore.js';
import { StatusBadge } from '../../components/common/StatusBadge.js';
import { Skeleton } from '../../components/common/Skeleton.js';
import { FeedFallback } from '../../components/common/FeedFallback.js';
import {
  countdown,
  formatCountdown,
  formatShortUtcAndBangkok,
  formatUtcAndBangkok,
} from '../../lib/time.js';

const PROVIDER_FILTERS = [
  'All',
  'SpaceX',
  'NASA',
  'Rocket Lab',
  'ULA',
  'Blue Origin',
  'ESA',
  'JAXA',
  'ISRO',
  'Roscosmos',
] as const;
type ProviderFilter = (typeof PROVIDER_FILTERS)[number];

function matchesProvider(filter: ProviderFilter, providerName: string): boolean {
  if (filter === 'All') return true;
  if (filter === 'ULA') {
    const l = providerName.toLowerCase();
    return l.includes('ula') || l.includes('united launch alliance');
  }
  return providerName.toLowerCase().includes(filter.toLowerCase());
}

function useNow(intervalMs = 1000): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs]);
  return now;
}

function LaunchRow({
  launch,
  now,
  onOpen,
}: {
  launch: Launch;
  now: Date;
  onOpen: () => void;
}): JSX.Element {
  const c = countdown(launch.net, now);
  const t = formatShortUtcAndBangkok(launch.net);
  const goish = launch.status.abbrev === 'Go';
  return (
    <button
      type="button"
      onClick={onOpen}
      className="w-full rounded border border-mission-edge bg-mission-bg/40 p-2.5 text-left transition-colors hover:border-mission-accent/60"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            {launch.webcastLive ? (
              <span className="inline-block h-2 w-2 shrink-0 animate-pulse rounded-full bg-mission-live" title="Webcast live" />
            ) : null}
            <span className="truncate font-mono text-xs font-medium text-slate-100">{launch.name}</span>
          </div>
          <div className="truncate text-[11px] text-slate-400">
            {launch.provider.name} · {launch.rocket.name}
          </div>
        </div>
        <div className="shrink-0 text-right font-mono">
          <div
            className={`text-[10px] font-semibold ${goish ? 'text-mission-live' : 'text-mission-warn'}`}
            aria-label={`status ${launch.status.name}`}
          >
            {launch.status.abbrev}
          </div>
          <div className="text-xs text-mission-accent">{formatCountdown(c)}</div>
        </div>
      </div>
      <div className="mt-1.5 flex flex-wrap items-center justify-between gap-1 font-mono text-[10px] text-slate-500">
        <span className="truncate">{launch.pad.locationName ?? launch.pad.name}</span>
        <span>
          {t.utc} · {t.bangkok}
        </span>
      </div>
      {launch.stages && launch.stages.length > 0 && launch.stages[0]?.serial ? (
        <div className="mt-1 flex flex-wrap items-center gap-1.5 font-mono text-[9px]">
          <span className="rounded border border-orange-400/40 bg-orange-500/10 px-1.5 py-0.5 text-orange-300">
            {launch.stages[0].serial}
            {launch.stages[0].flightNumber ? ` · F${launch.stages[0].flightNumber}` : ''}
          </span>
          {launch.stages[0].landingLocation ? (
            <span className="rounded border border-mission-edge px-1.5 py-0.5 text-slate-300">
              {launch.stages[0].landingType ? `${launch.stages[0].landingType} · ` : ''}
              {launch.stages[0].landingLocation}
            </span>
          ) : null}
        </div>
      ) : null}
      {launch.weatherConcerns ? (
        <div className="mt-1 text-[10px] text-mission-warn">
          weather: {launch.weatherConcerns}
        </div>
      ) : null}
    </button>
  );
}

function LaunchDrawer({
  launch,
  onClose,
}: {
  launch: Launch;
  onClose: () => void;
}): JSX.Element {
  const now = useNow(1000);
  const requestFlyTo = useGlobeStore((s) => s.requestFlyTo);

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const c = countdown(launch.net, now);
  const t = formatUtcAndBangkok(launch.net);
  const webcast = launch.webcasts[0];
  const showEmbed = launch.webcastLive && webcast && /youtu\.?be/.test(webcast.url);
  const embedUrl = showEmbed ? toEmbed(webcast.url) : null;
  const pageUrl = launch.url ?? webcast?.url;
  const hasPadCoords =
    typeof launch.pad.latitude === 'number' && typeof launch.pad.longitude === 'number';

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-black/60 backdrop-blur-sm" onClick={onClose}>
      <div
        role="dialog"
        aria-label={`Launch detail: ${launch.name}`}
        onClick={(e) => e.stopPropagation()}
        className="flex h-full w-full max-w-md flex-col gap-3 overflow-auto border-l border-mission-edge bg-mission-panel p-4 shadow-2xl"
      >
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="font-mono text-sm font-semibold text-slate-100">{launch.name}</div>
            <div className="text-xs text-slate-400">
              {launch.provider.name} · {launch.rocket.name}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="close detail"
            className="rounded border border-mission-edge px-2 py-1 font-mono text-xs hover:bg-mission-edge"
          >
            esc ✕
          </button>
        </div>

        {launch.imageUrl ? (
          <img
            src={launch.imageUrl}
            alt={launch.rocket.name}
            className="h-36 w-full rounded border border-mission-edge object-cover"
            loading="lazy"
          />
        ) : null}

        <div className="rounded border border-mission-edge bg-mission-bg/50 p-2.5 font-mono text-xs text-slate-300">
          <div className="flex items-center justify-between">
            <span className="text-slate-400">NET ({launch.netPrecision} precision)</span>
            <span className="text-mission-accent">{formatCountdown(c)}</span>
          </div>
          <div className="mt-1">{t.utc}</div>
          <div className="text-slate-400">{t.bangkok}</div>
        </div>

        <div className="rounded border border-mission-edge bg-mission-bg/40 p-2.5 text-xs text-slate-300">
          <div className="flex items-center justify-between">
            <span className="font-mono text-[10px] uppercase tracking-wider text-slate-400">Launch Pad</span>
            {hasPadCoords ? (
              <button
                type="button"
                onClick={() => {
                  requestFlyTo({
                    lat: launch.pad.latitude!,
                    lon: launch.pad.longitude!,
                    altM: 1_500_000,
                    label: launch.pad.name,
                  });
                  onClose();
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
                className="rounded border border-mission-accent/60 bg-mission-accent/15 px-2 py-0.5 font-mono text-[10px] text-mission-accent hover:bg-mission-accent/25"
              >
                ◎ fly to pad
              </button>
            ) : null}
          </div>
          <div className="mt-1">
            {launch.pad.name}
            {launch.pad.locationName ? ` · ${launch.pad.locationName}` : ''}
            {launch.pad.countryCode ? ` (${launch.pad.countryCode})` : ''}
          </div>
          {hasPadCoords ? (
            <div className="font-mono text-[10px] text-slate-500">
              {launch.pad.latitude!.toFixed(3)}°, {launch.pad.longitude!.toFixed(3)}°
            </div>
          ) : null}
        </div>

        {launch.mission?.description ? (
          <div className="rounded border border-mission-edge bg-mission-bg/40 p-2.5 text-xs text-slate-300">
            <div className="font-mono text-[10px] uppercase tracking-wider text-slate-400">Mission</div>
            <div className="mt-1 leading-relaxed">{launch.mission.description}</div>
            {launch.mission.orbit ? (
              <div className="mt-1.5 font-mono text-[10px] text-mission-accent">
                target orbit: {launch.mission.orbit}
              </div>
            ) : null}
          </div>
        ) : null}

        {showEmbed && embedUrl ? (
          <div className="aspect-video w-full overflow-hidden rounded border border-mission-edge">
            <iframe
              title={`${launch.name} webcast`}
              src={embedUrl}
              allow="autoplay; encrypted-media; picture-in-picture"
              allowFullScreen
              className="h-full w-full"
            />
          </div>
        ) : (
          <div className="rounded border border-mission-edge bg-mission-bg/40 p-3 text-xs text-slate-300">
            {launch.webcasts.length > 0
              ? 'Stream link published (not live yet). Typically starts ~15 minutes before T-0.'
              : 'No stream link published yet. Typically appears ~15 minutes before T-0.'}
            <div className="mt-2 flex flex-wrap gap-3">
              {launch.webcasts.slice(0, 3).map((w, i) => (
                <a
                  key={w.url}
                  href={w.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-mission-accent underline"
                >
                  {w.title ?? `${w.type} stream #${i + 1}`} ↗
                </a>
              ))}
              {pageUrl ? (
                <a
                  href={pageUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-slate-300 underline"
                >
                  Launch page ↗
                </a>
              ) : null}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function toEmbed(url: string): string {
  const m = url.match(/(?:youtu\.be\/|youtube\.com\/(?:watch\?v=|live\/|embed\/))([\w-]+)/);
  if (!m) return url;
  return `https://www.youtube.com/embed/${m[1]}?autoplay=1&mute=1`;
}

export function LaunchTracker(): JSX.Element {
  const [filter, setFilter] = useState<ProviderFilter>('All');
  const [openId, setOpenId] = useState<string | null>(null);
  const now = useNow(1000);

  const { data: result, isLoading, isError, refetch } = useQuery<ApiOk<Launch[]>>({
    queryKey: ['launches', 'upcoming', 'with-status'],
    queryFn: async () => {
      const r = await apiGetWithStatus<Launch[]>('/launches/upcoming');
      if (!r.ok) throw new Error(r.error);
      return r;
    },
    staleTime: 60_000,
    refetchInterval: 60_000,
  });

  const launches = result?.data;
  const filtered = useMemo(
    () => (launches ?? []).filter((l) => matchesProvider(filter, l.provider.name)),
    [launches, filter],
  );
  const open = useMemo(
    () => (openId ? (launches ?? []).find((l) => l.id === openId) ?? null : null),
    [launches, openId],
  );

  return (
    <section className="flex h-full flex-col rounded-lg border border-mission-edge bg-mission-panel/60 p-4">
      <header className="mb-3 flex items-center justify-between">
        <h2 className="font-mono text-xs uppercase tracking-widest text-slate-200">
          Launch tracker
        </h2>
        <StatusBadge status={result?.status ?? 'REALTIME'} ageMs={result?.ageMs} />
      </header>

      <div className="mb-3 flex flex-wrap gap-1">
        {PROVIDER_FILTERS.map((p) => (
          <button
            key={p}
            type="button"
            onClick={() => setFilter(p)}
            aria-pressed={filter === p}
            className={`rounded-full border px-2 py-0.5 font-mono text-[10px] uppercase tracking-wider ${
              filter === p
                ? 'border-mission-accent bg-mission-accent/15 text-mission-accent'
                : 'border-mission-edge text-slate-400 hover:bg-mission-edge/40'
            }`}
          >
            {p}
          </button>
        ))}
      </div>

      {isLoading ? (
        <Skeleton rows={5} />
      ) : isError ? (
        <FeedFallback
          feedName="launches"
          message="upstream unavailable"
          onRetry={() => void refetch()}
        />
      ) : filtered.length === 0 ? (
        <div className="text-xs text-slate-500">No upcoming launches match this filter.</div>
      ) : (
        <ul className="flex max-h-[460px] flex-col gap-2 overflow-y-auto pr-1">
          {filtered.map((l) => (
            <li key={l.id}>
              <LaunchRow launch={l} now={now} onOpen={() => setOpenId(l.id)} />
            </li>
          ))}
        </ul>
      )}

      {open ? <LaunchDrawer launch={open} onClose={() => setOpenId(null)} /> : null}
    </section>
  );
}
