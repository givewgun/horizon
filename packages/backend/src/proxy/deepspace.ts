/**
 * Deep Space Ops proxy (key-free):
 *   1. NASA/JPL SBDB Close Approach Data API — upcoming Near-Earth Object (NEO) flybys
 *   2. Humans currently in space / ISS Expedition crew manifest
 */

import type { Astronaut, CrewManifest, NearEarthObject } from '@horizon/shared';
import { TtlCache } from './cache.js';
import { fetchUpstream } from './http.js';

const TTL_MS = 30 * 60_000;
const AU_TO_LD = 389.172; // 1 AU ≈ 389.17 Lunar Distances

const NEO_URL = 'https://ssd-api.jpl.nasa.gov/cad.api?date-min=now&dist-max=0.05&sort=date&limit=12';
const CREW_URL = 'https://corquaid.github.io/international-space-station-APIs/JSON/people-in-space.json';

interface CadResponse {
  fields?: string[];
  data?: string[][];
}

interface CrewResponse {
  number?: number;
  iss_expedition?: number;
  people?: Array<{
    name?: string;
    spacecraft?: string;
    craft?: string;
    agency?: string;
    position?: string;
    country?: string;
    launched?: number;
    iss?: boolean;
  }>;
}

/**
 * Standard JPL formula for asteroid diameter from absolute magnitude H:
 *   D (km) = 1329 / sqrt(albedo) * 10^(-0.2 * H)
 * Using albedo range 0.25 (bright, min size) to 0.05 (dark, max size).
 */
function estimateDiameterMeters(h: number): [number, number] {
  const factor = Math.pow(10, -0.2 * h);
  const minM = Math.round((1329 / Math.sqrt(0.25)) * factor * 1000);
  const maxM = Math.round((1329 / Math.sqrt(0.05)) * factor * 1000);
  return [Math.max(1, minM), Math.max(1, maxM)];
}

function parseCadDate(cd: string): string {
  // Format: "2026-Nov-26 10:22"
  const d = new Date(`${cd} UTC`);
  return Number.isNaN(d.getTime()) ? cd : d.toISOString();
}

export function normalizeNeos(body: unknown): NearEarthObject[] {
  const cad = body as CadResponse;
  if (!Array.isArray(cad?.fields) || !Array.isArray(cad?.data)) return [];
  const idx = (name: string): number => cad.fields!.indexOf(name);
  const iDes = idx('des');
  const iCd = idx('cd');
  const iDist = idx('dist');
  const iVrel = idx('v_rel');
  const iH = idx('h');
  if (iDes < 0 || iCd < 0 || iDist < 0) return [];

  const out: NearEarthObject[] = [];
  for (const row of cad.data) {
    const des = row[iDes];
    const cd = row[iCd];
    const distAu = Number(row[iDist]);
    const vRel = iVrel >= 0 ? Number(row[iVrel]) : 0;
    const h = iH >= 0 ? Number(row[iH]) : 25;
    if (!des || !cd || !Number.isFinite(distAu)) continue;
    const absH = Number.isFinite(h) ? h : 25;
    const [estDiameterMinM, estDiameterMaxM] = estimateDiameterMeters(absH);
    out.push({
      designation: des,
      closeApproachAt: parseCadDate(cd),
      distanceAu: Math.round(distAu * 100000) / 100000,
      distanceLd: Math.round(distAu * AU_TO_LD * 100) / 100,
      velocityKms: Number.isFinite(vRel) ? Math.round(vRel * 100) / 100 : 0,
      absMagnitudeH: Math.round(absH * 10) / 10,
      estDiameterMinM,
      estDiameterMaxM,
    });
  }
  return out;
}

export function normalizeCrew(body: unknown): CrewManifest {
  const raw = body as CrewResponse;
  const people: Astronaut[] = [];
  for (const p of raw?.people ?? []) {
    if (!p?.name) continue;
    const craft = p.iss ? 'ISS' : (p.spacecraft ?? p.craft ?? 'Orbital');
    people.push({
      name: p.name,
      craft,
      ...(typeof p.agency === 'string' && { agency: p.agency }),
      ...(typeof p.position === 'string' && { position: p.position }),
      ...(typeof p.country === 'string' && { country: p.country }),
      ...(typeof p.launched === 'number' && { launchedAt: new Date(p.launched * 1000).toISOString() }),
    });
  }
  return {
    total: typeof raw?.number === 'number' ? raw.number : people.length,
    ...(typeof raw?.iss_expedition === 'number' && { issExpedition: raw.iss_expedition }),
    people,
    fetchedAt: new Date().toISOString(),
  };
}

export class DeepSpaceClient {
  private neoCache = new TtlCache<NearEarthObject[]>(TTL_MS, 2);
  private crewCache = new TtlCache<CrewManifest>(TTL_MS, 2);

  async neos(): Promise<{ data: NearEarthObject[]; ageMs: number }> {
    return this.neoCache.get('neos', async () => {
      const json = await fetchUpstream(NEO_URL, { timeoutMs: 9000 });
      return normalizeNeos(json);
    });
  }

  lastGoodNeos(): { data: NearEarthObject[]; ageMs: number } | undefined {
    return this.neoCache.lastGood('neos');
  }

  async crew(): Promise<{ data: CrewManifest; ageMs: number }> {
    return this.crewCache.get('crew', async () => {
      const json = await fetchUpstream(CREW_URL, { timeoutMs: 8000 });
      return normalizeCrew(json);
    });
  }

  lastGoodCrew(): { data: CrewManifest; ageMs: number } | undefined {
    return this.crewCache.lastGood('crew');
  }
}
