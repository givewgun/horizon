/**
 * NASA Deep Space Network (DSN Now) Live Communications Visualizer.
 *
 * Displays real-time radio links between Earth's three DSN complexes
 * (Goldstone CA, Madrid ES, Canberra AU) and active interplanetary spacecraft
 * (Voyager 1 & 2, JWST, Mars Perseverance, Parker Solar Probe, Psyche, etc.)
 * with animated carrier wave beams, frequency band, data rate, signal power,
 * and round-trip light time.
 */

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { ApiOk, DsnComplexId, DsnDish, DsnSnapshot } from '@horizon/shared';
import { apiGetWithStatus } from '../../lib/api.js';
import { useGlobeStore } from '../../lib/globeStore.js';
import { StatusBadge } from '../../components/common/StatusBadge.js';
import { Skeleton } from '../../components/common/Skeleton.js';
import { FeedFallback } from '../../components/common/FeedFallback.js';
import { formatShortUtcAndBangkok } from '../../lib/time.js';

function formatDataRate(bps: number | undefined): string {
  if (bps === undefined || bps <= 0) return 'Carrier';
  if (bps >= 1_000_000) return `${(bps / 1_000_000).toFixed(2)} Mbps`;
  if (bps >= 1_000) return `${(bps / 1_000).toFixed(1)} kbps`;
  return `${Math.round(bps)} bps`;
}

