import { describe, expect, it, vi } from 'vitest';
import type { Launch } from '@horizon/shared';
import {
  formatAlertMessage,
  isPrecisionFirmEnough,
  LaunchAlertEngine,
  matchLeadWindow,
  selectLink,
} from '../bot/scheduler.js';
import type { AlertStore } from '../store/db.js';

function makeMemoryStore(): AlertStore {
  const seen = new Map<string, number>();
  return {
    isSent: (l, x) => seen.has(`${l}::${x}`),
    markSent: (l, x, at = Date.now()) => {
      seen.set(`${l}::${x}`, at);
    },
    clearForLaunch: (l) => {
      for (const k of Array.from(seen.keys())) if (k.startsWith(`${l}::`)) seen.delete(k);
    },
    close: () => seen.clear(),
  };
}

function makeLaunch(overrides: Partial<Launch> = {}): Launch {
  return {
    id: 'launch-42',
    name: 'Falcon 9 | Starlink Group 12-1',
    net: '2026-12-01T12:00:00.000Z',
    netPrecision: 'Minute',
    status: { abbrev: 'Go', name: 'Go for Launch' },
    provider: { name: 'SpaceX' },
    rocket: { name: 'Falcon 9 Block 5' },
    mission: { name: 'Starlink', orbit: 'LEO' },
    pad: { name: 'LC-39A', locationName: 'Kennedy Space Center' },
    webcastLive: false,
    webcasts: [{ url: 'https://youtube.com/watch?v=LIVE1234567', type: 'YouTube', priority: 1 }],
    url: 'https://thespacedevs.com/launch/launch-42',
    ...overrides,
  };
}

describe('Telegram alert scheduler', () => {
  it('enforces netPrecision gates so imprecise launches never fire late leads', () => {
    expect(isPrecisionFirmEnough('Day', '24h')).toBe(true);
    expect(isPrecisionFirmEnough('Day', '1h')).toBe(false);
    expect(isPrecisionFirmEnough('Day', '10m')).toBe(false);
    expect(isPrecisionFirmEnough('Day', 'liftoff')).toBe(false);
    expect(isPrecisionFirmEnough('Hour', '1h')).toBe(true);
    expect(isPrecisionFirmEnough('Hour', '10m')).toBe(false);
    expect(isPrecisionFirmEnough('Minute', '10m')).toBe(true);
    expect(isPrecisionFirmEnough('Second', 'liftoff')).toBe(true);
  });

  it('matches T-24h, T-1h, T-10m, and liftoff lead windows accurately', () => {
    const launch = makeLaunch();
    const netMs = new Date(launch.net).getTime();

    expect(matchLeadWindow(launch, netMs - 24 * 3600_000)).toBe('24h');
    expect(matchLeadWindow(launch, netMs - 60 * 60_000)).toBe('1h');
    expect(matchLeadWindow(launch, netMs - 10 * 60_000)).toBe('10m');
    expect(matchLeadWindow(launch, netMs - 30_000)).toBe('liftoff');
    expect(matchLeadWindow(launch, netMs - 6 * 3600_000)).toBeNull();
  });

  it('never returns an empty link and follows early vs late lead link policy', () => {
    const withWebcast = makeLaunch();
    // Early leads prefer launch page.
    expect(selectLink(withWebcast, '24h')).toBe('https://thespacedevs.com/launch/launch-42');
    expect(selectLink(withWebcast, '1h')).toBe('https://thespacedevs.com/launch/launch-42');
    // Late leads prefer webcast URL when present.
    expect(selectLink(withWebcast, '10m')).toBe('https://youtube.com/watch?v=LIVE1234567');
    expect(selectLink(withWebcast, 'liftoff')).toBe('https://youtube.com/watch?v=LIVE1234567');

    // Late lead without webcasts falls back to launch page.
    const noWebcast = makeLaunch({ webcasts: [] });
    expect(selectLink(noWebcast, '10m')).toBe('https://thespacedevs.com/launch/launch-42');

    // Missing both url and webcasts still produces a canonical fallback link (never empty).
    const bare = makeLaunch({ webcasts: [] });
    delete bare.url;
    expect(selectLink(bare, '24h')).toContain('launch-42');
    expect(selectLink(bare, 'liftoff')).toContain('launch-42');
  });

  it('formats alert messages with both UTC and Asia/Bangkok times', () => {
    const msg = formatAlertMessage(makeLaunch(), '10m');
    expect(msg).toContain('T-10 MIN');
    expect(msg).toContain('UTC');
    expect(msg).toContain('ICT');
    expect(msg).toContain('https://youtube.com/watch?v=LIVE1234567');
  });

  it('deduplicates alerts and clears sent leads when NET slips >30 min later', async () => {
    const store = makeMemoryStore();
    const sent: string[] = [];
    const sendFn = vi.fn(async (text: string) => {
      sent.push(text);
    });
    const engine = new LaunchAlertEngine(store, sendFn);

    const launch = makeLaunch();
    const netMs = new Date(launch.net).getTime();

    // First tick at T-1h sends once.
    const r1 = await engine.tick([launch], netMs - 60 * 60_000);
    expect(r1.sent).toHaveLength(1);
    expect(r1.sent[0]!.lead).toBe('1h');

    // Second tick 2 minutes later is deduplicated.
    const r2 = await engine.tick([launch], netMs - 58 * 60_000);
    expect(r2.sent).toHaveLength(0);

    // NET slips 2 hours later -> clears previous dedup and re-notifies when back at T-1h.
    const slipped = makeLaunch({ net: new Date(netMs + 2 * 3600_000).toISOString() });
    const slippedNetMs = new Date(slipped.net).getTime();
    const r3 = await engine.tick([slipped], slippedNetMs - 60 * 60_000);
    expect(r3.slipsCleared).toContain('launch-42');
    expect(r3.sent).toHaveLength(1);
    expect(r3.sent[0]!.lead).toBe('1h');
  });
});
