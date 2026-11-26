/**
 * Horizon Telegram Bot (grammY) — scheduled launch alerts + interactive commands.
 *
 * Feature-flagged on TELEGRAM_BOT_TOKEN & TELEGRAM_CHAT_ID.
 * Runs in-process with Fastify inside the single Horizon container.
 */

import { Bot } from 'grammy';
import type { FastifyBaseLogger } from 'fastify';
import type { LL2Client } from '../proxy/ll2.js';
import type { SwpcClient } from '../proxy/swpc.js';
import type { SpaceXClient } from '../proxy/spacex.js';
import type { AlertStore } from '../store/db.js';
import { formatAlertTime, LaunchAlertEngine } from './scheduler.js';

const POLL_INTERVAL_MS = 5 * 60_000;

export interface BotHandle {
  stop: () => Promise<void>;
}

export interface BotDeps {
  token: string;
  chatId: string;
  ll2: LL2Client;
  swpc: SwpcClient;
  spacex: SpaceXClient;
  store: AlertStore;
  logger: FastifyBaseLogger;
}

export function startTelegramBot(deps: BotDeps): BotHandle {
  const bot = new Bot(deps.token);

  bot.command('start', async (ctx) => {
    await ctx.reply(
      [
        '🛰 HORIZON COMMAND BOT',
        '',
        'Commands:',
        '/next — Next upcoming launch with UTC + Bangkok times',
        '/upcoming — Next 5 launches',
        '/spacex — Next 5 SpaceX launches w/ booster serial & landing zone',
        '/starship — Starbase weather verdict, active vehicles & latest flights',
        '/spaceweather — Current NOAA Kp, solar wind & X-ray class',
        '/status — Bot & scheduler health',
      ].join('\n'),
    );
  });

  bot.command('next', async (ctx) => {
    try {
      const { data } = await deps.ll2.upcoming(10);
      const next = data[0];
      if (!next) {
        await ctx.reply('No upcoming launches returned.');
        return;
      }
      const t = formatAlertTime(next.net);
      const link = next.webcasts[0]?.url ?? next.url ?? `https://thespacedevs.com/launch/${next.id}`;
      await ctx.reply(
        [
          `🚀 ${next.name}`,
          `${next.provider.name} · ${next.rocket.name}`,
          `Status: ${next.status.abbrev} (${next.status.name})`,
          `Pad: ${next.pad.name}${next.pad.locationName ? ` · ${next.pad.locationName}` : ''}`,
          `UTC: ${t.utc}`,
          `BKK: ${t.bangkok}`,
          `Link: ${link}`,
        ].join('\n'),
      );
    } catch {
      await ctx.reply('Launch feed temporarily unavailable.');
    }
  });

  bot.command('upcoming', async (ctx) => {
    try {
      const { data } = await deps.ll2.upcoming(5);
      if (data.length === 0) {
        await ctx.reply('No upcoming launches available.');
        return;
      }
      const lines = data.map((l, i) => {
        const t = formatAlertTime(l.net);
        return `${i + 1}. ${l.name} [${l.status.abbrev}]\n   ${t.utc} | ${t.bangkok}`;
      });
      await ctx.reply(`🚀 NEXT 5 LAUNCHES\n\n${lines.join('\n\n')}`);
    } catch {
      await ctx.reply('Launch feed temporarily unavailable.');
    }
  });

  bot.command('spaceweather', async (ctx) => {
    try {
      const { data } = await deps.swpc.get();
      const lines = [
        `☀️ SPACE WEATHER (NOAA SWPC)`,
        `Kp: ${data.current.kp.toFixed(1)} (${data.current.kind})`,
      ];
      if (data.noaaScales) {
        lines.push(
          `Scales: R${data.noaaScales.r.scale} · S${data.noaaScales.s.scale} · G${data.noaaScales.g.scale}`,
        );
      }
      if (data.solarWind) {
        lines.push(
          `Solar Wind: ${data.solarWind.speedKms.toFixed(0)} km/s · ${data.solarWind.densityPcc.toFixed(1)} /cc · Bz ${data.solarWind.bzNt.toFixed(1)} nT`,
        );
      }
      if (data.xray) {
        lines.push(`GOES X-Ray: ${data.xray.flareClass}`);
      }
      if (data.f107Flux !== undefined) {
        lines.push(`F10.7 Flux: ${data.f107Flux} sfu`);
      }
      await ctx.reply(lines.join('\n'));
    } catch {
      await ctx.reply('Space weather feed temporarily unavailable.');
    }
  });

  bot.command('spacex', async (ctx) => {
    try {
      const { data } = await deps.spacex.dashboard();
      const lines = data.upcoming.slice(0, 5).map((l, i) => {
        const t = formatAlertTime(l.net);
        const st = l.stages?.[0];
        const booster = st?.serial
          ? ` | ${st.serial}${st.flightNumber ? ` F${st.flightNumber}` : ''}${st.landingLocation ? ` → ${st.landingLocation}` : ''}`
          : '';
        return `${i + 1}. ${l.name} [${l.status.abbrev}]${booster}\n   ${t.utc} | ${t.bangkok}`;
      });
      const statsLine = `30d launches: ${data.stats.launchesLast30d}${data.stats.recentLandingSuccessRatePct !== undefined ? ` · Landing rate: ${data.stats.recentLandingSuccessRatePct}%` : ''}`;
      await ctx.reply(`🚀 SPACEX FLIGHT MANIFEST\n${statsLine}\n\n${lines.join('\n\n')}`);
    } catch {
      await ctx.reply('SpaceX feed temporarily unavailable.');
    }
  });

  bot.command('starship', async (ctx) => {
    try {
      const { data } = await deps.spacex.dashboard();
      const starbase = data.padsWeather.find((p) => p.id === 'starbase');
      const active = data.starship.vehicles
        .slice(0, 6)
        .map((v) => `${v.serial} (${v.kind} · ${v.status})`)
        .join(', ');
      const last = data.starship.previous[0];
      const lines = [
        '🔥 STARBASE / STARSHIP OPS',
        starbase
          ? `Weather: [${starbase.verdict}] ${starbase.temperatureC.toFixed(0)}°C · Wind ${starbase.windKph.toFixed(0)} km/h (gust ${starbase.windGustKph.toFixed(0)})`
          : 'Weather: unavailable',
        active ? `Active hardware: ${active}` : 'Active hardware: updating',
        last ? `Latest flight: ${last.name} (${last.status.abbrev})` : '',
      ].filter(Boolean);
      await ctx.reply(lines.join('\n'));
    } catch {
      await ctx.reply('Starship dashboard temporarily unavailable.');
    }
  });

  bot.command('status', async (ctx) => {
    const sent = deps.store.listSent ? deps.store.listSent().length : 0;
    await ctx.reply(
      `✅ Horizon bot online\nUptime: ${Math.round(process.uptime())}s\nTracked sent alerts: ${sent}`,
    );
  });

  bot.catch((err) => {
    deps.logger.warn({ err: err.error }, 'telegram bot handler error');
  });

  const engine = new LaunchAlertEngine(deps.store, async (text) => {
    await bot.api.sendMessage(deps.chatId, text, {
      link_preview_options: { is_disabled: false },
    });
  });

  const poll = async (): Promise<void> => {
    try {
      const { data } = await deps.ll2.upcoming(20);
      const report = await engine.tick(data);
      if (report.sent.length > 0 || report.slipsCleared.length > 0) {
        deps.logger.info(report, 'telegram alert tick dispatched');
      }
    } catch (err) {
      deps.logger.warn({ err }, 'telegram alert poll failed');
    }
  };

  // Start polling commands asynchronously; never crash server if Telegram API is temporarily unreachable.
  void bot.start({
    onStart: () => {
      deps.logger.info('telegram bot long-polling started');
    },
  }).catch((err: unknown) => {
    deps.logger.error({ err }, 'telegram bot failed to start polling');
  });

  // Initial tick after 15s warm-up, then every 5 minutes.
  const warmupTimer = setTimeout(() => {
    void poll();
  }, 15_000);
  const intervalTimer = setInterval(() => {
    void poll();
  }, POLL_INTERVAL_MS);

  return {
    stop: async () => {
      clearTimeout(warmupTimer);
      clearInterval(intervalTimer);
      await bot.stop();
    },
  };
}
