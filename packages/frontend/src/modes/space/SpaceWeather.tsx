/**
 * Space-weather command panel (NOAA SWPC).
 * Surfaces live Kp gauge, NOAA R/S/G space-weather scales, 3-day Kp forecast,
 * RTSW solar wind (speed, density, IMF Bz & Bt), GOES X-ray flare class,
 * F10.7 cm solar radio flux, aurora visibility for observer/pin latitude, and
 * live NOAA SWPC alerts/watches/warnings.
 */

import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { ApiOk, KpReading, SpaceWeather } from '@horizon/shared';
import { apiGetWithStatus } from '../../lib/api.js';
import { useLocation } from '../../context/LocationContext.js';
import { useGlobeStore } from '../../lib/globeStore.js';
import { StatusBadge } from '../../components/common/StatusBadge.js';
import { Skeleton } from '../../components/common/Skeleton.js';
import { FeedFallback } from '../../components/common/FeedFallback.js';
import { formatShortUtcAndBangkok, formatUtcAndBangkok } from '../../lib/time.js';

function kpTextColor(kp: number): string {
  if (kp < 4) return 'text-mission-live';
  if (kp < 5) return 'text-mission-realtime';
  if (kp < 7) return 'text-mission-warn';
  return 'text-mission-danger';
}
function kpBgColor(kp: number): string {
  if (kp < 4) return 'bg-mission-live';
  if (kp < 5) return 'bg-mission-realtime';
  if (kp < 7) return 'bg-mission-warn';
  return 'bg-mission-danger';
}
function flareTextColor(cls: string): string {
  const letter = cls[0];
  if (letter === 'X') return 'text-mission-danger';
  if (letter === 'M') return 'text-mission-warn';
  if (letter === 'C') return 'text-mission-realtime';
  return 'text-mission-live';
}
function scalePillTone(level: number): string {
  if (level >= 4) return 'border-mission-danger/60 bg-mission-danger/15 text-mission-danger';
  if (level >= 2) return 'border-mission-warn/60 bg-mission-warn/15 text-mission-warn';
  if (level >= 1) return 'border-mission-realtime/60 bg-mission-realtime/15 text-mission-realtime';
  return 'border-mission-live/40 bg-mission-live/10 text-mission-live';
}

function KpGauge({ kp }: { kp: number }): JSX.Element {
  const pct = Math.min(1, Math.max(0, kp / 9));
  return (
    <div className="flex items-center gap-3">
      <div className={`font-mono text-3xl font-semibold ${kpTextColor(kp)}`}>{kp.toFixed(1)}</div>
      <div className="flex-1">
        <div className="h-2 w-full overflow-hidden rounded bg-mission-edge">
          <div className={`h-full ${kpBgColor(kp)}`} style={{ width: `${pct * 100}%` }} />
        </div>
        <div className="mt-0.5 flex justify-between font-mono text-[10px] text-slate-500">
          <span>0 quiet</span>
          <span>5 G1 storm</span>
          <span>9 G5 extreme</span>
        </div>
      </div>
    </div>
  );
}

function ForecastStrip({ items }: { items: KpReading[] }): JSX.Element {
  if (items.length === 0) {
    return <div className="text-xs text-slate-500">No forecast points published.</div>;
  }
  return (
    <ol className="flex items-end gap-1 overflow-x-auto pb-1">
      {items.map((r) => {
        const h = Math.round(8 + (Math.min(9, Math.max(0, r.kp)) / 9) * 44);
        const t = formatShortUtcAndBangkok(r.time);
        return (
          <li
            key={r.time}
            className="flex w-9 shrink-0 flex-col items-center"
            title={`${t.utc} / ${t.bangkok} · Kp ${r.kp.toFixed(1)} (${r.kind})${r.noaaScale ? ` · ${r.noaaScale}` : ''}`}
          >
            <span className="mb-0.5 font-mono text-[8px] text-slate-500">{r.kp.toFixed(0)}</span>
            <div
              className={`w-3 rounded-t ${kpBgColor(r.kp)}`}
              style={{ height: `${h}px` }}
              aria-label={`Kp ${r.kp.toFixed(1)}`}
            />
            <div className="mt-1 font-mono text-[9px] text-slate-500">
              {new Date(r.time).getUTCHours().toString().padStart(2, '0')}Z
            </div>
          </li>
        );
      })}
    </ol>
  );
}

interface MetricProps {
  label: string;
  value: string;
  hint?: string;
  tone?: string;
}
function Metric({ label, value, hint, tone = 'text-slate-100' }: MetricProps): JSX.Element {
  return (
    <div className="rounded border border-mission-edge bg-mission-bg/40 p-2">
      <div className="font-mono text-[10px] uppercase tracking-wider text-slate-400">
        {label}
      </div>
      <div className={`font-mono text-base font-semibold ${tone}`}>{value}</div>
      {hint ? <div className="truncate font-mono text-[10px] text-slate-500">{hint}</div> : null}
    </div>
  );
}

