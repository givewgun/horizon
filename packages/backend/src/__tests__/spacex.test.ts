import { describe, expect, it, vi } from 'vitest';
import type { Launch } from '@horizon/shared';
import {
  buildBoosterFleet,
  computeSpaceXStats,
  evaluatePadWeather,
  SPACEX_PADS,
  SpaceXClient,
} from '../proxy/spacex.js';
import { normalizeLaunch, type LL2Client } from '../proxy/ll2.js';

function makeSpaceXLaunch(overrides: Partial<Launch> = {}): Launch {
  return {
    id: 'sx-1',
    name: 'Falcon 9 Block 5 | Starlink Group 10-1',
    net: '2026-11-20T12:00:00.000Z',
    netPrecision: 'Minute',
    status: { abbrev: 'Success', name: 'Launch Successful' },
    provider: { name: 'SpaceX' },
    rocket: { name: 'Falcon 9 Block 5' },
    pad: { name: 'SLC-40', locationName: 'Cape Canaveral SFS, FL' },
    webcastLive: false,
    webcasts: [],
    stages: [
      {
        serial: 'B1063',
        flightNumber: 36,
        reused: true,
        landingLocation: 'OCISLY',
        landingType: 'ASDS',
        landingAttempt: true,
        landingSuccess: true,
      },
    ],
    ...overrides,
  };
}

