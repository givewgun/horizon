import { describe, expect, it } from 'vitest';
import { TtlCache } from '../proxy/cache.js';
import {
  extractActiveLiveVideoId,
  extractLiveSearchResults,
  extractLiveStreamsFromPage,
} from '../proxy/youtube.js';
import { normalizeEonet, normalizeUsgs } from '../proxy/hazards.js';
import { normalizeCrew, normalizeNeos } from '../proxy/deepspace.js';
import { normalizeLaunch } from '../proxy/ll2.js';

describe('Bounded TtlCache LRU eviction', () => {
  it('evicts oldest entry when maxEntries is exceeded', () => {
    const cache = new TtlCache<number>(60_000, 2);
    cache.set('a', 1);
    cache.set('b', 2);
    // Touch 'a' so 'b' becomes LRU
    expect(cache.peek('a')?.data).toBe(1);
    cache.set('c', 3);
    expect(cache.size).toBe(2);
    expect(cache.peek('b')).toBeUndefined();
    expect(cache.peek('a')?.data).toBe(1);
    expect(cache.peek('c')?.data).toBe(3);
  });
});

describe('YouTube live detector', () => {
  it('rejects scheduled upcoming premieres, offline streams, and wrong-channel sidebar videos', () => {
    const offline = `<script>var ytInitialPlayerResponse = ${JSON.stringify({
      playabilityStatus: { status: 'LIVE_STREAM_OFFLINE', playableInEmbed: true },
      videoDetails: { videoId: 'OFFLINE1234', title: 'Future Event', isLive: false, channelId: 'UCIBaDdAbGlFDeS33shmlD0A' },
    })};</script>`;
    expect(extractActiveLiveVideoId(offline, 'UCIBaDdAbGlFDeS33shmlD0A')).toBeNull();

    const upcoming = `<script>var ytInitialPlayerResponse = ${JSON.stringify({
      playabilityStatus: { status: 'OK', playableInEmbed: true },
      videoDetails: { videoId: 'UPCOMING123', title: 'Scheduled', isLive: true, isUpcoming: true, channelId: 'UCtI0Hodo5o5dUb67FeUjDeA' },
    })};</script>`;
    expect(extractActiveLiveVideoId(upcoming, 'UCtI0Hodo5o5dUb67FeUjDeA')).toBeNull();

    const wrongChannel = `<script>var ytInitialPlayerResponse = ${JSON.stringify({
      playabilityStatus: { status: 'OK', playableInEmbed: true },
      videoDetails: { videoId: 'RANDOM12345', title: 'Random Sidebar', isLive: true, channelId: 'UC_OTHER_CHANNEL' },
    })};</script>`;
    expect(extractActiveLiveVideoId(wrongChannel, 'UCtI0Hodo5o5dUb67FeUjDeA')).toBeNull();

    const channelHomeWithRandomVideoId = `<script>{"isLive":true,"videoId":"RANDOM12345"}</script>`;
    expect(extractActiveLiveVideoId(channelHomeWithRandomVideoId, 'UCtI0Hodo5o5dUb67FeUjDeA')).toBeNull();
  });

  it('extracts videoId when ytInitialPlayerResponse confirms actively live and embeddable', () => {
    const html = `<script>var ytInitialPlayerResponse = ${JSON.stringify({
      playabilityStatus: { status: 'OK', playableInEmbed: true },
      videoDetails: {
        videoId: 'LIVEVIDEO12',
        title: 'Live HD Views from ISS',
        isLive: true,
        isUpcoming: false,
        channelId: 'UCLA_DiR1FfKNvjuUpBHmylQ',
      },
    })};</script>`;
    expect(extractActiveLiveVideoId(html, 'UCLA_DiR1FfKNvjuUpBHmylQ')).toBe('LIVEVIDEO12');
  });

  it('extracts multiple active streams from /streams lockupViewModel JSON and skips upcoming', () => {
    const ytData = {
      items: [
        {
          lockupViewModel: {
            contentId: 'TOKYO123456',
            metadata: { lockupMetadataViewModel: { title: { content: 'Shinjuku Live Cam' } } },
            badge: '1,200 watching',
          },
        },
        {
          lockupViewModel: {
            contentId: 'UPCOMING123',
            metadata: { lockupMetadataViewModel: { title: { content: 'Tomorrow Event' } } },
            status: 'UPCOMING',
            badge: 'LIVE',
          },
        },
      ],
    };
    const html = `<script>var ytInitialData = ${JSON.stringify(ytData)};</script>`;
    const streams = extractLiveStreamsFromPage(html);
    expect(streams).toHaveLength(1);
    expect(streams[0]!.videoId).toBe('TOKYO123456');
    expect(streams[0]!.title).toBe('Shinjuku Live Cam');
  });

  it('extracts live country webcam results from YouTube search ytInitialData', () => {
    const searchData = {
      contents: [
        {
          videoRenderer: {
            videoId: 'SAMUI123456',
            title: { runs: [{ text: 'Koh Samui Lamai Beach Live Cam' }] },
            ownerText: { runs: [{ text: 'The Real Samui Webcam' }] },
            badges: [{ metadataBadgeRenderer: { style: 'BADGE_STYLE_TYPE_LIVE_NOW', label: 'LIVE' } }],
          },
        },
        {
          videoRenderer: {
            videoId: 'VODVIDEO123',
            title: { runs: [{ text: 'Old Bangkok Vlog' }] },
            ownerText: { runs: [{ text: 'Traveler' }] },
            badges: [],
          },
        },
      ],
    };
    const html = `<script>var ytInitialData = ${JSON.stringify(searchData)};</script>`;
    const results = extractLiveSearchResults(html);
    expect(results).toHaveLength(1);
    expect(results[0]!.videoId).toBe('SAMUI123456');
    expect(results[0]!.channel).toBe('The Real Samui Webcam');
  });
});