export function SpaceWeatherPanel(): JSX.Element {
  const { location } = useLocation();
  const pin = useGlobeStore((s) => s.pin);
  const effectiveLat = pin?.lat ?? location.lat;

  const { data: result, isLoading, isError, refetch } = useQuery<ApiOk<SpaceWeather>>({
    queryKey: ['spaceweather', Math.round(effectiveLat)],
    queryFn: async () => {
      const r = await apiGetWithStatus<SpaceWeather>(`/spaceweather?lat=${effectiveLat}`);
      if (!r.ok) throw new Error(r.error);
      return r;
    },
    staleTime: 5 * 60_000,
    refetchInterval: 5 * 60_000,
  });

  const data = result?.data;

  const latitudeNote = useMemo(() => {
    const absLat = Math.abs(effectiveLat);
    if (absLat < 40) return 'Aurora from this latitude requires an extreme G4–G5 geomagnetic storm.';
    if (absLat < 55) return 'Aurora visible from this latitude during moderate G2–G3 storms.';
    return 'High-latitude auroral oval — visible on most active nights.';
  }, [effectiveLat]);

  return (
    <section className="rounded-lg border border-mission-edge bg-mission-panel/60 p-4">
      <header className="mb-3 flex items-center justify-between gap-2">
        <h2 className="font-mono text-xs uppercase tracking-widest text-slate-200">
          Space weather · NOAA SWPC
        </h2>
        <StatusBadge status={result?.status ?? 'LIVE'} ageMs={result?.ageMs} />
      </header>

      {isLoading ? (
        <Skeleton rows={4} />
      ) : isError || !data ? (
        <FeedFallback
          feedName="space weather"
          message="upstream unavailable"
          onRetry={() => void refetch()}
        />
      ) : (
        <div className="flex flex-col gap-3">
          {/* NOAA R/S/G Space Weather Scales */}
          {data.noaaScales ? (
            <div className="grid grid-cols-3 gap-1.5 font-mono text-[10px]">
              <div className={`rounded border px-2 py-1 text-center ${scalePillTone(data.noaaScales.r.scale)}`}>
                <div className="text-xs font-bold">R{data.noaaScales.r.scale}</div>
                <div className="truncate text-[9px] opacity-80">Radio · {data.noaaScales.r.text}</div>
              </div>
              <div className={`rounded border px-2 py-1 text-center ${scalePillTone(data.noaaScales.s.scale)}`}>
                <div className="text-xs font-bold">S{data.noaaScales.s.scale}</div>
                <div className="truncate text-[9px] opacity-80">Solar · {data.noaaScales.s.text}</div>
              </div>
              <div className={`rounded border px-2 py-1 text-center ${scalePillTone(data.noaaScales.g.scale)}`}>
                <div className="text-xs font-bold">G{data.noaaScales.g.scale}</div>
                <div className="truncate text-[9px] opacity-80">Geomag · {data.noaaScales.g.text}</div>
              </div>
            </div>
          ) : null}

          <div>
            <div className="mb-1 font-mono text-[10px] uppercase tracking-wider text-slate-400">
              planetary K-index ({data.current.kind})
            </div>
            <KpGauge kp={data.current.kp} />
            <div className="mt-1 font-mono text-[10px] text-slate-500">
              {formatUtcAndBangkok(data.current.time).utc} · {formatUtcAndBangkok(data.current.time).bangkok}
            </div>
          </div>

          <div>
            <div className="mb-1 font-mono text-[10px] uppercase tracking-wider text-slate-400">
              3-day forecast (Kp per 3h window)
            </div>
            <ForecastStrip items={data.forecast} />
          </div>

          <div className="grid grid-cols-2 gap-2">
            {data.solarWind ? (
              <>
                <Metric
                  label={`solar wind${data.solarWind.source ? ` · ${data.solarWind.source}` : ''}`}
                  value={`${data.solarWind.speedKms.toFixed(0)} km/s`}
                  hint={`density ${data.solarWind.densityPcc.toFixed(1)} p/cc`}
                  tone={data.solarWind.speedKms >= 600 ? 'text-mission-warn' : 'text-slate-100'}
                />
                <Metric
                  label="IMF Bz / Bt"
                  value={`${data.solarWind.bzNt.toFixed(1)} nT`}
                  hint={`${data.solarWind.btNt !== undefined ? `Bt ${data.solarWind.btNt.toFixed(1)} · ` : ''}${data.solarWind.bzNt < 0 ? 'southward' : 'northward'}`}
                  tone={data.solarWind.bzNt <= -5 ? 'text-mission-warn' : 'text-slate-100'}
                />
              </>
            ) : null}
            {data.xray ? (
              <Metric
                label="GOES X-ray flare"
                value={data.xray.flareClass}
                hint={`long ${(data.xray.longWm2 * 1e6).toFixed(2)} µW/m²`}
                tone={flareTextColor(data.xray.flareClass)}
              />
            ) : null}
            {data.f107Flux !== undefined ? (
              <Metric
                label="F10.7 solar flux"
                value={`${data.f107Flux} sfu`}
                hint={data.f107Flux >= 150 ? 'high solar activity' : 'moderate/quiet'}
              />
            ) : null}
            <Metric
              label="aurora chance"
              value={`${((data.auroraLikelihood ?? 0) * 100).toFixed(0)}%`}
              hint={`lat ${effectiveLat.toFixed(1)}°${pin ? ' (pin)' : ''}`}
            />
          </div>

          <div className="rounded border border-mission-edge bg-mission-bg/40 p-2 text-[11px] text-slate-300">
            {latitudeNote}
          </div>

          {data.alerts && data.alerts.length > 0 ? (
            <div className="rounded border border-mission-edge bg-mission-bg/50 p-2">
              <div className="mb-1 font-mono text-[10px] uppercase tracking-wider text-slate-400">
                latest SWPC advisories
              </div>
              <ul className="flex max-h-28 flex-col gap-1 overflow-y-auto text-[10px]">
                {data.alerts.slice(0, 4).map((a) => (
                  <li key={a.id} className="border-l-2 border-mission-warn/60 pl-2">
                    <div className="font-mono text-slate-200">
                      <span className="text-mission-warn">[{a.category}]</span> {a.summary}
                    </div>
                    <div className="font-mono text-[9px] text-slate-500">
                      {formatShortUtcAndBangkok(a.issuedAt).utc} · {formatShortUtcAndBangkok(a.issuedAt).bangkok}
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      )}
    </section>
  );
}
