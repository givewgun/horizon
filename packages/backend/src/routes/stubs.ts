/**
 * EARTH-mode & utility routes: forecast (+ air quality), geocoding, OWM tiles,
 * geostationary imagery, webcams, planetary hazards (USGS + EONET), and health/status.
 */

import type { FastifyInstance } from 'fastify';
import type {
  AirspaceSnapshot,
  ApiOk,
  ApiResult,
  EarthHazards,
  Forecast,
  LiveWebcamFeed,
  RadarMeta,
  ResolvedLocation,
  SystemStatus,
  Webcam,
} from '@horizon/shared';
import type { OpenMeteoClient } from '../proxy/openmeteo.js';
import type { NominatimClient } from '../proxy/nominatim.js';
import type { OpenWeatherMapClient, OWMTileLayer } from '../proxy/openweathermap.js';
import type { ImageryClient, ImagerySector, ImageryProduct } from '../proxy/imagery.js';
import type { WindyClient } from '../proxy/windy.js';
import { curatedWebcams } from '../proxy/windy.js';
import type { HazardsClient } from '../proxy/hazards.js';
import type { YouTubeLiveClient } from '../proxy/youtube.js';
import type { RadarClient } from '../proxy/radar.js';
import type { AdsbClient } from '../proxy/adsb.js';

const ok = <T,>(data: T, status: ApiOk<T>['status'] = 'SNAPSHOT', ageMs?: number): ApiOk<T> =>
  ageMs && ageMs > 0 ? { ok: true, data, status, ageMs } : { ok: true, data, status };

const err = (message: string, code?: string): ApiResult<never> =>
  code ? { ok: false, error: message, code } : { ok: false, error: message };

const BANGKOK = { lat: 13.7563, lon: 100.5018 };

export interface EarthDeps {
  openmeteo: OpenMeteoClient;
  nominatim: NominatimClient;
  openweathermap?: OpenWeatherMapClient;
  imagery: ImageryClient;
  windy?: WindyClient;
  hazards: HazardsClient;
  youtube: YouTubeLiveClient;
  radar: RadarClient;
  adsb: AdsbClient;
  features: {
    openWeather: boolean;
    windy: boolean;
    telegramBot: boolean;
  };
}

const VALID_SECTORS: readonly ImagerySector[] = ['goes-east', 'goes-west', 'himawari'];
const VALID_PRODUCTS: readonly ImageryProduct[] = ['geocolor', 'ir', 'wv'];
const VALID_OWM_LAYERS: readonly OWMTileLayer[] = ['clouds', 'precipitation', 'wind', 'temperature'];

function parseBounded(raw: string | undefined, fallback: number, min: number, max: number): number | null {
  if (raw === undefined || raw.trim() === '') return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < min || n > max) return null;
  return n;
}