describe('LL2 v2.3.0 snake_case vid_urls support', () => {
  it('normalizes vid_urls, image, and nested country code', () => {
    const out = normalizeLaunch({
      id: 'll2-v23',
      name: 'Starship | Flight 10',
      net: '2026-12-10T15:00:00Z',
      net_precision: { name: 'Minute' },
      launch_service_provider: { name: 'SpaceX' },
      rocket: { configuration: { full_name: 'Starship' } },
      pad: {
        name: 'Orbital Launch Mount A',
        location: { name: 'Starbase, TX', country: { alpha_3_code: 'USA' } },
        latitude: 25.9972,
        longitude: -97.1566,
      },
      webcast_live: true,
      vid_urls: [
        { url: 'https://youtube.com/watch?v=SECOND00001', priority: 5, type: { name: 'Official' } },
        { url: 'https://youtube.com/watch?v=FIRST000001', priority: 1, type: { name: 'Official' } },
      ],
      image: { thumbnail_url: 'https://example.com/starship.jpg' },
    });
    expect(out.webcasts).toHaveLength(2);
    expect(out.webcasts[0]!.url).toContain('FIRST000001');
    expect(out.imageUrl).toBe('https://example.com/starship.jpg');
    expect(out.pad.countryCode).toBe('USA');
  });
});

describe('Hazards & Deep Space normalizers', () => {
  it('normalizes USGS earthquakes and NASA EONET events', () => {
    const quakes = normalizeUsgs({
      features: [
        {
          id: 'us1',
          properties: { mag: 5.4, place: '12 km NE of Hualien', time: 1764150000000, tsunami: 0 },
          geometry: { coordinates: [121.6, 24.0, 18.2] },
        },
      ],
    });
    expect(quakes).toHaveLength(1);
    expect(quakes[0]!.magnitude).toBe(5.4);
    expect(quakes[0]!.depthKm).toBe(18.2);

    const events = normalizeEonet({
      events: [
        {
          id: 'EONET_1',
          title: 'Wildfire Alpha',
          categories: [{ title: 'Wildfires' }],
          geometry: [{ date: '2026-11-26T00:00:00Z', type: 'Point', coordinates: [-120.5, 38.2] }],
        },
      ],
    });
    expect(events).toHaveLength(1);
    expect(events[0]!.category).toBe('Wildfires');
  });

  it('normalizes JPL NEO close approaches and crew manifest', () => {
    const neos = normalizeNeos({
      fields: ['des', 'cd', 'dist', 'v_rel', 'h'],
      data: [['2026 VQ19', '2026-Nov-26 10:00', '0.01', '12.4', '24.5']],
    });
    expect(neos).toHaveLength(1);
    expect(neos[0]!.distanceLd).toBeCloseTo(3.89, 1);
    expect(neos[0]!.estDiameterMaxM).toBeGreaterThan(neos[0]!.estDiameterMinM);

    const crew = normalizeCrew({
      number: 2,
      iss_expedition: 75,
      people: [
        { name: 'Alice', iss: true, agency: 'NASA' },
        { name: 'Bob', spacecraft: 'Tiangong', agency: 'CMSA' },
      ],
    });
    expect(crew.total).toBe(2);
    expect(crew.people[0]!.craft).toBe('ISS');
    expect(crew.people[1]!.craft).toBe('Tiangong');
  });
});
