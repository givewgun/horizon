/**
 * Visual Local Atmosphere, Air Quality & 24h SVG Charts panel.
 *
 * Replaces text-only boxes with genuinely useful daily atmospheric telemetry:
 *   - Hero current conditions + wind vector + pressure + humidity
 *   - Air Quality (US AQI gauge bar, PM2.5, PM10, UV) + Stargazing Clarity verdict
 *   - Smooth SVG 24-hour temperature curve + precipitation probability bars
 *   - Daylight progress bar (Sunrise → Solar Noon → Sunset)
 *   - 7-day proportional temperature range bars
 */

import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { ApiOk, Forecast, HourlyForecastPoint } from '@horizon/shared';
import { apiGetWithStatus } from '../../lib/api.js';
import { useLocation } from '../../context/LocationContext.js';
import { useGlobeStore } from '../../lib/globeStore.js';
import { StatusBadge } from '../../components/common/StatusBadge.js';
import { Skeleton } from '../../components/common/Skeleton.js';
import { FeedFallback } from '../../components/common/FeedFallback.js';
import { compassDir } from '../../lib/orbits.js';
import {
  formatCalendarDate,
  formatLocalHour,
  formatShortUtcAndBangkok,
  formatUtcAndBangkok,
} from '../../lib/time.js';

export const WMO_CODES: Record<number, { name: string; icon: string }> = {
  0: { name: 'Clear sky', icon: '☀️' },
  1: { name: 'Mostly clear', icon: '🌤️' },
  2: { name: 'Partly cloudy', icon: '⛅' },
  3: { name: 'Overcast', icon: '☁️' },
  45: { name: 'Fog', icon: '🌫️' },
  48: { name: 'Rime fog', icon: '🌫️' },
  51: { name: 'Light drizzle', icon: '🌦️' },
  53: { name: 'Moderate drizzle', icon: '🌧️' },
  55: { name: 'Dense drizzle', icon: '🌧️' },
  56: { name: 'Freezing drizzle', icon: '🌧️' },
  57: { name: 'Heavy freezing drizzle', icon: '🌧️' },
  61: { name: 'Slight rain', icon: '🌧️' },
  63: { name: 'Moderate rain', icon: '🌧️' },
  65: { name: 'Heavy rain', icon: '⛈️' },
  66: { name: 'Freezing rain', icon: '🌨️' },
  67: { name: 'Heavy freezing rain', icon: '🌨️' },
  71: { name: 'Slight snow', icon: '🌨️' },
  73: { name: 'Moderate snow', icon: '❄️' },
  75: { name: 'Heavy snow', icon: '❄️' },
  77: { name: 'Snow grains', icon: '🌨️' },
  80: { name: 'Slight showers', icon: '🌦️' },
  81: { name: 'Moderate showers', icon: '🌧️' },
  82: { name: 'Violent showers', icon: '⛈️' },
  85: { name: 'Slight snow showers', icon: '🌨️' },
  86: { name: 'Heavy snow showers', icon: '❄️' },
  95: { name: 'Thunderstorm', icon: '⛈️' },
  96: { name: 'Thunderstorm w/ hail', icon: '⛈️' },
  99: { name: 'Severe hailstorm', icon: '⛈️' },
};

export function getWeatherName(code: number): { name: string; icon: string } {
  return WMO_CODES[code] ?? { name: `WMO ${code}`, icon: '🌡️' };
}

function aqiInfo(aqi: number): { label: string; advice: string; text: string; bar: string } {
  if (aqi <= 50) {
    return {
      label: 'Good',
      advice: 'Clean air — ideal for outdoor activity',
      text: 'text-mission-live',
      bar: 'bg-mission-live',
    };
  }
  if (aqi <= 100) {
    return {
      label: 'Moderate',
      advice: 'Acceptable air quality for most people',
      text: 'text-sky-400',
      bar: 'bg-sky-400',
    };
  }
  if (aqi <= 150) {
    return {
      label: 'Sensitive',
      advice: 'Elevated PM2.5 — consider mask for outdoor workouts',
      text: 'text-mission-warn',
      bar: 'bg-mission-warn',
    };
  }
  return {
    label: 'Unhealthy',
    advice: 'High PM2.5 — N95 recommended outdoors',
    text: 'text-mission-danger',
    bar: 'bg-mission-danger',
  };
}

