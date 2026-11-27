/**
 * SPACE-mode routes: launches, TLEs, space weather, YouTube live resolve,
 * Near-Earth Objects (JPL CAD), and Humans in Space crew manifest.
 */

import type { FastifyInstance } from 'fastify';
import type {
  ApiResult,
  AuroraOvalSnapshot,
  CrewManifest,
  DsnSnapshot,
  FeedStatus,
  Launch,
  NearEarthObject,
  SpaceWeather,
  SpaceXDashboard,
  StarlinkSwarm,
  TLE,
} from '@horizon/shared';
import type { LL2Client } from '../proxy/ll2.js';
import type { SwpcClient } from '../proxy/swpc.js';
import type { CelestrakClient } from '../proxy/celestrak.js';
import type { YouTubeLiveClient, LiveLookup } from '../proxy/youtube.js';
import type { DeepSpaceClient } from '../proxy/deepspace.js';
import type { SpaceXClient } from '../proxy/spacex.js';
import type { DsnClient } from '../proxy/dsn.js';
import { isSdoChannel, type AuroraSolarClient } from '../proxy/aurora.js';

interface Deps {
  ll2: LL2Client;
  swpc: SwpcClient;
  tle: CelestrakClient;
  youtube: YouTubeLiveClient;
  deepspace: DeepSpaceClient;
  spacex: SpaceXClient;
  dsn: DsnClient;
  auroraSolar: AuroraSolarClient;
}

function ok<T>(data: T, status: FeedStatus, ageMs?: number): ApiResult<T> {
  return ageMs && ageMs > 0 ? { ok: true, data, status, ageMs } : { ok: true, data, status };
}

function err(message: string, code?: string): ApiResult<never> {
  return code ? { ok: false, error: message, code } : { ok: false, error: message };
}

function parseBoundedNumber(raw: string | undefined, fallback: number, min: number, max: number): number | null {
  if (raw === undefined || raw.trim() === '') return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < min || n > max) return null;
  return n;
}

