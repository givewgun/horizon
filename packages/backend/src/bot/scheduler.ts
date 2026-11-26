/**
 * Pure launch-alert scheduling, link-selection, formatting, and deduplicated
 * dispatch engine for the Horizon Telegram bot.
 *
 * Kept framework-free (no grammY import) so every edge case — precision gates,
 * lead windows, webcast vs launch-page link policy, NET slip recovery, and
 * SQLite deduplication — is 100% deterministically unit-testable.
 */

import type { Launch, LaunchNetPrecision } from '@horizon/shared';
import type { AlertStore } from '../store/db.js';

export type AlertLead = '24h' | '1h' | '10m' | 'liftoff';

export interface LeadSpec {
  id: AlertLead;
  /** Target offset before NET in ms. */
  offsetMs: number;
  /** Window width in ms (centered/leading so a 5-min poll never misses a lead). */
  windowBeforeMs: number;
  windowAfterMs: number;
  /** Minimum netPrecision required before firing this lead. */
  minPrecision: LaunchNetPrecision;
  label: string;
}

const PRECISION_RANK: Record<LaunchNetPrecision, number> = {
  Year: 0,
  Month: 1,
  Week: 2,
  Day: 3,
  Hour: 4,
  Minute: 5,
  Second: 6,
};

export const ALERT_LEADS: readonly LeadSpec[] = [
  {
    id: '24h',
    offsetMs: 24 * 3600_000,
    windowBeforeMs: 15 * 60_000,
    windowAfterMs: 15 * 60_000,
    minPrecision: 'Day',
    label: 'T-24 HOURS',
  },
  {
    id: '1h',
    offsetMs: 60 * 60_000,
    windowBeforeMs: 10 * 60_000,
    windowAfterMs: 10 * 60_000,
    minPrecision: 'Hour',
    label: 'T-1 HOUR',
  },
  {
    id: '10m',
    offsetMs: 10 * 60_000,
    windowBeforeMs: 4 * 60_000,
    windowAfterMs: 4 * 60_000,
    minPrecision: 'Minute',
    label: 'T-10 MIN',
  },
  {
    id: 'liftoff',
    offsetMs: 0,
    windowBeforeMs: 3 * 60_000,
    windowAfterMs: 3 * 60_000,
    minPrecision: 'Minute',
    label: 'LIFTOFF',
  },
];

const FIRST_CLASS_PROVIDERS = [
  'spacex',
  'nasa',
  'rocket lab',
  'ast spacemobile',
  'esa',
  'jaxa',
  'isro',
  'roscosmos',
  'ula',
  'united launch alliance',
  'blue origin',
  'arianespace',
];

export function isTrackedProvider(providerName: string): boolean {
  const lower = providerName.toLowerCase();
  return FIRST_CLASS_PROVIDERS.some((p) => lower.includes(p));
}

export function isPrecisionFirmEnough(
  precision: LaunchNetPrecision,
  lead: AlertLead,
): boolean {
  const spec = ALERT_LEADS.find((s) => s.id === lead);
  if (!spec) return false;
  return PRECISION_RANK[precision] >= PRECISION_RANK[spec.minPrecision];
}

/**
 * Determine which alert lead (if any) should fire for `launch` at `nowMs`.
 * Evaluates most urgent leads first (`liftoff` → `10m` → `1h` → `24h`).
 */
export function matchLeadWindow(launch: Launch, nowMs: number): AlertLead | null {
  const netMs = new Date(launch.net).getTime();
  if (!Number.isFinite(netMs)) return null;
  const remainingMs = netMs - nowMs;

  // Check from tightest (liftoff) to widest (24h) so urgent alerts take precedence.
  for (let i = ALERT_LEADS.length - 1; i >= 0; i -= 1) {
    const spec = ALERT_LEADS[i]!;
    if (!isPrecisionFirmEnough(launch.netPrecision, spec.id)) continue;
    const minRem = spec.offsetMs - spec.windowAfterMs;
    const maxRem = spec.offsetMs + spec.windowBeforeMs;
    if (remainingMs >= minRem && remainingMs <= maxRem) {
      return spec.id;
    }
  }
  return null;
}

/**
 * Select the best non-empty link for an alert.
 *
 * Policy (hard rule):
 *   - Early leads (24h, 1h): ALWAYS prefer launch page URL (streams are rarely live yet).
 *   - Late leads (10m, liftoff): prefer top-priority webcast URL if non-empty; else launch page.
 *   - NEVER returns an empty string.
 */
