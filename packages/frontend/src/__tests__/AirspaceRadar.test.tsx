import { describe, expect, it, vi, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { AirspaceSnapshot } from '@horizon/shared';
import { AirspaceRadar } from '../modes/earth/AirspaceRadar.js';
import { LocationProvider } from '../context/LocationContext.js';

const mockAirspace: AirspaceSnapshot = {
  center: { lat: 13.7563, lon: 100.5018 },
  radiusNm: 100,
  total: 1,
  source: 'adsb.lol',
  fetchedAt: '2026-11-26T15:00:00Z',
  aircraft: [
    {
      hex: '88512a',
      callsign: 'THA329',
      registration: 'HS-TKA',
      aircraftType: 'A21N',
      lat: 14.0,
      lon: 100.6,
      altitudeFt: 25275,
      onGround: false,
      groundSpeedKts: 453,
      trackDeg: 45,
      verticalRateFpm: 1200,
      squawk: '3412',
      distanceKm: 29.1,
      bearingDeg: 21,
    },
  ],
};

const origFetch = globalThis.fetch;

describe('AirspaceRadar', () => {
  afterEach(() => {
    globalThis.fetch = origFetch;
  });

  it('renders live overhead aircraft on the ATC radar scope and inspector', async () => {
    globalThis.fetch = vi.fn(async () =>
      new Response(JSON.stringify({ ok: true, data: mockAirspace, status: 'LIVE' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    ) as typeof fetch;

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <LocationProvider>
          <AirspaceRadar />
        </LocationProvider>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getAllByText(/THA329/).length).toBeGreaterThan(0);
    });
    expect(screen.getByText(/1 aircraft within 100 nm/)).toBeInTheDocument();
    expect(screen.getAllByText(/FL253/).length).toBeGreaterThan(0);
  });
});
