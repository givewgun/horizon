/**
 * NASA Deep Space Network (DSN Now) live telemetry proxy (100% key-free).
 *
 * Parses NASA JPL's live XML feed (`https://eyes.nasa.gov/dsn/data/dsn.xml`)
 * showing real-time radio communication between Earth's 3 DSN antenna complexes
 * (Goldstone CA, Madrid ES, Canberra AU) and active interplanetary spacecraft
 * (Voyager 1 & 2, JWST, Mars rovers, Parker Solar Probe, Psyche, etc.).
 */

import type {
  DsnComplexId,
  DsnDish,
  DsnSignal,
  DsnSnapshot,
  DsnStation,
  DsnTarget,
} from '@horizon/shared';
import { TtlCache } from './cache.js';
import { fetchUpstream } from './http.js';

const DSN_URL = 'https://eyes.nasa.gov/dsn/data/dsn.xml';
const TTL_MS = 15_000;

interface StationMeta {
  id: DsnComplexId;
  friendlyName: string;
  location: string;
  lat: number;
  lon: number;
}

const STATION_META: Record<DsnComplexId, StationMeta> = {
  gdscc: {
    id: 'gdscc',
    friendlyName: 'Goldstone',
    location: 'Mojave Desert, California',
    lat: 35.4267,
    lon: -116.89,
  },
  mdscc: {
    id: 'mdscc',
    friendlyName: 'Madrid',
    location: 'Robledo de Chavela, Spain',
    lat: 40.4314,
    lon: -4.2481,
  },
  cdscc: {
    id: 'cdscc',
    friendlyName: 'Canberra',
    location: 'Tidbinbilla, Australia',
    lat: -35.4014,
    lon: 148.9817,
  },
};

const SPACECRAFT_NAMES: Record<string, string> = {
  VGR1: 'Voyager 1',
  VGR2: 'Voyager 2',
  JWST: 'James Webb Space Telescope',
  M20: 'Mars Perseverance',
  MSL: 'Mars Curiosity',
  MRO: 'Mars Reconnaissance Orbiter',
  M01O: 'Mars Odyssey',
  MVN: 'MAVEN (Mars)',
  MEX: 'Mars Express',
  TGO: 'ExoMars TGO',
  EMM: 'Hope Mars Orbiter',
  SPP: 'Parker Solar Probe',
  SOLO: 'Solar Orbiter',
  SOHO: 'SOHO',
  STEREOA: 'STEREO-A',
  STA: 'STEREO-A',
  ACE: 'ACE',
  DSCOVR: 'DSCOVR',
  WIND: 'Wind',
  PSYC: 'Psyche',
  LUCY: 'Lucy',
  EURC: 'Europa Clipper',
  JNO: 'Juno (Jupiter)',
  NHPC: 'New Horizons',
  ORX: 'OSIRIS-APEX',
  BPC: 'BepiColombo',
  JUICE: 'JUICE (ESA)',
  LRO: 'Lunar Reconnaissance Orbiter',
  CAPSTONE: 'CAPSTONE',
  KPLO: 'Danuri (KPLO)',
  TESS: 'TESS',
  CHDR: 'Chandra X-ray Observatory',
  IXPE: 'IXPE',
  SWOT: 'SWOT',
  MMS1: 'MMS-1',
  MMS2: 'MMS-2',
  MMS3: 'MMS-3',
  MMS4: 'MMS-4',
  THEMISB: 'ARTEMIS P1',
  THEMISC: 'ARTEMIS P2',
  GTL: 'Geotail',
  EUC: 'Euclid',
  GAIA: 'Gaia',
  HYB2: 'Hayabusa2',
  SLIM: 'SLIM',
  HERA: 'Hera',
  ESC: 'ESCAPADE',
};

function friendlySpacecraftName(code: string): string {
  const key = code.trim().toUpperCase();
  return SPACECRAFT_NAMES[key] ?? code.trim();
}

function parseAttrs(raw: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const re = /([A-Za-z0-9_:-]+)\s*=\s*"([^"]*)"/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw)) !== null) {
    attrs[m[1]!] = m[2]!;
  }
  return attrs;
}

function optNum(val: string | undefined): number | undefined {
  if (!val || val === 'none' || val === 'null' || val === '') return undefined;
  const n = Number(val);
  return Number.isFinite(n) ? n : undefined;
}

function inferBand(freqHz: number | undefined): string | undefined {
  if (freqHz === undefined || freqHz <= 0) return undefined;
  const ghz = freqHz / 1e9;
  if (ghz < 1) return 'UHF';
  if (ghz < 4) return 'S-Band';
  if (ghz < 12) return 'X-Band';
  if (ghz < 40) return 'Ka-Band';
  return 'Optical';
}

