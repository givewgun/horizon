import { describe, expect, it, vi, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { SpaceXDashboard } from '@horizon/shared';
import { SpaceXMode } from '../modes/spacex/SpaceXMode.js';

const mockDashboard: SpaceXDashboard = {
  upcoming: [
    {
      id: 'sx-next',
      name: 'Falcon 9 Block 5 | Starlink 12-5',
      net: new Date(Date.now() + 7200_000).toISOString(),
      netPrecision: 'Minute',
      status: { abbrev: 'Go', name: 'Go for Launch' },
      provider: { name: 'SpaceX' },
      rocket: { name: 'Falcon 9 Block 5' },
      stages: [
        {
          serial: 'B1082',
          flightNumber: 27,
          reused: true,
          landingLocation: 'OCISLY',
          landingType: 'ASDS',
        },
      ],
      pad: { name: 'SLC-4E', locationName: 'Vandenberg SFB, CA', latitude: 34.63, longitude: -120.61 },
      webcastLive: false,
      webcasts: [],
    },
  ],
  recent: [],
  boosters: [
    {
      serial: 'B1063',
      vehicleType: 'Falcon 9',
      maxFlight: 36,
      lastLandingZone: 'OCISLY',
      lastLandingType: 'ASDS',
      lastLandingSuccess: true,
    },
  ],
  padsWeather: [
    {
      id: 'starbase',
      name: 'Starbase OLM-A / B',
      site: 'Boca Chica, TX',
      role: 'Starship / Super Heavy',
      lat: 25.9972,
      lon: -97.1566,
      temperatureC: 25,
      windKph: 18,
      windGustKph: 26,
      windDirectionDeg: 140,
      cloudCoverPct: 25,
      precipProbability: 10,
      weatherCode: 1,
      verdict: 'GO',
      reasons: ['All surface weather commit criteria green'],
      updatedAt: '2026-11-26T14:00:00Z',
    },
  ],
  stats: {
    launchesLast30d: 14,
    avgDaysBetweenLaunches: 2.1,
    recentLandingSuccesses: 28,
    recentLandingAttempts: 29,
    recentLandingSuccessRatePct: 96.6,
    fleetHighFlightSerial: 'B1063',
    fleetHighFlightCount: 36,
    landingZoneCounts: { OCISLY: 12, ASOG: 10 },
  },
  starship: {
    upcoming: [],
    previous: [
      {
        id: 'ss-14',
        name: 'Starship | Flight 14',
        net: '2026-09-28T12:48:59Z',
        netPrecision: 'Second',
        status: { abbrev: 'Success', name: 'Success' },
        provider: { name: 'SpaceX' },
        rocket: { name: 'Starship' },
        pad: { name: 'OLM-A' },
        webcastLive: false,
        webcasts: [],
      },
    ],
    vehicles: [{ serial: 'Booster 22', kind: 'Booster', status: 'Active', flights: 1 }],
    streams: [],
    notices: [],
  },
  fetchedAt: '2026-11-26T14:00:00Z',
};

const origFetch = globalThis.fetch;

describe('SpaceXMode', () => {
  afterEach(() => {
    globalThis.fetch = origFetch;
  });

  it('renders SpaceX Flight Director hero, booster leaderboard, pad weather, and Starship ops', async () => {
    globalThis.fetch = vi.fn(async () =>
      new Response(JSON.stringify({ ok: true, data: mockDashboard, status: 'REALTIME' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    ) as typeof fetch;

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <SpaceXMode />
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText(/SPACEX FLIGHT DIRECTOR/)).toBeInTheDocument();
    });
    expect(screen.getAllByText(/B1082/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/B1063/).length).toBeGreaterThan(0);
    expect(screen.getByText(/96\.6%/)).toBeInTheDocument();
    expect(screen.getByText(/Starbase OLM-A \/ B/)).toBeInTheDocument();
    expect(screen.getByText(/Booster 22/)).toBeInTheDocument();
  });
});