export function registerSpaceRoutes(app: FastifyInstance, deps: Deps): void {
  app.get('/api/launches/upcoming', async (_req, reply) => {
    try {
      const { data, ageMs } = await deps.ll2.upcoming(20);
      return ok<Launch[]>(data, 'REALTIME', ageMs);
    } catch (e) {
      const cached = deps.ll2.lastGoodUpcoming(20);
      if (cached) return ok<Launch[]>(cached.data, 'SNAPSHOT', cached.ageMs);
      app.log.warn({ err: e }, 'll2 upcoming failed, no cache');
      return reply.code(502).send(err('launches upstream unavailable', 'LL2_DOWN'));
    }
  });

  app.get<{ Params: { id: string } }>('/api/launches/:id', async (req, reply) => {
    const { id } = req.params;
    try {
      const { data, ageMs } = await deps.ll2.detail(id);
      return ok<Launch>(data, 'REALTIME', ageMs);
    } catch (e) {
      const cached = deps.ll2.lastGoodDetail(id);
      if (cached) return ok<Launch>(cached.data, 'SNAPSHOT', cached.ageMs);
      app.log.warn({ err: e, id }, 'll2 detail failed, no cache');
      return reply.code(502).send(err('launch detail upstream unavailable', 'LL2_DOWN'));
    }
  });

  app.get<{ Params: { catnr: string } }>('/api/tle/:catnr', async (req, reply) => {
    const catnr = Number.parseInt(req.params.catnr, 10);
    if (!Number.isFinite(catnr) || catnr <= 0 || catnr > 9_999_999) {
      return reply.code(400).send(err('catnr must be a positive integer', 'BAD_CATNR'));
    }
    try {
      const { data, ageMs } = await deps.tle.tle(catnr);
      return ok<TLE>(data, 'SNAPSHOT', ageMs);
    } catch (e) {
      const cached = deps.tle.lastGood(catnr);
      if (cached) return ok<TLE>(cached.data, 'SNAPSHOT', cached.ageMs);
      app.log.warn({ err: e, catnr }, 'tle fetch failed, no cache');
      return reply.code(502).send(err('TLE upstream unavailable', 'CELESTRAK_DOWN'));
    }
  });

  app.get<{ Params: { channelId: string } }>(
    '/api/live/youtube/:channelId',
    async (req, reply) => {
      const { channelId } = req.params;
      try {
        const { data, ageMs } = await deps.youtube.live(channelId);
        return ok<LiveLookup>(data, data.isLive ? 'LIVE' : 'SNAPSHOT', ageMs);
      } catch (e) {
        const cached = deps.youtube.lastGood(channelId);
        if (cached) return ok<LiveLookup>(cached.data, 'SNAPSHOT', cached.ageMs);
        app.log.warn({ err: e, channelId }, 'youtube live lookup failed');
        return reply.code(502).send(err('youtube live lookup failed', 'YT_DOWN'));
      }
    },
  );

  app.get<{ Querystring: { lat?: string } }>('/api/spaceweather', async (req, reply) => {
    const latitude = parseBoundedNumber(req.query.lat, 13.7563, -90, 90);
    if (latitude === null) {
      return reply.code(400).send(err('lat must be between -90 and 90', 'BAD_COORDS'));
    }
    try {
      const { data, ageMs } = await deps.swpc.get(latitude);
      return ok<SpaceWeather>(data, 'LIVE', ageMs);
    } catch (e) {
      const cached = deps.swpc.lastGood(latitude);
      if (cached) return ok<SpaceWeather>(cached.data, 'SNAPSHOT', cached.ageMs);
      app.log.warn({ err: e }, 'swpc failed, no cache');
      return reply.code(502).send(err('space weather upstream unavailable', 'SWPC_DOWN'));
    }
  });

  app.get('/api/neos', async (_req, reply) => {
    try {
      const { data, ageMs } = await deps.deepspace.neos();
      return ok<NearEarthObject[]>(data, 'SNAPSHOT', ageMs);
    } catch (e) {
      const cached = deps.deepspace.lastGoodNeos();
      if (cached) return ok<NearEarthObject[]>(cached.data, 'SNAPSHOT', cached.ageMs);
      app.log.warn({ err: e }, 'jpl neo feed failed, no cache');
      return reply.code(502).send(err('NEO feed unavailable', 'NEO_DOWN'));
    }
  });

  app.get('/api/crew', async (_req, reply) => {
    try {
      const { data, ageMs } = await deps.deepspace.crew();
      return ok<CrewManifest>(data, 'SNAPSHOT', ageMs);
    } catch (e) {
      const cached = deps.deepspace.lastGoodCrew();
      if (cached) return ok<CrewManifest>(cached.data, 'SNAPSHOT', cached.ageMs);
      app.log.warn({ err: e }, 'crew manifest feed failed, no cache');
      return reply.code(502).send(err('crew manifest unavailable', 'CREW_DOWN'));
    }
  });

  app.get('/api/spacex/dashboard', async (_req, reply) => {
    try {
      const { data, ageMs } = await deps.spacex.dashboard();
      return ok<SpaceXDashboard>(data, 'REALTIME', ageMs);
    } catch (e) {
      const cached = deps.spacex.lastGood();
      if (cached) return ok<SpaceXDashboard>(cached.data, 'SNAPSHOT', cached.ageMs);
      app.log.warn({ err: e }, 'spacex dashboard failed, no cache');
      return reply.code(502).send(err('SpaceX dashboard unavailable', 'SPACEX_DOWN'));
    }
  });

  app.get('/api/starlink/swarm', async (_req, reply) => {
    try {
      const { data, ageMs } = await deps.tle.starlinkSwarm();
      return ok<StarlinkSwarm>(data, 'SNAPSHOT', ageMs);
    } catch (e) {
      const cached = deps.tle.lastGoodStarlinkSwarm();
      if (cached) return ok<StarlinkSwarm>(cached.data, 'SNAPSHOT', cached.ageMs);
      app.log.warn({ err: e }, 'starlink swarm failed, no cache');
      return reply.code(502).send(err('Starlink swarm unavailable', 'STARLINK_DOWN'));
    }
  });

  app.get('/api/dsn', async (_req, reply) => {
    try {
      const { data, ageMs } = await deps.dsn.get();
      return ok<DsnSnapshot>(data, 'LIVE', ageMs);
    } catch (e) {
      const cached = deps.dsn.lastGood();
      if (cached) return ok<DsnSnapshot>(cached.data, 'SNAPSHOT', cached.ageMs);
      app.log.warn({ err: e }, 'nasa dsn feed failed, no cache');
      return reply.code(502).send(err('NASA DSN feed unavailable', 'DSN_DOWN'));
    }
  });

  app.get('/api/aurora', async (_req, reply) => {
    try {
      const { data, ageMs } = await deps.auroraSolar.aurora();
      return ok<AuroraOvalSnapshot>(data, 'REALTIME', ageMs);
    } catch (e) {
      const cached = deps.auroraSolar.lastGoodAurora();
      if (cached) return ok<AuroraOvalSnapshot>(cached.data, 'SNAPSHOT', cached.ageMs);
      app.log.warn({ err: e }, 'noaa ovation aurora feed failed, no cache');
      return reply.code(502).send(err('NOAA OVATION aurora unavailable', 'AURORA_DOWN'));
    }
  });

  app.get<{ Params: { channel: string } }>('/api/solar/sdo/:channel', async (req, reply) => {
    const { channel } = req.params;
    if (!isSdoChannel(channel)) {
      return reply.code(400).send(err('invalid SDO channel', 'BAD_SDO_CHANNEL'));
    }
    try {
      const { data } = await deps.auroraSolar.sdoImage(channel);
      return reply
        .header('Content-Type', 'image/jpeg')
        .header('Cache-Control', 'public, max-age=300')
        .send(data);
    } catch (e) {
      const cached = deps.auroraSolar.lastGoodSdo(channel);
      if (cached) {
        return reply
          .header('Content-Type', 'image/jpeg')
          .header('Cache-Control', 'public, max-age=120')
          .send(cached.data);
      }
      app.log.warn({ err: e, channel }, 'nasa sdo image failed');
      return reply.code(502).send(err('NASA SDO imagery unavailable', 'SDO_DOWN'));
    }
  });
}
