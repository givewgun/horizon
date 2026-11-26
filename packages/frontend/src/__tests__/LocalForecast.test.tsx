import { describe, expect, it, vi, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { Forecast } from '@horizon/shared';
import { getWeatherName, LocalForecast } from '../modes/earth/LocalForecast.js';
import { LocationProvider } from '../context/LocationContext.js';

const sampleForecast: Forecast = {
  location: { lat: 13.7563, lon: 100.5018 },
  current: {
    temperatureC: 31.2,
    apparentTemperatureC: 35.0,
    humidityPct: 72,
    pressureHpa: 1010,
    cloudCoverPct: 35,
    windKph: 14,
    windDirectionDeg: 180,
    weatherCode: 2,
    at: '2026-11-26T14:00:00.000Z',
  },
  hourly: [
    { at: '2026-11-26T14:00:00.000Z', temperatureC: 31, precipProbability: 20, weatherCode: 2 },
  ],
  daily: [
    {
      date: '2026-11-26',
      weatherCode: 73,
      tMaxC: 33,
      tMinC: 24,
      precipProbabilityMax: 40,
    },
  ],
  airQuality: { usAqi: 54, pm25: 13.2, pm10: 21.0, uvIndex: 4.5 },
  timezone: 'Asia/Bangkok',
  utcOffsetSeconds: 25200,
  fetchedAt: '2026-11-26T14:00:00.000Z',
};

function withProviders(ui: React.ReactNode): JSX.Element {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return (
    <QueryClientProvider client={qc}>
      <LocationProvider>{ui}</LocationProvider>
    </QueryClientProvider>
  );
}

const origFetch = globalThis.fetch;

describe('LocalForecast', () => {
  afterEach(() => {
    globalThis.fetch = origFetch;
  });

  it('maps snow and freezing rain WMO codes cleanly', () => {
    expect(getWeatherName(73).name).toBe('Moderate snow');
    expect(getWeatherName(66).name).toBe('Freezing rain');
    expect(getWeatherName(56).name).toBe('Freezing drizzle');
  });

  it('renders loaded forecast with AQI and UTC + ICT timestamps', async () => {
    globalThis.fetch = vi.fn(async () =>
      new Response(JSON.stringify({ ok: true, data: sampleForecast, status: 'REALTIME' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    ) as typeof fetch;

    render(withProviders(<LocalForecast />));
    await waitFor(() => {
      expect(screen.getByText(/31\.2°C/)).toBeInTheDocument();
    });
    expect(screen.getByText(/US AQI/)).toBeInTheDocument();
    expect(screen.getByText(/Moderate snow/)).toBeInTheDocument();
    expect(screen.getByText(/UTC.*ICT/)).toBeInTheDocument();
  });

  it('renders FeedFallback with retry on upstream error', async () => {
    globalThis.fetch = vi.fn(async () =>
      new Response(JSON.stringify({ ok: false, error: 'down' }), { status: 502 }),
    ) as typeof fetch;

    render(withProviders(<LocalForecast />));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /retry/i })).toBeInTheDocument();
    });
  });
});