export function parseDsnXml(xml: string): DsnSnapshot {
  const stationsMap = new Map<DsnComplexId, DsnStation>();
  const orderedIds: DsnComplexId[] = ['gdscc', 'mdscc', 'cdscc'];

  // Initialize default station shells so all 3 complexes are represented.
  const nowMs = Date.now();
  for (const id of orderedIds) {
    const meta = STATION_META[id];
    stationsMap.set(id, {
      id,
      name: id,
      friendlyName: meta.friendlyName,
      location: meta.location,
      lat: meta.lat,
      lon: meta.lon,
      timeUtcMs: nowMs,
      dishes: [],
    });
  }

  let currentStationId: DsnComplexId = 'gdscc';

  // Walk <station .../> and <dish ...>...</dish> in document order (ignore self-closing <dish .../>).
  const tokenRe = /<station\s+([^>]*?)\/>|<dish\s+([^>]*?)(?<!\/)>([\s\S]*?)<\/dish>|<timestamp>(\d+)<\/timestamp>/g;
  let timestampMs = nowMs;
  let match: RegExpExecArray | null;

  while ((match = tokenRe.exec(xml)) !== null) {
    const [, stationAttrsRaw, dishAttrsRaw, dishBody, tsRaw] = match;

    if (tsRaw) {
      const parsedTs = Number(tsRaw);
      if (Number.isFinite(parsedTs) && parsedTs > 0) timestampMs = parsedTs;
      continue;
    }

    if (stationAttrsRaw) {
      const attrs = parseAttrs(stationAttrsRaw);
      const rawName = (attrs.name ?? '').toLowerCase();
      if (rawName === 'gdscc' || rawName === 'mdscc' || rawName === 'cdscc') {
        currentStationId = rawName;
        const st = stationsMap.get(rawName)!;
        const t = optNum(attrs.timeUTC);
        if (t !== undefined) st.timeUtcMs = t;
        if (attrs.friendlyName) st.friendlyName = attrs.friendlyName;
      }
      continue;
    }

    if (dishAttrsRaw && dishBody !== undefined) {
      const dAttrs = parseAttrs(dishAttrsRaw);
      const dishName = dAttrs.name ?? 'DSS';
      const windSpeed = optNum(dAttrs.windSpeed);
      const dish: DsnDish = {
        name: dishName,
        complex: currentStationId,
        azimuthDeg: optNum(dAttrs.azimuthAngle) ?? 0,
        elevationDeg: optNum(dAttrs.elevationAngle) ?? 0,
        ...(windSpeed !== undefined && { windSpeedKph: windSpeed }),
        isMspa: dAttrs.isMSPA === 'true',
        isArray: dAttrs.isArray === 'true',
        isDdors: dAttrs.isDDOR === 'true',
        ...(dAttrs.activity && { activity: dAttrs.activity }),
        targets: [],
        signals: [],
      };

      // Parse signals inside dish
      const sigRe = /<(downSignal|upSignal)\s+([^>]*?)\/>/g;
      let sm: RegExpExecArray | null;
      while ((sm = sigRe.exec(dishBody)) !== null) {
        const dir = sm[1] === 'downSignal' ? 'down' : 'up';
        const sAttrs = parseAttrs(sm[2]!);
        const signalType = sAttrs.signalType ?? 'none';
        const active = sAttrs.active === 'true' && signalType !== 'none';
        const spacecraft = sAttrs.spacecraft ?? '';
        if (!spacecraft) continue;
        const freq = optNum(sAttrs.frequency);
        const dataRate = optNum(sAttrs.dataRate);
        const power = optNum(sAttrs.power);
        const band = sAttrs.band || inferBand(freq);
        const sig: DsnSignal = {
          direction: dir,
          active,
          signalType,
          ...(dataRate !== undefined && { dataRateBps: dataRate }),
          ...(freq !== undefined && { frequencyHz: freq }),
          ...(power !== undefined && { powerDbm: power }),
          ...(band && { band }),
          spacecraft,
        };
        dish.signals.push(sig);
      }

      // Parse targets inside dish
      const tgtRe = /<target\s+([^>]*?)\/>/g;
      let tm: RegExpExecArray | null;
      while ((tm = tgtRe.exec(dishBody)) !== null) {
        const tAttrs = parseAttrs(tm[1]!);
        const code = tAttrs.name ?? '';
        if (!code) continue;
        const rtlt = optNum(tAttrs.rtlt);
        const downRange = optNum(tAttrs.downlegRange);
        const upRange = optNum(tAttrs.uplegRange);
        const tgt: DsnTarget = {
          id: tAttrs.id ?? code,
          code,
          name: friendlySpacecraftName(code),
          ...(rtlt !== undefined && rtlt > 0 && { rtltSec: rtlt }),
          ...(downRange !== undefined && downRange > 0 && { downlegRangeKm: downRange }),
          ...(upRange !== undefined && upRange > 0 && { uplegRangeKm: upRange }),
        };
        dish.targets.push(tgt);
      }

      const st = stationsMap.get(currentStationId);
      if (st) st.dishes.push(dish);
    }
  }

  const stations = orderedIds.map((id) => stationsMap.get(id)!);
  const activeSpacecraftSet = new Set<string>();
  let activeLinks = 0;

  for (const st of stations) {
    for (const d of st.dishes) {
      const hasActive = d.signals.some((s) => s.active);
      if (hasActive) {
        activeLinks += 1;
        for (const t of d.targets) {
          activeSpacecraftSet.add(t.name);
        }
      }
    }
  }

  return {
    stations,
    activeLinks,
    activeSpacecraft: Array.from(activeSpacecraftSet),
    timestampMs,
    fetchedAt: new Date().toISOString(),
  };
}

export class DsnClient {
  private cache = new TtlCache<DsnSnapshot>(TTL_MS, 2);

  async get(): Promise<{ data: DsnSnapshot; ageMs: number }> {
    return this.cache.get('dsn', async () => {
      const xml = (await fetchUpstream(DSN_URL, {
        accept: 'text',
        timeoutMs: 9000,
      })) as string;
      return parseDsnXml(xml);
    });
  }

  lastGood(): { data: DsnSnapshot; ageMs: number } | undefined {
    return this.cache.lastGood('dsn');
  }
}