export function selectLink(launch: Launch, lead: AlertLead): string {
  const fallbackPage = `https://thespacedevs.com/launch/${encodeURIComponent(launch.id)}`;
  const launchPage =
    typeof launch.url === 'string' && launch.url.trim().length > 0 ? launch.url.trim() : undefined;
  const webcastUrl = launch.webcasts.find(
    (w) => typeof w.url === 'string' && w.url.trim().length > 0,
  )?.url.trim();

  if (lead === '10m' || lead === 'liftoff') {
    return webcastUrl ?? launchPage ?? fallbackPage;
  }
  return launchPage ?? webcastUrl ?? fallbackPage;
}

const UTC_FMT = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'UTC',
  year: 'numeric',
  month: 'short',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

const BKK_FMT = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Bangkok',
  year: 'numeric',
  month: 'short',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

export function formatAlertTime(iso: string): { utc: string; bangkok: string } {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return { utc: '—', bangkok: '—' };
  return {
    utc: `${UTC_FMT.format(d)} UTC`,
    bangkok: `${BKK_FMT.format(d)} ICT`,
  };
}

export function formatAlertMessage(launch: Launch, lead: AlertLead): string {
  const spec = ALERT_LEADS.find((s) => s.id === lead)!;
  const icon =
    lead === 'liftoff' ? '🚀' : lead === '10m' ? '⏱' : lead === '1h' ? '⏰' : '📅';
  const t = formatAlertTime(launch.net);
  const link = selectLink(launch, lead);
  const padLoc = launch.pad.locationName
    ? `${launch.pad.name} · ${launch.pad.locationName}`
    : launch.pad.name;

  const lines: string[] = [
    `${icon} HORIZON LAUNCH ALERT — ${spec.label}`,
    '',
    `${launch.name}`,
    `Provider: ${launch.provider.name}`,
    `Vehicle: ${launch.rocket.name}`,
    `Status: ${launch.status.abbrev} (${launch.status.name})`,
    `Pad: ${padLoc}`,
    `NET: ${t.utc}`,
    `BKK: ${t.bangkok}`,
  ];
  if (launch.mission?.orbit) lines.push(`Orbit: ${launch.mission.orbit}`);
  if (launch.weatherConcerns) lines.push(`Weather: ${launch.weatherConcerns}`);
  lines.push('', `Link: ${link}`);
  return lines.join('\n');
}

export interface DispatchReport {
  checked: number;
  sent: Array<{ launchId: string; lead: AlertLead; link: string }>;
  slipsCleared: string[];
}

const SLIP_THRESHOLD_MS = 30 * 60_000;

export class LaunchAlertEngine {
  private lastSeenNet = new Map<string, number>();

  constructor(
    private readonly store: AlertStore,
    private readonly sendMessage: (text: string) => Promise<void>,
    private readonly filterProviders = true,
  ) {}

  async tick(launches: Launch[], nowMs = Date.now()): Promise<DispatchReport> {
    const report: DispatchReport = { checked: launches.length, sent: [], slipsCleared: [] };
    const horizonMaxMs = nowMs + 72 * 3600_000;

    for (const launch of launches) {
      if (this.filterProviders && !isTrackedProvider(launch.provider.name)) continue;
      if (launch.status.abbrev === 'Success' || launch.status.abbrev === 'Failure') continue;

      const netMs = new Date(launch.net).getTime();
      if (!Number.isFinite(netMs) || netMs > horizonMaxMs) continue;

      // Detect NET slip > 30 min later -> clear previously sent alerts so new window notifies.
      const prevNet = this.lastSeenNet.get(launch.id);
      if (prevNet !== undefined && netMs - prevNet > SLIP_THRESHOLD_MS) {
        this.store.clearForLaunch(launch.id);
        report.slipsCleared.push(launch.id);
      }
      this.lastSeenNet.set(launch.id, netMs);

      const lead = matchLeadWindow(launch, nowMs);
      if (!lead) continue;
      if (this.store.isSent(launch.id, lead)) continue;

      const text = formatAlertMessage(launch, lead);
      const link = selectLink(launch, lead);
      await this.sendMessage(text);
      this.store.markSent(launch.id, lead, nowMs);
      report.sent.push({ launchId: launch.id, lead, link });
    }

    return report;
  }
}