export function registerStubRoutes(app: FastifyInstance, deps: EarthDeps): void {
  app.get<{ Querystring: { lat?: string; lon?: string } }>(
    '/api/forecast',
    async (req, reply) => {
      const lat = parseBounded(req.query.lat, BANGKOK.lat, -90, 90);
      const lon = parseBounded(req.query.lon, BANGKOK.lon, -180, 180);
      if (lat === null || lon === null) {
        return reply.code(400).send(err('invalid lat/lon coordinates', 'BAD_COORDS'));
      }
      try {
        const { data, ageMs } = await deps.openmeteo.forecast(lat, lon);
        return ok<Forecast>(data, 'REALTIME', ageMs);
      } catch (e) {
        const cached = deps.openmeteo.lastGood(lat, lon);
        if (cached) return ok<Forecast>(cached.data, 'SNAPSHOT', cached.ageMs);
        app.log.warn({ err: e }, 'openmeteo forecast failed, no cache');
        return reply.code(502).send(err('forecast unavailable', 'OPENMETEO_DOWN'));
      }
    },
  );

  app.get('/api/hazards', async (_req, reply) => {
    try {
      const { data, ageMs } = await deps.hazards.get();
      return ok<EarthHazards>(data, 'REALTIME', ageMs);
    } catch (e) {
      const cached = deps.hazards.lastGood();
      if (cached) return ok<EarthHazards>(cached.data, 'SNAPSHOT', cached.ageMs);
      app.log.warn({ err: e }, 'hazards feeds failed, no cache');
      return reply.code(502).send(err('hazards feed unavailable', 'HAZARDS_DOWN'));
    }
  });

  app.get<{ Querystring: { lat?: string; lon?: string; radius?: string } }>(
    '/api/webcams',
    async (req, reply) => {
      const lat = parseBounded(req.query.lat, BANGKOK.lat, -90, 90);
      const lon = parseBounded(req.query.lon, BANGKOK.lon, -180, 180);
      const radiusKm = parseBounded(req.query.radius, 250, 1, 2000);
      if (lat === null || lon === null || radiusKm === null) {
        return reply.code(400).send(err('invalid coordinates or radius', 'BAD_COORDS'));
      }
      if (deps.windy) {
        try {
          const { data, ageMs } = await deps.windy.nearby(lat, lon, radiusKm);
          return ok<Webcam[]>(data, 'LIVE', ageMs);
        } catch (e) {
          const cached = deps.windy.lastGoodNearby(lat, lon, radiusKm);
          if (cached) return ok<Webcam[]>(cached.data, 'SNAPSHOT', cached.ageMs);
          app.log.warn({ err: e }, 'windy webcams failed, returning curated list');
        }
      }
      return ok<Webcam[]>(curatedWebcams(lat, lon), 'SNAPSHOT');
    },
  );

  app.get<{ Querystring: { q?: string } }>('/api/geocode', async (req, reply) => {
    const q = (req.query.q ?? '').trim();
    if (q.length === 0) {
      return reply.code(400).send(err('query parameter q is required', 'EMPTY_QUERY'));
    }
    try {
      const { data, ageMs } = await deps.nominatim.forward(q);
      return ok<ResolvedLocation>(data, 'REALTIME', ageMs);
    } catch (e) {
      const cached = deps.nominatim.lastGoodForward(q);
      if (cached) return ok<ResolvedLocation>(cached.data, 'SNAPSHOT', cached.ageMs);
      app.log.warn({ err: e }, 'nominatim forward failed, no cache');
      return reply.code(502).send(err('geocode unavailable', 'NOMINATIM_DOWN'));
    }
  });

  app.get<{ Querystring: { lat?: string; lon?: string } }>(
    '/api/geocode/reverse',
    async (req, reply) => {
      const lat = parseBounded(req.query.lat, BANGKOK.lat, -90, 90);
      const lon = parseBounded(req.query.lon, BANGKOK.lon, -180, 180);
      if (lat === null || lon === null) {
        return reply.code(400).send(err('invalid lat/lon coordinates', 'BAD_COORDS'));
      }
      try {
        const { data, ageMs } = await deps.nominatim.reverse(lat, lon);
        return ok<ResolvedLocation>(data, 'REALTIME', ageMs);
      } catch (e) {
        const cached = deps.nominatim.lastGoodReverse(lat, lon);
        if (cached) return ok<ResolvedLocation>(cached.data, 'SNAPSHOT', cached.ageMs);
        app.log.warn({ err: e }, 'nominatim reverse failed, no cache');
        return reply.code(502).send(err('reverse geocode unavailable', 'NOMINATIM_DOWN'));
      }
    },
  );

  app.get<{ Params: { layer: string; z: string; x: string; y: string } }>(
    '/api/weather/owm-tile/:layer/:z/:x/:y.png',
    async (req, reply) => {
      if (!deps.openweathermap) {
        return reply.code(503).send(err('OWM tiles unavailable (key not configured)', 'OWM_DISABLED'));
      }
      const layer = req.params.layer as OWMTileLayer;
      if (!VALID_OWM_LAYERS.includes(layer)) {
        return reply.code(400).send(err('invalid OWM layer', 'BAD_LAYER'));
      }
      const z = Number(req.params.z);
      const x = Number(req.params.x);
      const y = Number(req.params.y);

      if (
        !Number.isInteger(z) ||
        !Number.isInteger(x) ||
        !Number.isInteger(y) ||
        z < 0 ||
        z > 18 ||
        x < 0 ||
        y < 0 ||
        x >= 1 << z ||
        y >= 1 << z
      ) {
        return reply.code(400).send(err('invalid tile coordinates', 'BAD_TILE'));
      }

      try {
        const { data } = await deps.openweathermap.tile(layer, z, x, y);
        reply.header('Content-Type', 'image/png').header('Cache-Control', 'public, max-age=3600');
        return reply.send(data);
      } catch (e) {
        const cached = deps.openweathermap.lastGood(layer, z, x, y);
        if (cached) {
          reply.header('Content-Type', 'image/png').header('Cache-Control', 'public, max-age=3600');
          return reply.send(cached.data);
        }
        app.log.warn({ err: e }, 'owm tile fetch failed');
        return reply.code(502).send(err('tile unavailable', 'OWM_TILE_DOWN'));
      }
    },
  );

  app.get<{ Params: { sector: string; product: string } }>(
    '/api/imagery/:sector/:product/latest.jpg',
    async (req, reply) => {
      const sector = req.params.sector as ImagerySector;
      const product = req.params.product as ImageryProduct;
      if (!VALID_SECTORS.includes(sector) || !VALID_PRODUCTS.includes(product)) {
        return reply.code(400).send(err('invalid sector or product'));
      }
      try {
        const { data } = await deps.imagery.latest(sector, product);
        reply
          .header('Content-Type', data.contentType)
          .header('Cache-Control', 'public, max-age=300');
        return reply.send(data.bytes);
      } catch (e) {
        const cached = deps.imagery.lastGood(sector, product);
        if (cached) {
          reply
            .header('Content-Type', cached.data.contentType)
            .header('Cache-Control', 'public, max-age=300');
          return reply.send(cached.data.bytes);
        }
        app.log.warn({ err: e }, 'imagery fetch failed');
        return reply.code(502).send(err('imagery unavailable', 'IMAGERY_DOWN'));
      }
    },
  );

  app.get<{ Querystring: { country?: string; city?: string } }>(
    '/api/webcams/live',
    async (req, reply) => {
      const country = (req.query.country ?? 'Thailand').trim().slice(0, 60) || 'Thailand';
      const city = req.query.city?.trim().slice(0, 60);
      try {
        const { data, ageMs } = await deps.youtube.liveWebcamFeed(country, city);
        return ok<LiveWebcamFeed>(data, 'LIVE', ageMs);
      } catch (e) {
        const cached = deps.youtube.lastGoodWebcams();
        if (cached) {
          return ok<LiveWebcamFeed>(
            { country, cameras: cached.data, fetchedAt: new Date().toISOString() },
            'SNAPSHOT',
            cached.ageMs,
          );
        }
        app.log.warn({ err: e }, 'live webcams resolution failed, no cache');
        return reply.code(502).send(err('live webcams unavailable', 'WEBCAMS_DOWN'));
      }
    },
  );

  app.get('/api/radar/meta', async (_req, reply) => {
    try {
      const { data, ageMs } = await deps.radar.meta();
      return ok<RadarMeta>(data, 'REALTIME', ageMs);
    } catch (e) {
      const cached = deps.radar.lastGood();
      if (cached) return ok<RadarMeta>(cached.data, 'SNAPSHOT', cached.ageMs);
      app.log.warn({ err: e }, 'rainviewer meta failed, no cache');
      return reply.code(502).send(err('radar metadata unavailable', 'RADAR_DOWN'));
    }
  });

  app.get<{ Querystring: { lat?: string; lon?: string; radiusNm?: string } }>(
    '/api/airspace',
    async (req, reply) => {
      const lat = parseBounded(req.query.lat, BANGKOK.lat, -90, 90);
      const lon = parseBounded(req.query.lon, BANGKOK.lon, -180, 180);
      const radiusNm = parseBounded(req.query.radiusNm, 100, 10, 250);
      if (lat === null || lon === null || radiusNm === null) {
        return reply.code(400).send(err('invalid coordinates or radiusNm', 'BAD_COORDS'));
      }
      try {
        const { data, ageMs } = await deps.adsb.nearby(lat, lon, radiusNm);
        return ok<AirspaceSnapshot>(data, 'LIVE', ageMs);
      } catch (e) {
        const cached = deps.adsb.lastGood(lat, lon, radiusNm);
        if (cached) return ok<AirspaceSnapshot>(cached.data, 'SNAPSHOT', cached.ageMs);
        app.log.warn({ err: e }, 'adsb airspace fetch failed, no cache');
        return reply.code(502).send(err('airspace radar unavailable', 'ADSB_DOWN'));
      }
    },
  );

  app.get('/api/health', async () => ({ ok: true, ts: new Date().toISOString() }));

  app.get('/api/status', async () =>
    ok<SystemStatus>(
      {
        ok: true,
        ts: new Date().toISOString(),
        uptimeSec: Math.round(process.uptime()),
        features: deps.features,
      },
      'LIVE',
    ),
  );
}
