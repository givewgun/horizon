import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { existsSync } from 'node:fs';
import Fastify from 'fastify';
import fastifyStatic from '@fastify/static';
import { loadConfig } from './config.js';
import { registerStubRoutes } from './routes/stubs.js';
import { registerSpaceRoutes } from './routes/space.js';
import { registerMetrics } from './instrumentation/metrics.js';
import { LL2Client } from './proxy/ll2.js';
import { SwpcClient } from './proxy/swpc.js';
import { CelestrakClient } from './proxy/celestrak.js';
import { YouTubeLiveClient } from './proxy/youtube.js';
import { OpenMeteoClient } from './proxy/openmeteo.js';
import { NominatimClient } from './proxy/nominatim.js';
import { OpenWeatherMapClient } from './proxy/openweathermap.js';
import { ImageryClient } from './proxy/imagery.js';
import { WindyClient } from './proxy/windy.js';
import { HazardsClient } from './proxy/hazards.js';
import { DeepSpaceClient } from './proxy/deepspace.js';
import { SpaceXClient } from './proxy/spacex.js';
import { DsnClient } from './proxy/dsn.js';
import { AuroraSolarClient } from './proxy/aurora.js';
import { RadarClient } from './proxy/radar.js';
import { AdsbClient } from './proxy/adsb.js';
import { openAlertStore, type AlertStore } from './store/db.js';
import { startTelegramBot, type BotHandle } from './bot/index.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

async function main(): Promise<void> {
  const cfg = loadConfig();

  const app = Fastify({
    logger: { level: cfg.NODE_ENV === 'production' ? 'info' : 'debug' },
    disableRequestLogging: cfg.NODE_ENV === 'production',
  });

  // ---- Prometheus metrics: RED hooks + Node runtime + GET /metrics (internal only). ----
  await registerMetrics(app);

  // ---- API routes (SPACE + EARTH + Deep Space + Planetary Hazards). ----
  const ll2 = new LL2Client(cfg.LL2_BASE);
  const swpc = new SwpcClient();
  const tle = new CelestrakClient();
  const youtube = new YouTubeLiveClient();
  const deepspace = new DeepSpaceClient();
  const spacex = new SpaceXClient(ll2, youtube);
  const dsn = new DsnClient();
  const auroraSolar = new AuroraSolarClient();
  const openmeteo = new OpenMeteoClient();
  const nominatim = new NominatimClient(cfg.NOMINATIM_USER_AGENT);
  const imagery = new ImageryClient();
  const hazards = new HazardsClient();
  const radar = new RadarClient();
  const adsb = new AdsbClient();

  const earthDeps: Parameters<typeof registerStubRoutes>[1] = {
    openmeteo,
    nominatim,
    imagery,
    hazards,
    youtube,
    radar,
    adsb,
    features: cfg.features,
    ...(cfg.features.openWeather && { openweathermap: new OpenWeatherMapClient(cfg.OPENWEATHER_KEY) }),
    ...(cfg.features.windy && { windy: new WindyClient(cfg.WINDY_KEY) }),
  };

  await app.register(async (scope) => {
    registerSpaceRoutes(scope, { ll2, swpc, tle, youtube, deepspace, spacex, dsn, auroraSolar });
    registerStubRoutes(scope, earthDeps);
  });

  // ---- Frontend static (built SPA copied into image at /app/public). ----
  const candidates = [
    resolve(__dirname, '../public'),
    resolve(__dirname, '../../frontend/dist'),
  ];
  const frontendRoot = candidates.find((p) => existsSync(p));
  if (frontendRoot) {
    await app.register(fastifyStatic, {
      root: frontendRoot,
      prefix: '/',
      wildcard: false,
    });
    // SPA fallback: any GET that isn't /api/* and didn't match a file -> index.html
    app.setNotFoundHandler((req, reply) => {
      if (req.method === 'GET' && !req.url.startsWith('/api/')) {
        return reply.sendFile('index.html');
      }
      return reply.code(404).send({ ok: false, error: 'not found' });
    });
  } else {
    app.log.warn({ candidates }, 'frontend build not found; serving API only');
  }

  // ---- Telegram launch alert bot (feature-flagged on credentials). ----
  let botHandle: BotHandle | null = null;
  let alertStore: AlertStore | null = null;
  if (cfg.features.telegramBot) {
    alertStore = await openAlertStore(cfg.DB_PATH);
    botHandle = startTelegramBot({
      token: cfg.TELEGRAM_BOT_TOKEN,
      chatId: cfg.TELEGRAM_CHAT_ID,
      ll2,
      swpc,
      spacex,
      store: alertStore,
      logger: app.log,
    });
    app.log.info({ dbPath: cfg.DB_PATH }, 'telegram launch alert bot enabled');
  } else {
    app.log.info('telegram bot disabled (TELEGRAM_BOT_TOKEN or TELEGRAM_CHAT_ID missing)');
  }

  const shutdown = async (signal: string): Promise<void> => {
    app.log.info({ signal }, 'shutting down horizon');
    try {
      if (botHandle) await botHandle.stop();
      if (alertStore) alertStore.close();
      await app.close();
    } finally {
      process.exit(0);
    }
  };
  process.once('SIGTERM', () => void shutdown('SIGTERM'));
  process.once('SIGINT', () => void shutdown('SIGINT'));

  try {
    await app.listen({ host: '0.0.0.0', port: cfg.PORT });
    app.log.info(
      { port: cfg.PORT, ll2: cfg.LL2_BASE, features: cfg.features },
      'horizon up',
    );
  } catch (err) {
    app.log.error(err);
    process.exit(1);
  }
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