function HourlySvgChart({
  points,
  utcOffsetSeconds,
}: {
  points: HourlyForecastPoint[];
  utcOffsetSeconds: number;
}): JSX.Element | null {
  const sliced = points.slice(0, 24);
  if (sliced.length < 2) return null;

  const w = 520;
  const h = 132;
  const padL = 26;
  const padR = 14;
  const padT = 20;
  const padB = 26;
  const chartW = w - padL - padR;
  const chartH = h - padT - padB;

  const temps = sliced.map((p) => p.temperatureC);
  const minT = Math.min(...temps);
  const maxT = Math.max(...temps);
  const spanT = Math.max(2, maxT - minT);

  const xAt = (i: number): number => padL + (i / (sliced.length - 1)) * chartW;
  const yAt = (t: number): number => padT + (1 - (t - minT) / spanT) * chartH;

  const linePath = sliced
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${xAt(i).toFixed(1)} ${yAt(p.temperatureC).toFixed(1)}`)
    .join(' ');
  const areaPath = `${linePath} L ${xAt(sliced.length - 1).toFixed(1)} ${(padT + chartH).toFixed(1)} L ${padL} ${(padT + chartH).toFixed(1)} Z`;

  return (
    <div className="rounded-lg border border-mission-edge/80 bg-mission-bg/50 p-2.5">
      <div className="mb-1 flex items-center justify-between font-mono text-[10px]">
        <span className="uppercase tracking-wider text-slate-400">24h Temp &amp; Rain Probability</span>
        <span className="text-slate-400">
          {minT.toFixed(0)}° – <strong className="text-orange-300">{maxT.toFixed(0)}°C</strong>
        </span>
      </div>
      <svg viewBox={`0 0 ${w} ${h}`} className="h-32 w-full" role="img" aria-label="24-hour temperature and precipitation chart">
        <defs>
          <linearGradient id="tempFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.32" />
            <stop offset="100%" stopColor="#38bdf8" stopOpacity="0.02" />
          </linearGradient>
        </defs>

        {/* Rain probability bars behind the temperature curve */}
        {sliced.map((p, i) => {
          const barH = (Math.min(100, Math.max(0, p.precipProbability)) / 100) * (chartH * 0.65);
          const barW = Math.max(4, chartW / sliced.length - 4);
          return barH > 1 ? (
            <rect
              key={`rain-${p.at}`}
              x={xAt(i) - barW / 2}
              y={padT + chartH - barH}
              width={barW}
              height={barH}
              rx={1.5}
              fill="#0ea5e9"
              fillOpacity={0.3}
            />
          ) : null;
        })}

        {/* Temperature area + line */}
        <path d={areaPath} fill="url(#tempFill)" />
        <path d={linePath} fill="none" stroke="#38bdf8" strokeWidth="2.2" strokeLinejoin="round" />

        {/* Key time & temperature markers every 4 hours */}
        {sliced.map((p, i) => {
          if (i % 4 !== 0 && i !== sliced.length - 1) return null;
          const x = xAt(i);
          const y = yAt(p.temperatureC);
          return (
            <g key={`lbl-${p.at}`}>
              <circle cx={x} cy={y} r={3} fill="#e0f2fe" stroke="#0284c7" strokeWidth="1.5" />
              <text
                x={x}
                y={Math.max(12, y - 7)}
                textAnchor="middle"
                fill="#e2e8f0"
                fontSize="10"
                fontFamily="ui-monospace, monospace"
              >
                {p.temperatureC.toFixed(0)}°
              </text>
              <text
                x={x}
                y={h - 6}
                textAnchor="middle"
                fill="#94a3b8"
                fontSize="9"
                fontFamily="ui-monospace, monospace"
              >
                {formatLocalHour(p.at, utcOffsetSeconds).slice(0, 2)}h
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

export function LocalForecast(): JSX.Element {
  const { location } = useLocation();
  const pin = useGlobeStore((s) => s.pin);
  const lat = pin?.lat ?? location.lat;
  const lon = pin?.lon ?? location.lon;
  const placeLabel = pin
    ? pin.label ?? `Pin (${pin.lat.toFixed(2)}, ${pin.lon.toFixed(2)})`
    : (location.label?.split(',')[0] ?? `${lat.toFixed(2)}, ${lon.toFixed(2)}`);

  const { data: result, isLoading, isError, refetch } = useQuery<ApiOk<Forecast>>({
    queryKey: ['forecast', lat.toFixed(2), lon.toFixed(2)],
    queryFn: async () => {
      const r = await apiGetWithStatus<Forecast>(`/forecast?lat=${lat}&lon=${lon}`);
      if (!r.ok) throw new Error(r.error);
      return r;
    },
    refetchInterval: 10 * 60 * 1000,
  });

  const weekBounds = useMemo(() => {
    const daily = result?.data.daily ?? [];
    if (daily.length === 0) return { min: 0, max: 40 };
    return {
      min: Math.min(...daily.map((d) => d.tMinC)),
      max: Math.max(...daily.map((d) => d.tMaxC)),
    };
  }, [result]);

  if (isLoading) {
    return (
      <section className="rounded-xl border border-mission-edge bg-mission-panel/70 p-4">
        <header className="mb-3 flex items-center justify-between">
          <h2 className="font-mono text-xs uppercase tracking-widest text-slate-200">
            Atmosphere &amp; Air · {placeLabel}
          </h2>
          <StatusBadge status="REALTIME" />
        </header>
        <Skeleton rows={6} />
      </section>
    );
  }

  if (isError || !result) {
    return (
      <section className="rounded-xl border border-mission-edge bg-mission-panel/70 p-4">
        <header className="mb-3 flex items-center justify-between">
          <h2 className="font-mono text-xs uppercase tracking-widest text-slate-200">
            Atmosphere &amp; Air · {placeLabel}
          </h2>
          <StatusBadge status="SNAPSHOT" />
        </header>
        <FeedFallback
          feedName="forecast"
          message="Open-Meteo upstream unavailable"
          onRetry={() => void refetch()}
        />
      </section>
    );
  }

  const forecast = result.data;
  const current = forecast.current;
  const weather = getWeatherName(current.weatherCode);
  const obsTime = formatUtcAndBangkok(current.at);
  const today = forecast.daily[0];
  const aqi = forecast.airQuality;
  const aqiMeta = aqi ? aqiInfo(aqi.usAqi) : null;

  // Stargazing clarity score from cloud cover.
  const clouds = current.cloudCoverPct ?? 50;
  const skyVerdict =
    clouds <= 20
      ? { label: 'Clear Sky', cls: 'text-mission-live' }
      : clouds <= 55
        ? { label: 'Partial Sky', cls: 'text-sky-400' }
        : { label: 'Overcast', cls: 'text-slate-400' };

  // Daylight progress ratio.
  let daylightPct: number | null = null;
  if (today?.sunrise && today?.sunset) {
    const sr = new Date(today.sunrise).getTime();
    const ss = new Date(today.sunset).getTime();
    const nowMs = Date.now();
    if (ss > sr) {
      daylightPct = Math.max(0, Math.min(100, Math.round(((nowMs - sr) / (ss - sr)) * 100)));
    }
  }

  const weekSpan = Math.max(1, weekBounds.max - weekBounds.min);

  return (
    <section className="flex flex-col gap-3 rounded-xl border border-mission-edge bg-mission-panel/70 p-3.5 shadow-lg sm:p-4">
      <header className="flex items-center justify-between gap-2">
        <h2 className="truncate font-mono text-xs font-semibold uppercase tracking-widest text-slate-100">
          Atmosphere &amp; Air · {placeLabel}
        </h2>
        <StatusBadge status={result.status} ageMs={result.ageMs} />
      </header>

      {/* Hero Current Conditions + Quick Metrics */}
      <div className="rounded-lg border border-mission-edge bg-gradient-to-br from-mission-bg/80 to-sky-950/20 p-3.5">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="text-4xl" aria-hidden="true">{weather.icon}</span>
            <div>
              <div className="font-mono text-3xl font-bold tracking-tight text-slate-100">
                {current.temperatureC.toFixed(1)}°C
              </div>
              <div className="text-xs text-slate-300">
                {weather.name}
                {current.apparentTemperatureC !== undefined
                  ? ` · feels ${current.apparentTemperatureC.toFixed(0)}°C`
                  : ''}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-right font-mono text-[11px]">
            <div>
              <div className="text-[9px] text-slate-500">WIND</div>
              <div className="text-slate-200">
                {current.windKph.toFixed(0)} km/h{' '}
                {current.windDirectionDeg !== undefined ? compassDir(current.windDirectionDeg) : ''}
              </div>
            </div>
            <div>
              <div className="text-[9px] text-slate-500">HUMIDITY</div>
              <div className="text-slate-200">{current.humidityPct ?? '—'}%</div>
            </div>
            <div>
              <div className="text-[9px] text-slate-500">PRESSURE</div>
              <div className="text-slate-300">
                {current.pressureHpa !== undefined ? `${current.pressureHpa.toFixed(0)} hPa` : '—'}
              </div>
            </div>
            <div>
              <div className="text-[9px] text-slate-500">STARGAZING</div>
              <div className={skyVerdict.cls}>{skyVerdict.label}</div>
            </div>
          </div>
        </div>

        {/* Daylight progress bar */}
        {today?.sunrise && today?.sunset ? (
          <div className="mt-3 border-t border-mission-edge/70 pt-2 font-mono text-[10px]">
            <div className="flex justify-between text-slate-400">
              <span>☀ Rise {formatShortUtcAndBangkok(today.sunrise).bangkok}</span>
              <span>☾ Set {formatShortUtcAndBangkok(today.sunset).bangkok}</span>
            </div>
            {daylightPct !== null ? (
              <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-mission-edge">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-amber-400 via-yellow-300 to-orange-500"
                  style={{ width: `${daylightPct}%` }}
                />
              </div>
            ) : null}
          </div>
        ) : null}

        <div className="mt-2 font-mono text-[10px] text-slate-500">
          {obsTime.utc} · {obsTime.bangkok}
        </div>
      </div>

      {/* Dedicated Air Quality & PM2.5 Command Card */}
      {aqi && aqiMeta ? (
        <div className="rounded-lg border border-mission-edge bg-mission-bg/50 p-3 font-mono">
          <div className="flex items-center justify-between gap-2">
            <div>
              <span className="text-[10px] uppercase tracking-wider text-slate-400">US AQI · </span>
              <span className={`text-sm font-bold ${aqiMeta.text}`}>
                {aqi.usAqi} ({aqiMeta.label})
              </span>
            </div>
            <div className="flex gap-3 text-[10px] text-slate-300">
              <span>PM2.5 <strong>{aqi.pm25}</strong></span>
              <span>PM10 <strong>{aqi.pm10}</strong></span>
              {aqi.uvIndex !== undefined ? <span>UV <strong>{aqi.uvIndex}</strong></span> : null}
            </div>
          </div>
          <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-mission-edge">
            <div
              className={`h-full rounded-full ${aqiMeta.bar}`}
              style={{ width: `${Math.min(100, Math.round((aqi.usAqi / 250) * 100))}%` }}
            />
          </div>
          <div className="mt-1 text-[10px] text-slate-400">{aqiMeta.advice}</div>
        </div>
      ) : null}

      {/* SVG 24-Hour Temperature + Precipitation Chart */}
      <HourlySvgChart
        points={forecast.hourly}
        utcOffsetSeconds={forecast.utcOffsetSeconds ?? 0}
      />

      {/* 7-Day Range Bars */}
      {forecast.daily.length > 0 ? (
        <div>
          <h3 className="mb-1.5 font-mono text-[10px] uppercase tracking-wider text-slate-400">
            7-day outlook
          </h3>
          <div className="space-y-1">
            {forecast.daily.slice(0, 7).map((point) => {
              const dayWeather = getWeatherName(point.weatherCode);
              const leftPct = ((point.tMinC - weekBounds.min) / weekSpan) * 100;
              const widthPct = Math.max(8, ((point.tMaxC - point.tMinC) / weekSpan) * 100);
              return (
                <div
                  key={point.date}
                  className="grid grid-cols-[108px_28px_32px_1fr_72px] items-center gap-2 rounded-md border border-mission-edge/50 bg-mission-bg/40 px-2.5 py-1.5 font-mono text-[11px]"
                >
                  <div className="min-w-0">
                    <div className="truncate text-slate-200">{formatCalendarDate(point.date)}</div>
                    <div className="truncate text-[9px] text-slate-500">{dayWeather.name}</div>
                  </div>
                  <div className="text-center text-base" title={dayWeather.name}>{dayWeather.icon}</div>
                  <div className="text-right text-[10px] text-sky-400">
                    {point.precipProbabilityMax !== undefined ? `${point.precipProbabilityMax}%` : ''}
                  </div>
                  <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-mission-edge">
                    <div
                      className="absolute inset-y-0 rounded-full bg-gradient-to-r from-sky-400 via-amber-300 to-orange-400"
                      style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                    />
                  </div>
                  <div className="text-right">
                    <span className="text-slate-400">{point.tMinC.toFixed(0)}°</span>
                    <span className="mx-1 text-slate-600">/</span>
                    <span className="font-semibold text-slate-100">{point.tMaxC.toFixed(0)}°</span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : null}
    </section>
  );
}
