import { describe, expect, it, vi, afterEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { LiveCamera } from '@horizon/shared';
import { CityWebcams } from '../modes/earth/CityWebcams.js';

const mockCams: LiveCamera[] = [
  {
    id: 'yt-NYC12345678',
    videoId: 'NYC12345678',
    title: 'Times Square Live Cam',
    source: 'SkylineWebcams',
    region: 'Global Cities',
    category: 'cities',
    thumbnailUrl: 'https://i.ytimg.com/vi/NYC12345678/mqdefault.jpg',
    watchUrl: 'https://www.youtube.com/watch?v=NYC12345678',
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
];

const origFetch = globalThis.fetch;

describe('CityWebcams', () => {
  afterEach(() => {
    globalThis.fetch = origFetch;
  });

  it('renders real live YouTube cameras and filters by category', async () => {
    globalThis.fetch = vi.fn(async () =>
      new Response(JSON.stringify({ ok: true, data: mockCams, status: 'LIVE' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    ) as typeof fetch;

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <CityWebcams />
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getAllByText(/Times Square Live Cam/).length).toBeGreaterThan(0);
    });
    const iframe = screen.getByTitle('Times Square Live Cam') as HTMLIFrameElement;
    expect(iframe.src).toContain('youtube.com/embed/NYC12345678');

    // Filter to Tokyo & Asia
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
        <CityWebcams />
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /retry/i })).toBeInTheDocument();
    });
  });
});
