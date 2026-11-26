/**
 * Local weather + atmospheric telemetry + Air Quality panel (Open-Meteo).
 * Supports complete WMO weather code table, feels-like, humidity, pressure,
 * cloud cover, wind direction, sunrise/sunset, US AQI / PM2.5 / PM10 / UV,
 * forward-looking 24h hourly strip in location-local hours, and 7-day forecast
 * with timezone-safe calendar dates.
 */

import { useQuery } from '@tanstack/react-query';
import type { ApiOk, Forecast } from '@horizon/shared';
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

function aqiBadge(aqi: number): { label: string; cls: string } {
  if (aqi <= 50) return { label: 'Good', cls: 'text-mission-live' };
  if (aqi <= 100) return { label: 'Moderate', cls: 'text-mission-realtime' };
  if (aqi <= 150) return { label: 'Sensitive', cls: 'text-mission-warn' };
  return { label: 'Unhealthy', cls: 'text-mission-danger' };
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

  if (isLoading) {
    return (
      <section className="rounded-lg border border-mission-edge bg-mission-panel/60 p-4">
        <header className="mb-3 flex items-center justify-between">
          <h2 className="font-mono text-xs uppercase tracking-widest text-slate-200">
            Local forecast · {placeLabel}
          </h2>
          <StatusBadge status="REALTIME" />
        </header>
        <Skeleton rows={5} />
      </section>
    );
  }

  if (isError || !result) {
    return (
      <section className="rounded-lg border border-mission-edge bg-mission-panel/60 p-4">
        <header className="mb-3 flex items-center justify-between">
          <h2 className="font-mono text-xs uppercase tracking-widest text-slate-200">
            Local forecast · {placeLabel}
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
  const aqiInfo = aqi ? aqiBadge(aqi.usAqi) : null;

  return (
    <section className="rounded-lg border border-mission-edge bg-mission-panel/60 p-4">
      <header className="mb-3 flex items-center justify-between gap-2">
        <h2 className="truncate font-mono text-xs uppercase tracking-widest text-slate-200">
          Atmosphere · {placeLabel}
        </h2>
        <StatusBadge status={result.status} ageMs={result.ageMs} />
      </header>

      {/* Current conditions */}
      <div className="mb-3 rounded-lg border border-mission-edge bg-mission-bg/50 p-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="text-3xl" aria-hidden="true">{weather.icon}</div>
            <div>
              <div className="font-mono text-2xl font-bold text-slate-100">
                {current.temperatureC.toFixed(1)}°C
              </div>
              <div className="text-xs text-slate-400">
                {weather.name}
                {current.apparentTemperatureC !== undefined
                  ? ` · feels ${current.apparentTemperatureC.toFixed(0)}°C`
                  : ''}
              </div>
            </div>
          </div>
          <div className="text-right font-mono text-[11px] text-slate-300">
            <div>
              Wind {current.windKph.toFixed(0)} km/h
              {current.windDirectionDeg !== undefined ? ` ${compassDir(current.windDirectionDeg)}` : ''}
            </div>
            {current.humidityPct !== undefined ? (
              <div className="text-slate-400">RH {current.humidityPct}%</div>
            ) : null}
            {current.pressureHpa !== undefined ? (
              <div className="text-slate-500">{current.pressureHpa.toFixed(0)} hPa</div>
            ) : null}
          </div>
        </div>

        {/* Extra telemetry chips: clouds, AQI, UV, sunrise/sunset */}
        <div className="mt-2.5 grid grid-cols-2 gap-1.5 border-t border-mission-edge/70 pt-2 font-mono text-[10px]">
          {aqi && aqiInfo ? (
            <div className="rounded border border-mission-edge/60 bg-mission-panel/60 px-2 py-1">
              <span className="text-slate-500">US AQI </span>
              <span className={`font-semibold ${aqiInfo.cls}`}>
                {aqi.usAqi} ({aqiInfo.label})
              </span>
              <div className="text-[9px] text-slate-500">
                PM2.5 {aqi.pm25} · PM10 {aqi.pm10}
              </div>
            </div>
          ) : null}
          {current.cloudCoverPct !== undefined || aqi?.uvIndex !== undefined ? (
            <div className="rounded border border-mission-edge/60 bg-mission-panel/60 px-2 py-1">
              <span className="text-slate-500">SKY </span>
              <span className="text-slate-200">
                {current.cloudCoverPct !== undefined ? `Clouds ${current.cloudCoverPct}%` : ''}
              </span>
              {aqi?.uvIndex !== undefined ? (
                <div className="text-[9px] text-slate-500">UV Index {aqi.uvIndex}</div>
              ) : null}
            </div>
          ) : null}
        </div>

        {today?.sunrise && today?.sunset ? (
          <div className="mt-2 flex flex-wrap justify-between gap-1 font-mono text-[10px] text-slate-500">
            <span>☀ Rise: {formatShortUtcAndBangkok(today.sunrise).bangkok}</span>
            <span>☾ Set: {formatShortUtcAndBangkok(today.sunset).bangkok}</span>
          </div>
        ) : null}

        <div className="mt-1.5 font-mono text-[10px] text-slate-500">
          {obsTime.utc} · {obsTime.bangkok}
        </div>
      </div>

      {/* Next 24h hourly strip */}
      {forecast.hourly.length > 0 ? (
        <div className="mb-3">
          <h3 className="mb-1.5 font-mono text-[10px] uppercase tracking-wider text-slate-400">
            Next 24 hours ({forecast.timezone ?? 'local'})
          </h3>
          <div className="flex gap-1.5 overflow-x-auto pb-1.5">
            {forecast.hourly.slice(0, 24).map((point) => {
              const hr = formatLocalHour(point.at, forecast.utcOffsetSeconds ?? 0);
              const icon = point.weatherCode !== undefined ? getWeatherName(point.weatherCode).icon : null;
              return (
                <div
                  key={point.at}
                  className="flex min-w-[54px] flex-col items-center rounded border border-mission-edge/70 bg-mission-bg/40 p-1.5 font-mono text-[10px]"
                  title={`${formatUtcAndBangkok(point.at).utc} · ${formatUtcAndBangkok(point.at).bangkok}`}
                >
                  <div className="text-slate-400">{hr}</div>
                  {icon ? <div className="my-0.5 text-sm">{icon}</div> : null}
                  <div className="font-semibold text-slate-100">{point.temperatureC.toFixed(0)}°</div>
                  <div className="text-[9px] text-mission-accent">{point.precipProbability}%</div>
                </div>
              );
            })}
          </div>
        </div>
      ) : null}

      {/* 7-day daily strip */}
      {forecast.daily.length > 0 ? (
        <div>
          <h3 className="mb-1.5 font-mono text-[10px] uppercase tracking-wider text-slate-400">
            7-day outlook
          </h3>
          <div className="space-y-1">
            {forecast.daily.slice(0, 7).map((point) => {
              const dayWeather = getWeatherName(point.weatherCode);
              return (
                <div
                  key={point.date}
                  className="flex items-center justify-between rounded border border-mission-edge/60 bg-mission-bg/40 px-2.5 py-1.5 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <div className="font-mono text-[11px] text-slate-200">
                      {formatCalendarDate(point.date)}
                    </div>
                    <div className="truncate text-[10px] text-slate-500">{dayWeather.name}</div>
                  </div>
                  <div className="mx-2 flex items-center gap-2">
                    {point.precipProbabilityMax !== undefined ? (
                      <span className="font-mono text-[10px] text-mission-accent">
                        {point.precipProbabilityMax}%
                      </span>
                    ) : null}
                    <span className="text-base">{dayWeather.icon}</span>
                  </div>
                  <div className="w-16 text-right font-mono text-[11px]">
                    <span className="font-semibold text-slate-100">{point.tMaxC.toFixed(0)}°</span>
                    <span className="text-slate-500"> / {point.tMinC.toFixed(0)}°</span>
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
