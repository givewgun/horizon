import { describe, expect, it, vi, afterEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { LiveWebcamFeed } from '@horizon/shared';
import { CityWebcams, parseCountryAndCity } from '../modes/earth/CityWebcams.js';
import { LocationProvider } from '../context/LocationContext.js';

const mockFeed: LiveWebcamFeed = {
  country: 'Thailand',
  fetchedAt: '2026-11-26T15:50:00Z',
  cameras: [
    {
      id: 'yt-BKK12345678',
      videoId: 'BKK12345678',
      title: 'Bangkok Sukhumvit Soi 11 Live Cam',
      source: 'The Real Samui Webcam',
      region: 'Thailand',
      category: 'local',
      thumbnailUrl: 'https://i.ytimg.com/vi/BKK12345678/mqdefault.jpg',
      watchUrl: 'https://www.youtube.com/watch?v=BKK12345678',
    },
    {
      id: 'yt-TYO12345678',
      videoId: 'TYO12345678',
      title: 'Shinjuku Station Tokyo Live',
      source: 'TBS Tokyo Cams',
      region: 'Tokyo, Japan',
      category: 'asia',
      thumbnailUrl: 'https://i.ytimg.com/vi/TYO12345678/mqdefault.jpg',
      watchUrl: 'https://www.youtube.com/watch?v=TYO12345678',
    },
  ],
};

const origFetch = globalThis.fetch;

describe('CityWebcams', () => {
  afterEach(() => {
    globalThis.fetch = origFetch;
  });

  it('extracts country and city cleanly from observer labels', () => {
    expect(parseCountryAndCity('Bangkok, Thailand (default)')).toEqual({
      country: 'Thailand',
      city: 'Bangkok',
    });
    expect(parseCountryAndCity('Cape Canaveral, USA')).toEqual({
      country: 'United States',
      city: 'Cape Canaveral',
    });
    expect(parseCountryAndCity('London, UK')).toEqual({
      country: 'United Kingdom',
      city: 'London',
    });
  });

  it('defaults to the dedicated Thailand/country tab and switches cleanly to other categories', async () => {
    globalThis.fetch = vi.fn(async () =>
      new Response(JSON.stringify({ ok: true, data: mockFeed, status: 'LIVE' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    ) as typeof fetch;

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <LocationProvider>
          <CityWebcams />
        </LocationProvider>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getAllByText(/Bangkok Sukhumvit Soi 11 Live Cam/).length).toBeGreaterThan(0);
    });
    const bkkFrame = screen.getByTitle('Bangkok Sukhumvit Soi 11 Live Cam') as HTMLIFrameElement;
    expect(bkkFrame.src).toContain('youtube.com/embed/BKK12345678');

    // Switch to Tokyo & Asia
    fireEvent.click(screen.getByRole('button', { name: /Tokyo & Asia/i }));
    await waitFor(() => {
      const tokyoFrame = screen.getByTitle('Shinjuku Station Tokyo Live') as HTMLIFrameElement;
      expect(tokyoFrame.src).toContain('youtube.com/embed/TYO12345678');
    });
  });

  it('renders FeedFallback with retry on API failure', async () => {
    globalThis.fetch = vi.fn(async () =>
      new Response(JSON.stringify({ ok: false, error: 'down' }), { status: 502 }),
    ) as typeof fetch;

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <LocationProvider>
          <CityWebcams />
        </LocationProvider>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /retry/i })).toBeInTheDocument();
    });
  });
});
