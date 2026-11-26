/**
 * CelesTrak TLE passthrough + resilient TLE mirror failover + live Starlink
 * constellation shell sampler.
 *
 * Primary: CelesTrak GP API. Failover: tle.ivanstanojevic.me (NASA/NORAD TLE API),
 * which also serves paginated Starlink constellation TLEs cleanly without 403s.
 */

import type { StarlinkSwarm, TLE } from '@horizon/shared';
import { TtlCache } from './cache.js';
import { fetchUpstream, UpstreamError } from './http.js';

const TTL_MS = 3 * 3600_000;

interface IvanTleMember {
  satelliteId?: number;
  name?: string;
  line1?: string;
  line2?: string;
  date?: string;
}

interface IvanTleListResponse {
  totalItems?: number;
  member?: IvanTleMember[];
}

function parseTle(catnr: number, raw: string): TLE {
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trimEnd())
    .filter((l) => l.length > 0);
  if (lines.length < 3) {
    throw new UpstreamError(`celestrak: invalid TLE payload for ${catnr}`);
  }
  const [name, line1, line2] = lines as [string, string, string];
  if (!line1.startsWith('1 ') || !line2.startsWith('2 ')) {
    throw new UpstreamError(`celestrak: malformed TLE lines for ${catnr}`);
  }
  return { catnr, name: name.trim(), line1, line2, fetchedAt: new Date().toISOString() };
}

function parseIvanMember(m: IvanTleMember): TLE | null {
  if (
    typeof m.satelliteId !== 'number' ||
    typeof m.line1 !== 'string' ||
    typeof m.line2 !== 'string' ||
    !m.line1.startsWith('1 ') ||
    !m.line2.startsWith('2 ')
  ) {
    return null;
  }
  return {
    catnr: m.satelliteId,
    name: (m.name ?? `NORAD ${m.satelliteId}`).trim(),
    line1: m.line1.trim(),
    line2: m.line2.trim(),
    fetchedAt: new Date().toISOString(),
  };
}

export class CelestrakClient {
  private cache = new TtlCache<TLE>(TTL_MS, 400);
  private swarmCache = new TtlCache<StarlinkSwarm>(TTL_MS, 4);

  async tle(catnr: number): Promise<{ data: TLE; ageMs: number }> {
    if (!Number.isInteger(catnr) || catnr <= 0 || catnr > 9_999_999) {
      throw new UpstreamError('celestrak: invalid catalog number', 400);
    }
    return this.cache.get(`tle:${catnr}`, async () => {
      try {
        const body = (await fetchUpstream(
          `https://celestrak.org/NORAD/elements/gp.php?CATNR=${catnr}&FORMAT=tle`,
          { accept: 'text', timeoutMs: 7000 },
        )) as string;
        return parseTle(catnr, body);
      } catch {
        // Automatic failover to NASA/NORAD TLE JSON API if CelesTrak rate-limits or 403s.
        const json = (await fetchUpstream(
          `https://tle.ivanstanojevic.me/api/tle/${catnr}`,
          { timeoutMs: 8000 },
        )) as IvanTleMember;
        const parsed = parseIvanMember(json);
        if (!parsed) throw new UpstreamError(`tle mirror: invalid payload for ${catnr}`);
        return parsed;
      }
    });
  }

  lastGood(catnr: number): { data: TLE; ageMs: number } | undefined {
    return this.cache.lastGood(`tle:${catnr}`);
  }

  /**
   * Fetch a representative live sample of the active Starlink constellation
   * across orbital planes (spread across multiple pages for global shell coverage).
   */
  async starlinkSwarm(): Promise<{ data: StarlinkSwarm; ageMs: number }> {
    return this.swarmCache.get('starlink:swarm', async () => {
      // Pull 3 spread pages (page 1, 25, 60) of 50 sats each = 150 active Starlinks across shells!
      const pages = [1, 25, 60];
      const results = await Promise.allSettled(
        pages.map(
          (page) =>
            fetchUpstream(
              `https://tle.ivanstanojevic.me/api/tle/?search=STARLINK&page=${page}&page-size=50`,
              { timeoutMs: 10_000 },
            ) as Promise<IvanTleListResponse>,
        ),
      );

      let totalInCatalog = 0;
      const seen = new Set<number>();
      const sample: TLE[] = [];

      for (const r of results) {
        if (r.status !== 'fulfilled') continue;
        if (typeof r.value.totalItems === 'number' && r.value.totalItems > totalInCatalog) {
          totalInCatalog = r.value.totalItems;
        }
        for (const m of r.value.member ?? []) {
          const parsed = parseIvanMember(m);
          if (!parsed || seen.has(parsed.catnr)) continue;
          seen.add(parsed.catnr);
          sample.push(parsed);
        }
      }

      if (sample.length === 0) {
        throw new UpstreamError('starlink swarm TLE feed unavailable');
      }

      return {
        totalInCatalog: totalInCatalog || sample.length,
        sample,
        fetchedAt: new Date().toISOString(),
      };
    });
  }

  lastGoodStarlinkSwarm(): { data: StarlinkSwarm; ageMs: number } | undefined {
    return this.swarmCache.lastGood('starlink:swarm');
  }
}