function formatRtlt(sec: number | undefined): string {
  if (sec === undefined || sec <= 0) return '—';
  const hrs = Math.floor(sec / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  const secs = Math.round(sec % 60);
  if (hrs > 0) return `${hrs}h ${mins}m`;
  if (mins > 0) return `${mins}m ${secs}s`;
  return `${secs.toFixed(1)}s`;
}

function formatRangeKm(km: number | undefined): string {
  if (km === undefined || km <= 0) return '—';
  if (km >= 1_000_000_000) return `${(km / 1_000_000_000).toFixed(2)}B km`;
  if (km >= 1_000_000) return `${(km / 1_000_000).toFixed(2)}M km`;
  return `${Math.round(km).toLocaleString()} km`;
}

function DishLinkCard({
  dish,
  complexName,
  onFlyTo,
}: {
  dish: DsnDish;
  complexName: string;
  onFlyTo: () => void;
}): JSX.Element {
  const down = dish.signals.find((s) => s.direction === 'down' && s.active);
  const up = dish.signals.find((s) => s.direction === 'up' && s.active);
  const target = dish.targets[0];
  const isActive = Boolean(down || up);
  const targetName = target?.name ?? down?.spacecraft ?? up?.spacecraft ?? 'Standby';

  return (
    <div
      className={`group relative overflow-hidden rounded-lg border p-2.5 font-mono transition-colors ${
        isActive
          ? 'border-violet-400/40 bg-gradient-to-br from-violet-950/30 via-mission-bg/80 to-sky-950/20'
          : 'border-mission-edge/70 bg-mission-bg/40 opacity-75'
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span
              className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                isActive ? 'animate-pulse bg-emerald-400 shadow-[0_0_8px_#34d399]' : 'bg-slate-600'
              }`}
            />
            <span className="text-[11px] font-bold text-slate-100">{dish.name}</span>
            <span className="text-[9px] uppercase text-slate-500">{complexName}</span>
          </div>
          <div className="mt-0.5 truncate text-xs font-semibold text-violet-200">{targetName}</div>
        </div>
        <button
          type="button"
          onClick={onFlyTo}
          title={`Fly 3D globe to ${complexName} complex`}
          className="shrink-0 rounded border border-mission-edge bg-mission-panel/80 px-1.5 py-0.5 text-[9px] text-slate-400 hover:border-violet-400/60 hover:text-violet-300"
        >
          ◎
        </button>
      </div>

      {/* Animated SVG Dish-to-Spacecraft Radio Beam */}
      <div className="my-2 flex items-center gap-2">
        <svg viewBox="0 0 180 22" className="h-5 w-full" aria-hidden="true">
          {/* Dish parabola icon */}
          <path
            d="M6 18 Q 14 10 6 4 M10 11 L16 11"
            fill="none"
            stroke={isActive ? '#a78bfa' : '#475569'}
            strokeWidth="1.8"
            strokeLinecap="round"
          />
          {/* Downlink animated carrier beam */}
          {down ? (
            <line
              x1="158"
              y1="8"
              x2="20"
              y2="8"
              stroke="#34d399"
              strokeWidth="1.6"
              strokeDasharray="6 6"
              className="animate-beam-flow"
            />
          ) : (
            <line
              x1="20"
              y1="8"
              x2="158"
              y2="8"
              stroke="#1e293b"
              strokeWidth="1"
              strokeDasharray="2 4"
            />
          )}
          {/* Uplink animated command beam */}
          {up ? (
            <line
              x1="20"
              y1="15"
              x2="158"
              y2="15"
              stroke="#38bdf8"
              strokeWidth="1.4"
              strokeDasharray="5 7"
              className="animate-beam-flow"
            />
          ) : null}
          {/* Spacecraft glyph */}
          <circle
            cx="166"
            cy="11"
            r="4"
            fill={isActive ? '#38bdf8' : '#334155'}
            stroke={isActive ? '#e0f2fe' : '#475569'}
            strokeWidth="1"
          />
        </svg>
      </div>

      <div className="grid grid-cols-2 gap-x-2 gap-y-0.5 text-[10px]">
        <div className="text-slate-400">
          RATE{' '}
          <span className={down ? 'font-semibold text-emerald-300' : 'text-slate-500'}>
            {formatDataRate(down?.dataRateBps ?? up?.dataRateBps)}
          </span>
        </div>
        <div className="text-right text-slate-400">
          BAND{' '}
          <span className="text-sky-300">{down?.band ?? up?.band ?? '—'}</span>
        </div>
        <div className="text-slate-400">
          RTLT <span className="text-amber-300">{formatRtlt(target?.rtltSec)}</span>
        </div>
        <div className="text-right text-slate-400">
          PWR{' '}
          <span className="text-slate-200">
            {down?.powerDbm !== undefined ? `${down.powerDbm.toFixed(0)} dBm` : '—'}
          </span>
        </div>
      </div>

      <div className="mt-1.5 flex items-center justify-between border-t border-mission-edge/50 pt-1 text-[9px] text-slate-500">
        <span>
          AZ {dish.azimuthDeg.toFixed(0)}° · EL {dish.elevationDeg.toFixed(0)}°
        </span>
        <span>{formatRangeKm(target?.downlegRangeKm ?? target?.uplegRangeKm)}</span>
      </div>
    </div>
  );
}

export function DsnPanel(): JSX.Element {
  const [complexFilter, setComplexFilter] = useState<'all' | DsnComplexId>('all');
  const requestFlyTo = useGlobeStore((s) => s.requestFlyTo);

  const { data: result, isLoading, isError, refetch } = useQuery<ApiOk<DsnSnapshot>>({
    queryKey: ['dsn', 'live'],
    queryFn: async () => {
      const r = await apiGetWithStatus<DsnSnapshot>('/dsn');
      if (!r.ok) throw new Error(r.error);
      return r;
    },
    staleTime: 15_000,
    refetchInterval: 20_000,
  });

  const data = result?.data;
  const dishes =
    data?.stations
      .filter((st) => complexFilter === 'all' || st.id === complexFilter)
      .flatMap((st) =>
        st.dishes
          .filter((d) => d.targets.length > 0 || d.signals.some((s) => s.active))
          .map((d) => ({ dish: d, station: st })),
      )
      .sort((a, b) => {
        const aAct = a.dish.signals.some((s) => s.active) ? 1 : 0;
        const bAct = b.dish.signals.some((s) => s.active) ? 1 : 0;
        if (aAct !== bAct) return bAct - aAct;
        return (b.dish.targets[0]?.rtltSec ?? 0) - (a.dish.targets[0]?.rtltSec ?? 0);
      }) ?? [];

  const activeTotalCount =
    data?.stations.reduce(
      (sum, st) => sum + st.dishes.filter((d) => d.signals.some((s) => s.active)).length,
      0,
    ) ?? 0;

  const updated = data ? formatShortUtcAndBangkok(data.timestampMs) : null;

  return (
    <section className="hud-panel flex flex-col rounded-xl p-4">
      <header className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-mono text-xs font-semibold uppercase tracking-widest text-violet-200">
            NASA Deep Space Network · Live Radio Links
          </h2>
          <div className="mt-0.5 font-mono text-[10px] text-slate-400">
            {data
              ? `${data.activeLinks} active interplanetary carriers · ${data.activeSpacecraft.length} spacecraft locked`
              : 'Goldstone · Madrid · Canberra'}
          </div>
        </div>
        <StatusBadge status={result?.status ?? 'LIVE'} ageMs={result?.ageMs} />
      </header>

      {isLoading ? (
        <Skeleton rows={5} />
      ) : isError || !data ? (
        <FeedFallback
          feedName="NASA DSN Now"
          message="JPL Deep Space Network XML telemetry unavailable"
          onRetry={() => void refetch()}
        />
      ) : (
        <div className="flex flex-1 flex-col gap-3">
          {/* Complex selector strip */}
          <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10px]">
            <button
              type="button"
              onClick={() => setComplexFilter('all')}
              aria-pressed={complexFilter === 'all'}
              className={`rounded-full border px-2.5 py-0.5 uppercase ${
                complexFilter === 'all'
                  ? 'border-violet-400 bg-violet-500/15 text-violet-200'
                  : 'border-mission-edge text-slate-400 hover:bg-mission-edge/40'
              }`}
            >
              All 3 Complexes ({activeTotalCount})
            </button>
            {data.stations.map((st) => {
              const activeCount = st.dishes.filter((d) => d.signals.some((s) => s.active)).length;
              return (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => setComplexFilter(st.id)}
                  aria-pressed={complexFilter === st.id}
                  className={`rounded-full border px-2.5 py-0.5 ${
                    complexFilter === st.id
                      ? 'border-violet-400 bg-violet-500/15 text-violet-200'
                      : 'border-mission-edge text-slate-400 hover:bg-mission-edge/40'
                  }`}
                >
                  {st.friendlyName} ({activeCount})
                </button>
              );
            })}
          </div>

          {dishes.length === 0 ? (
            <div className="rounded border border-mission-edge bg-mission-bg/40 p-3 font-mono text-xs text-slate-400">
              All antennas in selected complex are currently idle or slewing.
            </div>
          ) : (
            <div className="grid max-h-[420px] auto-rows-max content-start grid-cols-1 gap-2.5 overflow-y-auto pr-1 sm:grid-cols-2">
              {dishes.map(({ dish, station }) => (
                <DishLinkCard
                  key={`${station.id}-${dish.name}`}
                  dish={dish}
                  complexName={station.friendlyName}
                  onFlyTo={() => {
                    requestFlyTo({
                      lat: station.lat,
                      lon: station.lon,
                      altM: 1_400_000,
                      label: `DSN ${station.friendlyName} (${dish.name})`,
                    });
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                  }}
                />
              ))}
            </div>
          )}

          {updated ? (
            <div className="mt-auto flex flex-wrap items-center justify-between gap-1 border-t border-mission-edge/60 pt-2 font-mono text-[9px] text-slate-500">
              <span>
                <span className="text-emerald-400">━━</span> Downlink ·{' '}
                <span className="text-sky-400">━━</span> Uplink · Click ◎ to locate dish
              </span>
              <span>
                {updated.utc} · {updated.bangkok}
              </span>
            </div>
          ) : null}
        </div>
      )}
    </section>
  );
}
