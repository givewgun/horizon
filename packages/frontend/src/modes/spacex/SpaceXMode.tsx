/**
 * SPACEX FLIGHT DIRECTOR CONSOLE
 *
 * Dedicated SpaceX operations hub backed by live LL2 v2.3.0 SpaceX launches,
 * Starship Dashboard (live 24/7 Starbase pad webcams, active Boosters & Ships,
 * flight log, road closures), Open-Meteo real-time Go/Caution/No-Go pad weather
 * across Starbase TX / LC-39A / SLC-40 / SLC-4E, and live Booster Fleet analytics.
 */

import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { ApiOk, Launch, PadWeatherVerdict, SpaceXDashboard, SpaceXPadWeather } from '@horizon/shared';
import { apiGetWithStatus } from '../../lib/api.js';
import { useGlobeStore } from '../../lib/globeStore.js';
import { useMode } from '../../lib/modeStore.js';
import { StatusBadge } from '../../components/common/StatusBadge.js';
import { Skeleton } from '../../components/common/Skeleton.js';
import { FeedFallback } from '../../components/common/FeedFallback.js';
import { compassDir } from '../../lib/orbits.js';
import {
  countdown,
  formatCountdown,
  formatShortUtcAndBangkok,
  formatUtcAndBangkok,
} from '../../lib/time.js';
import { getWeatherName } from '../earth/LocalForecast.js';
import { LaunchTheater } from './LaunchTheater.js';

type ManifestTab = 'upcoming' | 'recent';
type VehicleFilter = 'All' | 'Falcon 9' | 'Falcon Heavy' | 'Starship';
type RecoveryFilter = 'All' | 'ASDS' | 'RTLS' | 'Catch';

function verdictStyle(v: PadWeatherVerdict): string {
  if (v === 'GO') return 'border-mission-live/60 bg-mission-live/15 text-mission-live';
  if (v === 'CAUTION') return 'border-mission-warn/60 bg-mission-warn/15 text-mission-warn';
  return 'border-mission-danger/70 bg-mission-danger/20 text-mission-danger';
}

function matchPadWeather(launch: Launch | undefined, pads: SpaceXPadWeather[]): SpaceXPadWeather | undefined {
  if (!launch) return undefined;
  const hay = `${launch.pad.name} ${launch.pad.locationName ?? ''}`.toLowerCase();
  if (hay.includes('boca') || hay.includes('starbase') || hay.includes('orbital launch mount')) {
    return pads.find((p) => p.id === 'starbase');
  }
  if (hay.includes('39a')) return pads.find((p) => p.id === 'lc39a');
  if (hay.includes('40')) return pads.find((p) => p.id === 'slc40');
  if (hay.includes('4e') || hay.includes('vandenberg')) return pads.find((p) => p.id === 'slc4e');
  return undefined;
}

function matchesVehicle(l: Launch, filter: VehicleFilter): boolean {
  if (filter === 'All') return true;
  const r = `${l.rocket.name} ${l.name}`.toLowerCase();
  if (filter === 'Starship') return r.includes('starship');
  if (filter === 'Falcon Heavy') return r.includes('falcon heavy');
  return r.includes('falcon 9');
}

function matchesRecovery(l: Launch, filter: RecoveryFilter): boolean {
  if (filter === 'All') return true;
  const st = l.stages?.[0];
  if (!st) return false;
  const hay = `${st.landingType ?? ''} ${st.landingLocation ?? ''}`.toLowerCase();
  if (filter === 'ASDS') return hay.includes('asds') || /asog|jrti|ocisly/.test(hay);
  if (filter === 'RTLS') return hay.includes('rtls') || /lz-\d/.test(hay);
  return hay.includes('catch') || hay.includes('olm');
}