describe('SpaceX aggregator & weather commit engine', () => {
  it('extracts LL2 launcher_stage booster serial, flight number, and drone ship', () => {
    const out = normalizeLaunch({
      id: 'sx-stage',
      name: 'Falcon 9 Block 5 | USSF-380',
      net: '2026-12-01T10:00:00Z',
      launch_service_provider: { name: 'SpaceX' },
      rocket: {
        configuration: { full_name: 'Falcon 9 Block 5' },
        launcher_stage: [
          {
            reused: true,
            launcher_flight_number: 27,
            launcher: { serial_number: 'B1082', flights: 27 },
            landing: {
              attempt: true,
              success: null,
              type: { abbrev: 'ASDS' },
              landing_location: { abbrev: 'OCISLY' },
            },
          },
        ],
      },
      pad: { name: 'SLC-4E' },
    });
    expect(out.stages).toHaveLength(1);
    expect(out.stages![0]!.serial).toBe('B1082');
    expect(out.stages![0]!.flightNumber).toBe(27);
    expect(out.stages![0]!.landingLocation).toBe('OCISLY');
    expect(out.stages![0]!.landingType).toBe('ASDS');
  });

  it('builds sorted booster fleet leaderboard and computes cadence/landing stats', () => {
    const nowMs = new Date('2026-11-26T12:00:00Z').getTime();
    const recent = [
      makeSpaceXLaunch({ id: 'r1', net: '2026-11-25T12:00:00Z' }),
      makeSpaceXLaunch({
        id: 'r2',
        net: '2026-11-21T12:00:00Z',
        rocket: { name: 'Starship' },
        stages: [
          {
            serial: 'Booster 22',
            flightNumber: 1,
            landingLocation: 'OLM-B',
            landingType: 'Catch',
            landingAttempt: true,
            landingSuccess: false,
          },
        ],
      }),
    ];
    const upcoming = [
      makeSpaceXLaunch({
        id: 'u1',
        name: 'Falcon 9 Block 5 | Next Starlink',
        net: '2026-11-29T12:00:00Z',
        stages: [
          {
            serial: 'B1063',
            flightNumber: 37,
            reused: true,
            landingLocation: 'ASOG',
            landingType: 'ASDS',
          },
        ],
      }),
    ];

    const boosters = buildBoosterFleet(upcoming, recent);
    expect(boosters[0]!.serial).toBe('B1063');
    expect(boosters[0]!.maxFlight).toBe(36);
    expect(boosters[0]!.upcomingMission).toContain('Next Starlink');
    expect(boosters[1]!.vehicleType).toBe('Super Heavy');

    const stats = computeSpaceXStats(recent, boosters, nowMs);
    expect(stats.launchesLast30d).toBe(2);
    expect(stats.avgDaysBetweenLaunches).toBe(4);
    expect(stats.recentLandingSuccesses).toBe(1);
    expect(stats.recentLandingAttempts).toBe(2);
    expect(stats.recentLandingSuccessRatePct).toBe(50);
    expect(stats.fleetHighFlightSerial).toBe('B1063');
    expect(stats.landingZoneCounts.OCISLY).toBe(1);
  });

  it('evaluates GO / CAUTION / NO-GO launch weather commit criteria accurately', () => {
    const starbase = SPACEX_PADS[0]!;
    const go = evaluatePadWeather(starbase, {
      temperatureC: 24,
      windKph: 14,
      windGustKph: 20,
      windDirectionDeg: 135,
      cloudCoverPct: 20,
      precipProbability: 5,
      weatherCode: 1,
      updatedAt: '2026-11-26T14:00:00Z',
    });
    expect(go.verdict).toBe('GO');

    const caution = evaluatePadWeather(starbase, {
      temperatureC: 24,
      windKph: 36,
      windGustKph: 45,
      windDirectionDeg: 135,
      cloudCoverPct: 60,
      precipProbability: 30,
      weatherCode: 3,
      updatedAt: '2026-11-26T14:00:00Z',
    });
    expect(caution.verdict).toBe('CAUTION');

    const noGo = evaluatePadWeather(starbase, {
      temperatureC: 24,
      windKph: 25,
      windGustKph: 64,
      windDirectionDeg: 135,
      cloudCoverPct: 100,
      precipProbability: 90,
      weatherCode: 95,
      updatedAt: '2026-11-26T14:00:00Z',
    });
    expect(noGo.verdict).toBe('NO-GO');
  });

  it('falls back to global upcoming SpaceX launches and never caches an empty manifest', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(
      async () =>
        new Response(
          JSON.stringify({
            current: {
              time: '2026-11-26T14:00',
              temperature_2m: 24,
              wind_speed_10m: 12,
              wind_gusts_10m: 18,
              wind_direction_10m: 120,
              cloud_cover: 15,
              weather_code: 1,
            },
            hourly: { precipitation_probability: Array.from({ length: 24 }, () => 5) },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
    );

    try {
      const sxLaunch = makeSpaceXLaunch({ id: 'from-global', name: 'Falcon 9 | From Global' });
      const fakeLl2 = {
        spacexUpcoming: vi.fn().mockRejectedValue(new Error('429 rate limited')),
        spacexPrevious: vi.fn().mockRejectedValue(new Error('429 rate limited')),
        starshipDashboard: vi.fn().mockRejectedValue(new Error('429 rate limited')),
        lastGoodSpacexUpcoming: vi.fn().mockReturnValue(undefined),
        lastGoodSpacexPrevious: vi.fn().mockReturnValue(undefined),
        lastGoodStarshipDashboard: vi.fn().mockReturnValue(undefined),
        lastGoodUpcoming: vi.fn().mockReturnValue({ data: [sxLaunch], ageMs: 1000 }),
      } as unknown as LL2Client;

      const client = new SpaceXClient(fakeLl2);
      const { data } = await client.dashboard();
      expect(data.upcoming).toHaveLength(1);
      expect(data.upcoming[0]!.id).toBe('from-global');
      expect(data.padsWeather).toHaveLength(SPACEX_PADS.length);

      // When even global fallback has nothing, must throw (not cache empty manifest).
      (fakeLl2.lastGoodUpcoming as ReturnType<typeof vi.fn>).mockReturnValue(undefined);
      const client2 = new SpaceXClient(fakeLl2);
      await expect(client2.dashboard()).rejects.toThrow(/manifest/i);
      expect(client2.lastGood()).toBeUndefined();
    } finally {
      fetchSpy.mockRestore();
    }
  });
});