export function SpaceXMode(): JSX.Element {
  const [now, setNow] = useState(() => new Date());
  const [manifestTab, setManifestTab] = useState<ManifestTab>('upcoming');
  const [vehicleFilter, setVehicleFilter] = useState<VehicleFilter>('All');
  const [recoveryFilter, setRecoveryFilter] = useState<RecoveryFilter>('All');
  const [activeCamIdx, setActiveCamIdx] = useState(0);

  const setMode = useMode((s) => s.setMode);
  const requestFlyTo = useGlobeStore((s) => s.requestFlyTo);
  const showStarlink = useGlobeStore((s) => s.showStarlink);
  const toggleStarlink = useGlobeStore((s) => s.toggleStarlink);
  const launchTheaterOpen = useGlobeStore((s) => s.launchTheaterOpen);
  const setLaunchTheaterOpen = useGlobeStore((s) => s.setLaunchTheaterOpen);

  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const { data: result, isLoading, isError, refetch } = useQuery<ApiOk<SpaceXDashboard>>({
    queryKey: ['spacex', 'dashboard'],
    queryFn: async () => {
      const r = await apiGetWithStatus<SpaceXDashboard>('/spacex/dashboard');
      if (!r.ok) throw new Error(r.error);
      return r;
    },
    staleTime: 2 * 60_000,
    refetchInterval: 2 * 60_000,
  });

  const data = result?.data;
  const nextLaunch = data?.upcoming[0];
  const nextPadWx = useMemo(
    () => matchPadWeather(nextLaunch, data?.padsWeather ?? []),
    [nextLaunch, data?.padsWeather],
  );

  const manifestList = useMemo(() => {
    if (!data) return [];
    const base = manifestTab === 'upcoming' ? data.upcoming : data.recent;
    return base.filter(
      (l) => matchesVehicle(l, vehicleFilter) && matchesRecovery(l, recoveryFilter),
    );
  }, [data, manifestTab, vehicleFilter, recoveryFilter]);

  const flyToSite = (lat: number, lon: number, label: string): void => {
    requestFlyTo({ lat, lon, altM: 850_000, label });
    setMode('SPACE');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const openStarlinkIn3D = (): void => {
    if (!showStarlink) toggleStarlink();
    setMode('SPACE');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  if (isLoading) {
    return (
      <div className="flex flex-col gap-4">
        <div className="rounded-lg border border-orange-500/30 bg-mission-panel/70 p-5">
          <Skeleton rows={4} />
        </div>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div className="rounded-lg border border-mission-edge bg-mission-panel/60 p-4">
            <Skeleton rows={6} />
          </div>
          <div className="rounded-lg border border-mission-edge bg-mission-panel/60 p-4">
            <Skeleton rows={6} />
          </div>
        </div>
      </div>
    );
  }

  if (isError || !data) {
    return (
      <FeedFallback
        feedName="SpaceX command center"
        message="SpaceX telemetry upstreams temporarily unavailable"
        onRetry={() => void refetch()}
      />
    );
  }

  const nextStage = nextLaunch?.stages?.[0];
  const nextTimes = nextLaunch ? formatUtcAndBangkok(nextLaunch.net) : null;
  const nextCountdown = nextLaunch ? countdown(nextLaunch.net, now) : null;
  const activeStream = data.starship.streams[activeCamIdx] ?? data.starship.streams[0];
  const topZones = Object.entries(data.stats.landingZoneCounts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6);

  return (
    <div className="flex flex-col gap-4">
      {/* 1. NEXT SPACEX MISSION HERO COUNTDOWN */}
      <section className="relative overflow-hidden rounded-lg border border-orange-500/40 bg-gradient-to-br from-mission-panel via-mission-panel/95 to-orange-950/25 p-5 shadow-xl">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="rounded border border-orange-400/50 bg-orange-500/15 px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-widest text-orange-300">
              SPACEX FLIGHT DIRECTOR
            </span>
            {nextLaunch?.webcastLive ? (
              <span className="inline-flex items-center gap-1 rounded border border-mission-live/60 bg-mission-live/15 px-2 py-0.5 font-mono text-[10px] text-mission-live">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-mission-live" />
                WEBCAST LIVE
              </span>
            ) : null}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setLaunchTheaterOpen(true)}
              className="rounded border border-orange-400/70 bg-orange-500/20 px-2.5 py-1 font-mono text-[10px] font-semibold uppercase tracking-wider text-orange-200 shadow-[0_0_16px_rgba(251,146,60,0.25)] hover:bg-orange-500/30"
            >
              🚀 Launch Theater
            </button>
            <button
              type="button"
              onClick={openStarlinkIn3D}
              className="rounded border border-mission-accent/50 bg-mission-accent/10 px-2.5 py-1 font-mono text-[10px] uppercase tracking-wider text-mission-accent hover:bg-mission-accent/20"
            >
              ✦ launch 3D Starlink swarm
            </button>
            <StatusBadge status={result.status} ageMs={result.ageMs} />
          </div>
        </div>

        {nextLaunch && nextTimes && nextCountdown ? (
          <div className="mt-4 grid grid-cols-1 items-center gap-4 lg:grid-cols-[1fr_auto]">
            <div>
              <div className="font-mono text-xs uppercase tracking-wider text-slate-400">
                NEXT ORBITAL LAUNCH · {nextLaunch.rocket.name} · [{nextLaunch.status.abbrev}]
              </div>
              <h1 className="mt-1 font-mono text-xl font-bold text-slate-100 sm:text-2xl">
                {nextLaunch.name}
              </h1>
              <div className="mt-2 flex flex-wrap items-center gap-2 font-mono text-xs">
                {nextStage?.serial ? (
                  <span className="rounded border border-orange-400/50 bg-orange-500/15 px-2 py-0.5 text-orange-300">
                    BOOSTER {nextStage.serial}
                    {nextStage.flightNumber ? ` · FLIGHT ${nextStage.flightNumber}` : ''}
                    {nextStage.reused ? ' (REUSED)' : ' (NEW)'}
                  </span>
                ) : null}
                {nextStage?.landingLocation ? (
                  <span className="rounded border border-mission-accent/40 bg-mission-accent/10 px-2 py-0.5 text-mission-accent">
                    RECOVERY: {nextStage.landingType ? `${nextStage.landingType} · ` : ''}
                    {nextStage.landingLocation}
                  </span>
                ) : null}
                {nextPadWx ? (
                  <span className={`rounded border px-2 py-0.5 ${verdictStyle(nextPadWx.verdict)}`}>
                    PAD WX: {nextPadWx.verdict} ({nextPadWx.windKph.toFixed(0)} km/h)
                  </span>
                ) : null}
                {nextLaunch.mission?.orbit ? (
                  <span className="rounded border border-mission-edge px-2 py-0.5 text-slate-300">
                    ORBIT: {nextLaunch.mission.orbit}
                  </span>
                ) : null}
              </div>
              <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[11px] text-slate-400">
                <span>
                  PAD: <strong className="text-slate-200">{nextLaunch.pad.name}</strong>
                  {nextLaunch.pad.locationName ? ` · ${nextLaunch.pad.locationName}` : ''}
                </span>
                <span>UTC: {nextTimes.utc}</span>
                <span className="text-mission-accent">BKK: {nextTimes.bangkok}</span>
              </div>
            </div>

            <div className="flex flex-col items-start gap-2 lg:items-end">
              <div className="rounded-lg border border-orange-400/40 bg-mission-bg/80 px-4 py-2.5 text-right font-mono">
                <div className="text-[10px] uppercase tracking-widest text-slate-400">
                  COUNTDOWN ({nextLaunch.netPrecision} precision)
                </div>
                <div className="text-2xl font-bold tracking-tight text-orange-300 sm:text-3xl">
                  {formatCountdown(nextCountdown)}
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                {typeof nextLaunch.pad.latitude === 'number' &&
                typeof nextLaunch.pad.longitude === 'number' ? (
                  <button
                    type="button"
                    onClick={() =>
                      flyToSite(
                        nextLaunch.pad.latitude!,
                        nextLaunch.pad.longitude!,
                        nextLaunch.pad.name,
                      )
                    }
                    className="rounded border border-mission-accent/60 bg-mission-accent/15 px-2.5 py-1 font-mono text-[10px] uppercase text-mission-accent hover:bg-mission-accent/25"
                  >
                    ◎ fly to pad in 3D
                  </button>
                ) : null}
                {(nextLaunch.webcasts[0]?.url ?? nextLaunch.url) ? (
                  <a
                    href={nextLaunch.webcasts[0]?.url ?? nextLaunch.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="rounded border border-mission-edge bg-mission-bg/60 px-2.5 py-1 font-mono text-[10px] uppercase text-slate-200 hover:border-orange-400 hover:text-orange-300"
                  >
                    {nextLaunch.webcasts[0] ? 'watch webcast ↗' : 'mission details ↗'}
                  </a>
                ) : null}
              </div>
            </div>
          </div>
        ) : (
          <div className="mt-3 text-xs text-slate-400">No upcoming SpaceX launch in queue.</div>
        )}
      </section>

      {/* 2. CADENCE & RECOVERY KPI STRIP */}
      <section className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <div className="rounded-lg border border-mission-edge bg-mission-panel/60 p-3 font-mono">
          <div className="text-[10px] uppercase tracking-wider text-slate-400">launches (30d)</div>
          <div className="mt-1 text-2xl font-bold text-slate-100">{data.stats.launchesLast30d}</div>
          <div className="text-[10px] text-slate-500">
            {data.stats.avgDaysBetweenLaunches !== undefined
              ? `1 every ${data.stats.avgDaysBetweenLaunches} days`
              : data.recent.length === 0
                ? 'awaiting recent feed'
                : 'high cadence'}
          </div>
        </div>

        <div className="rounded-lg border border-mission-edge bg-mission-panel/60 p-3 font-mono">
          <div className="text-[10px] uppercase tracking-wider text-slate-400">landing success</div>
          <div className="mt-1 text-2xl font-bold text-mission-live">
            {data.stats.recentLandingSuccessRatePct !== undefined
              ? `${data.stats.recentLandingSuccessRatePct}%`
              : '—'}
          </div>
          <div className="text-[10px] text-slate-500">
            {data.stats.recentLandingSuccesses}/{data.stats.recentLandingAttempts} recent attempts
          </div>
        </div>

        <div className="rounded-lg border border-mission-edge bg-mission-panel/60 p-3 font-mono">
          <div className="text-[10px] uppercase tracking-wider text-slate-400">fleet flight leader</div>
          <div className="mt-1 text-2xl font-bold text-orange-300">
            {data.stats.fleetHighFlightSerial ?? '—'}
          </div>
          <div className="text-[10px] text-slate-500">
            {data.stats.fleetHighFlightCount !== undefined
              ? `${data.stats.fleetHighFlightCount} orbital flights`
              : 'active core'}
          </div>
        </div>

        <div className="rounded-lg border border-mission-edge bg-mission-panel/60 p-3 font-mono">
          <div className="text-[10px] uppercase tracking-wider text-slate-400">upcoming queue</div>
          <div className="mt-1 text-2xl font-bold text-mission-accent">{data.upcoming.length}</div>
          <div className="text-[10px] text-slate-500">
            {data.boosters.length} active boosters tracked
          </div>
        </div>

        <div className="col-span-2 rounded-lg border border-mission-edge bg-mission-panel/60 p-3 font-mono lg:col-span-1">
          <div className="text-[10px] uppercase tracking-wider text-slate-400">recovery zones</div>
          <div className="mt-1.5 flex flex-wrap gap-1">
            {topZones.length > 0 ? (
              topZones.map(([zone, count]) => (
                <span
                  key={zone}
                  className="rounded border border-mission-edge bg-mission-bg/60 px-1.5 py-0.5 text-[10px] text-slate-300"
                >
                  {zone} <strong className="text-mission-accent">{count}</strong>
                </span>
              ))
            ) : (
              <span className="text-[10px] text-slate-500">—</span>
            )}
          </div>
        </div>
      </section>

      {/* 3. LIVE SPACEX PAD WEATHER MATRIX (GO / CAUTION / NO-GO) */}
      <section className="rounded-lg border border-mission-edge bg-mission-panel/60 p-4">
        <header className="mb-3 flex items-center justify-between gap-2">
          <h2 className="font-mono text-xs uppercase tracking-widest text-slate-200">
            SpaceX Launch Complex Weather Commit Matrix
          </h2>
          <StatusBadge status="REALTIME" />
        </header>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {data.padsWeather.map((pad) => {
            const wx = getWeatherName(pad.weatherCode);
            return (
              <div
                key={pad.id}
                className="flex flex-col justify-between rounded-lg border border-mission-edge bg-mission-bg/50 p-3"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="font-mono text-xs font-bold text-slate-100">{pad.name}</div>
                      <div className="font-mono text-[10px] text-slate-400">{pad.site}</div>
                    </div>
                    <span
                      className={`shrink-0 rounded border px-2 py-0.5 font-mono text-[10px] font-bold ${verdictStyle(pad.verdict)}`}
                    >
                      {pad.verdict}
                    </span>
                  </div>
                  <div className="mt-1 font-mono text-[9px] uppercase text-slate-500">{pad.role}</div>

                  <div className="mt-2.5 flex items-center justify-between font-mono text-xs">
                    <span className="text-slate-100">
                      {wx.icon} {pad.temperatureC.toFixed(1)}°C · {wx.name}
                    </span>
                  </div>
                  <div className="mt-1.5 grid grid-cols-2 gap-1 font-mono text-[10px] text-slate-400">
                    <span>
                      Wind {pad.windKph.toFixed(0)} km/h {compassDir(pad.windDirectionDeg)}
                    </span>
                    <span>Gusts {pad.windGustKph.toFixed(0)} km/h</span>
                    <span>Clouds {pad.cloudCoverPct}%</span>
                    <span>Precip {pad.precipProbability}%</span>
                  </div>
                  <div className="mt-2 border-t border-mission-edge/60 pt-1.5 font-mono text-[10px] text-slate-400">
                    {pad.reasons[0]}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => flyToSite(pad.lat, pad.lon, pad.name)}
                  className="mt-2.5 w-full rounded border border-mission-edge bg-mission-panel/60 py-1 font-mono text-[10px] uppercase text-slate-300 hover:border-mission-accent hover:text-mission-accent"
                >
                  ◎ inspect pad on 3D globe
                </button>
              </div>
            );
          })}
        </div>
      </section>

      {/* 4. STARBASE LIVE CAMS & STARSHIP PROGRAM + BOOSTER FLEET LEADERBOARD */}
      <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-2">
        {/* Starbase & Starship Operations */}
        <section className="flex flex-col gap-3 rounded-lg border border-orange-500/30 bg-mission-panel/60 p-4">
          <header className="flex items-center justify-between gap-2">
            <h2 className="font-mono text-xs uppercase tracking-widest text-orange-300">
              Starbase &amp; Starship Operations · Boca Chica TX
            </h2>
            <StatusBadge status={activeStream?.videoId ? 'LIVE' : 'SNAPSHOT'} />
          </header>

          {/* 24/7 Starbase Live Cameras */}
          {data.starship.streams.length > 0 ? (
            <div className="flex flex-col gap-2">
              <div className="flex flex-wrap gap-1">
                {data.starship.streams.map((st, idx) => (
                  <button
                    key={st.url}
                    type="button"
                    onClick={() => setActiveCamIdx(idx)}
                    aria-pressed={idx === activeCamIdx}
                    className={`rounded-full border px-2 py-0.5 font-mono text-[10px] ${
                      idx === activeCamIdx
                        ? 'border-orange-400 bg-orange-500/15 text-orange-300'
                        : 'border-mission-edge text-slate-400 hover:bg-mission-edge/40'
                    }`}
                  >
                    Cam {idx + 1}: {st.title.slice(0, 26)}
                    {st.title.length > 26 ? '…' : ''}
                  </button>
                ))}
              </div>
              {activeStream?.videoId ? (
                <div className="aspect-video w-full overflow-hidden rounded border border-mission-edge">
                  <iframe
                    key={activeStream.videoId}
                    title={activeStream.title}
                    src={`https://www.youtube.com/embed/${activeStream.videoId}?autoplay=1&mute=1`}
                    allow="autoplay; encrypted-media; picture-in-picture"
                    allowFullScreen
                    referrerPolicy="origin"
                    className="h-full w-full"
                  />
                </div>
              ) : null}
              {activeStream ? (
                <div className="flex items-center justify-between font-mono text-[10px] text-slate-400">
                  <span className="truncate">{activeStream.title}</span>
                  <a
                    href={activeStream.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="shrink-0 text-orange-300 underline"
                  >
                    YouTube ↗
                  </a>
                </div>
              ) : null}
            </div>
          ) : null}

          {/* Active Starship Hardware + Flight Log */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="rounded border border-mission-edge bg-mission-bg/40 p-2.5">
              <div className="mb-1.5 font-mono text-[10px] uppercase tracking-wider text-slate-400">
                active hardware roster
              </div>
              {data.starship.vehicles.length === 0 ? (
                <div className="text-xs text-slate-500">No active vehicles listed.</div>
              ) : (
                <ul className="flex max-h-44 flex-col gap-1 overflow-y-auto font-mono text-[11px]">
                  {data.starship.vehicles.map((v) => (
                    <li
                      key={`${v.kind}-${v.serial}`}
                      className="flex items-center justify-between rounded border border-mission-edge/60 bg-mission-panel/50 px-2 py-1"
                    >
                      <span className="text-slate-100">
                        {v.serial}{' '}
                        <span className="text-[9px] text-slate-500">({v.kind})</span>
                      </span>
                      <span className="rounded bg-mission-live/15 px-1.5 py-0.5 text-[9px] uppercase text-mission-live">
                        {v.status}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="rounded border border-mission-edge bg-mission-bg/40 p-2.5">
              <div className="mb-1.5 font-mono text-[10px] uppercase tracking-wider text-slate-400">
                Starship orbital flight log
              </div>
              {data.starship.previous.length === 0 ? (
                <div className="text-xs text-slate-500">No Starship flights returned.</div>
              ) : (
                <ul className="flex max-h-44 flex-col gap-1 overflow-y-auto font-mono text-[10px]">
                  {data.starship.previous.slice(0, 8).map((l) => {
                    const t = formatShortUtcAndBangkok(l.net);
                    return (
                      <li
                        key={l.id}
                        className="rounded border border-mission-edge/60 bg-mission-panel/50 px-2 py-1"
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="truncate text-slate-200">{l.name}</span>
                          <span
                            className={
                              l.status.abbrev === 'Success'
                                ? 'text-mission-live'
                                : 'text-mission-warn'
                            }
                          >
                            {l.status.abbrev}
                          </span>
                        </div>
                        <div className="text-[9px] text-slate-500">
                          {t.utc} · {t.bangkok}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>

          {data.starship.notices.length > 0 ? (
            <div className="rounded border border-mission-warn/40 bg-mission-warn/10 p-2.5 font-mono text-[10px]">
              <div className="mb-1 uppercase tracking-wider text-mission-warn">
                Starbase Road Closures &amp; Notices
              </div>
              <ul className="flex flex-col gap-1 text-slate-200">
                {data.starship.notices.slice(0, 4).map((n, i) => (
                  <li key={`${n.title}-${i}`}>
                    [{n.kind.toUpperCase()}] {n.title}
                    {n.from ? ` · ${formatShortUtcAndBangkok(n.from).utc}` : ''}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </section>

        {/* Active Booster Fleet Leaderboard */}
        <section className="flex flex-col rounded-lg border border-mission-edge bg-mission-panel/60 p-4">
          <header className="mb-3 flex items-center justify-between gap-2">
            <h2 className="font-mono text-xs uppercase tracking-widest text-slate-200">
              Active Booster Fleet Leaderboard ({data.boosters.length} cores)
            </h2>
            <StatusBadge status="REALTIME" />
          </header>

          {data.boosters.length === 0 ? (
            <div className="text-xs text-slate-500">No booster serial data returned yet.</div>
          ) : (
            <div className="max-h-[540px] overflow-x-auto overflow-y-auto pr-1">
              <table className="w-full min-w-[420px] border-collapse font-mono text-[11px]">
                <thead className="sticky top-0 bg-mission-panel text-[9px] uppercase tracking-wider text-slate-400">
                  <tr className="border-b border-mission-edge">
                    <th className="py-1.5 text-left">Core</th>
                    <th className="py-1.5 text-left">Flights</th>
                    <th className="py-1.5 text-left">Last Recovery</th>
                    <th className="py-1.5 text-left">Next Assigned</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-mission-edge/50">
                  {data.boosters.map((b) => {
                    const pct = Math.min(100, Math.round((b.maxFlight / 40) * 100));
                    return (
                      <tr key={b.serial} className="hover:bg-mission-bg/50">
                        <td className="py-2 pr-2">
                          <div className="font-bold text-orange-300">{b.serial}</div>
                          <div className="text-[9px] text-slate-500">{b.vehicleType}</div>
                        </td>
                        <td className="py-2 pr-2">
                          <div className="flex items-center gap-2">
                            <span className="w-6 font-bold text-slate-100">{b.maxFlight}</span>
                            <div className="h-1.5 w-16 overflow-hidden rounded bg-mission-edge">
                              <div
                                className="h-full bg-gradient-to-r from-mission-accent to-orange-400"
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                          </div>
                        </td>
                        <td className="py-2 pr-2 text-[10px]">
                          {b.lastLandingZone ? (
                            <span
                              className={
                                b.lastLandingSuccess === false
                                  ? 'text-mission-danger'
                                  : b.lastLandingSuccess === true
                                    ? 'text-mission-live'
                                    : 'text-slate-300'
                              }
                            >
                              {b.lastLandingSuccess === true
                                ? '✓ '
                                : b.lastLandingSuccess === false
                                  ? '✕ '
                                  : ''}
                              {b.lastLandingZone}
                              {b.lastLandingType ? ` (${b.lastLandingType})` : ''}
                            </span>
                          ) : (
                            <span className="text-slate-500">—</span>
                          )}
                        </td>
                        <td className="py-2 text-[10px]">
                          {b.upcomingMission ? (
                            <div>
                              <div className="max-w-[170px] truncate text-mission-accent">
                                {b.upcomingMission.replace(/^Falcon 9 Block 5 \|\s*/i, '')}
                              </div>
                              {b.upcomingNet ? (
                                <div className="text-[9px] text-slate-500">
                                  {formatShortUtcAndBangkok(b.upcomingNet).bangkok}
                                </div>
                              ) : null}
                            </div>
                          ) : (
                            <span className="text-slate-500">Turnaround</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>

      {/* 5. FULL SPACEX FLIGHT MANIFEST (UPCOMING & RECENT) */}
      <section className="rounded-lg border border-mission-edge bg-mission-panel/60 p-4">
        <header className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h2 className="font-mono text-xs uppercase tracking-widest text-slate-200">
              SpaceX Flight Manifest
            </h2>
            <div className="flex rounded border border-mission-edge bg-mission-bg/60 p-0.5 font-mono text-[10px]">
              {(['upcoming', 'recent'] as ManifestTab[]).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setManifestTab(t)}
                  aria-pressed={manifestTab === t}
                  className={`rounded px-2 py-0.5 uppercase ${
                    manifestTab === t
                      ? 'bg-orange-500/20 text-orange-300'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {t} ({t === 'upcoming' ? data.upcoming.length : data.recent.length})
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 font-mono text-[10px]">
            <div className="flex items-center gap-1">
              <span className="text-[9px] uppercase text-slate-500">Vehicle:</span>
              {(['All', 'Falcon 9', 'Falcon Heavy', 'Starship'] as VehicleFilter[]).map((vf) => (
                <button
                  key={vf}
                  type="button"
                  onClick={() => setVehicleFilter(vf)}
                  aria-pressed={vehicleFilter === vf}
                  className={`rounded-full border px-2 py-0.5 ${
                    vehicleFilter === vf
                      ? 'border-mission-accent bg-mission-accent/15 text-mission-accent'
                      : 'border-mission-edge text-slate-400'
                  }`}
                >
                  {vf}
                </button>
              ))}
            </div>
            <span className="hidden h-3 w-px bg-mission-edge sm:inline-block" aria-hidden="true" />
            <div className="flex items-center gap-1">
              <span className="text-[9px] uppercase text-slate-500">Recovery:</span>
              {(['All', 'ASDS', 'RTLS', 'Catch'] as RecoveryFilter[]).map((rf) => (
                <button
                  key={rf}
                  type="button"
                  onClick={() => setRecoveryFilter(rf)}
                  aria-pressed={recoveryFilter === rf}
                  className={`rounded-full border px-2 py-0.5 ${
                    recoveryFilter === rf
                      ? 'border-orange-400 bg-orange-500/15 text-orange-300'
                      : 'border-mission-edge text-slate-400'
                  }`}
                >
                  {rf}
                </button>
              ))}
            </div>
          </div>
        </header>

        {manifestList.length === 0 ? (
          <div className="text-xs text-slate-500">No SpaceX missions match these filters.</div>
        ) : (
          <div className="grid grid-cols-1 gap-2 md:grid-cols-2 xl:grid-cols-3">
            {manifestList.map((l) => {
              const st = l.stages?.[0];
              const t = formatShortUtcAndBangkok(l.net);
              const c = countdown(l.net, now);
              return (
                <div
                  key={l.id}
                  className="flex flex-col justify-between rounded border border-mission-edge bg-mission-bg/40 p-3 font-mono"
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="truncate text-xs font-semibold text-slate-100">{l.name}</div>
                        <div className="truncate text-[10px] text-slate-400">
                          {l.pad.name} · {l.pad.locationName ?? ''}
                        </div>
                      </div>
                      <span
                        className={`shrink-0 text-[10px] font-bold ${
                          l.status.abbrev === 'Go' || l.status.abbrev === 'Success'
                            ? 'text-mission-live'
                            : l.status.abbrev === 'Failure'
                              ? 'text-mission-danger'
                              : 'text-mission-warn'
                        }`}
                      >
                        {l.status.abbrev}
                      </span>
                    </div>

                    <div className="mt-2 flex flex-wrap gap-1 text-[9px]">
                      {st?.serial ? (
                        <span className="rounded border border-orange-400/40 bg-orange-500/10 px-1.5 py-0.5 text-orange-300">
                          {st.serial}
                          {st.flightNumber ? ` · F${st.flightNumber}` : ''}
                        </span>
                      ) : null}
                      {st?.landingLocation ? (
                        <span
                          className={`rounded border px-1.5 py-0.5 ${
                            st.landingSuccess === true
                              ? 'border-mission-live/40 bg-mission-live/10 text-mission-live'
                              : st.landingSuccess === false
                                ? 'border-mission-danger/40 bg-mission-danger/10 text-mission-danger'
                                : 'border-mission-edge text-slate-300'
                          }`}
                        >
                          {st.landingSuccess === true ? '✓ ' : st.landingSuccess === false ? '✕ ' : ''}
                          {st.landingType ? `${st.landingType} ` : ''}
                          {st.landingLocation}
                        </span>
                      ) : null}
                      {l.mission?.orbit ? (
                        <span className="rounded border border-mission-edge px-1.5 py-0.5 text-slate-400">
                          {l.mission.orbit}
                        </span>
                      ) : null}
                    </div>
                  </div>

                  <div className="mt-2 flex items-center justify-between border-t border-mission-edge/50 pt-1.5 text-[10px]">
                    <span className="text-slate-500">
                      {t.utc} · {t.bangkok}
                    </span>
                    <span className="text-mission-accent">{formatCountdown(c)}</span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <LaunchTheater
        open={launchTheaterOpen}
        onClose={() => setLaunchTheaterOpen(false)}
        {...(nextLaunch && { launch: nextLaunch })}
        {...(nextPadWx && { padWeather: nextPadWx })}
      />
    </div>
  );
}
