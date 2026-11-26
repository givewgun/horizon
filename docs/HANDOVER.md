# HANDOVER — you are here

> Overwritten at every phase boundary. Read this first if you're picking up the project cold.

## Status: Phase 3 Complete + Full Command Center Overhaul

> **Rev:** All production-breaking backend and frontend bugs fixed, Phase 3 Telegram Launch Alert Bot completed and wired, and both SPACE and EARTH modes upgraded into a full Orbit & Atmosphere Command Center with live telemetry, deep-space ops, geostationary satellite disk imagery, air quality, and planetary hazards.

## How to run

```bash
pnpm install
cp .env.example .env             # All core feeds work key-free; TELEGRAM_* enables bot alerts
pnpm --filter @horizon/shared build
pnpm dev:backend                 # terminal 1 — Fastify on :8080
pnpm dev:frontend                # terminal 2 — Vite on :5173 (proxies /api -> :8080)

# OR full production container:
docker compose up --build        # http://localhost:8080
```

## Major bugfixes shipped

- **LL2 v2.3.0 schema bug:** Fixed `ll2.ts` reading legacy `vidURLs` instead of v2.3.0 `vid_urls` (webcasts were always empty in prod).
- **NOAA SWPC dead URLs & schema flip:** Migrated 404 `/products/solar-wind/*` endpoints to live `/json/rtsw/rtsw_wind_1m.json` + `rtsw_mag_1m.json` (skipping null gaps, preferring `active: true`). Fixed modern object-array parsing for Kp (`Kp` / `kp`) and 3-day Kp forecast (which was previously returning empty). Cached global SWPC data once instead of re-fetching per latitude.
- **Open-Meteo timezone & 24h window bug:** Converted naive local timestamps via `utc_offset_seconds` into true UTC ISO strings, sliced the *next* 24 hours from `current.time` (instead of midnight 00:00 of today), fixed 7-day calendar date drift, and completed all missing WMO snow/freezing-rain codes.
- **Nominatim concurrency race & missing addresses:** Replaced racy sleep with a strict serialized promise queue (`>=1.1s` spacing) and added `addressdetails=1` to `/search`.
- **Geostationary imagery:** Upgraded retired GOES-16 to operational GOES-19 (with fallback) and restored the real Geostationary Full-Disk viewer (Himawari-9 / GOES-19 / GOES-18) with orthographic "you are here" reticle.
- **YouTube live detector & honest badges:** Rejected scheduled upcoming premieres (`isUpcoming: true`) and propagated actual `ApiOk.status` + `ageMs` to `StatusBadge` across LaunchTracker, SpaceWeather, LiveStreams, and LocalForecast.
- **Cesium 3D globe leaks & perf:** Fixed `ScreenSpaceEventHandler` memory leak, eliminated inline RAF teardown thrashing, decoupled 2 Hz position ticks from 20s orbital-period-scaled ground tracks, parallelized TLE loading (`Promise.allSettled`), and replaced decommissioned INTEGRAL (27370) with Fermi (33053), XMM-Newton (25989), GOES-19 (60133), and Himawari-9 (41836).
- **Night Sky astronomy bugs:** Fixed East/West mirror flip (upward-looking chart: East left, West right), zenith/pole `NaN` division-by-zero, clipped cardinal labels, frozen `Date.now()`, and canvas resize via `ResizeObserver`.
- **Backend hardening:** Bounded LRU `TtlCache` (prevents OOM), strict query/param bounds validation on all routes, fixed duplicate Prometheus `service` label and wired `upstreamRequests`/`upstreamDuration`/`sqliteQueries`, fixed double SQLite query in `AlertStore.isSent`.

## Command Center capabilities

- **Global Command Header:** Interactive city search (`/api/geocode`), Mission Hub quick-jump presets, GPS reverse-geocode, keyboard shortcuts (`1`/`2`/`/`/`Esc`), eco reduced-motion toggle, responsive mobile navigation, and a Live Mission Telemetry Ticker (Next Launch, ISS live telemetry, Solar Kp/G-scale, Crew in Orbit, M4.5+ Seismic count).
- **SPACE Mode:**
  - **3D Satellite Globe:** Live Telemetry Inspector HUD (lat/lon/alt/vel/period/FOV/look angles), Camera Follow mode, Horizon Visibility Footprints, Upcoming Launch Pad markers + "Fly to Pad", Orbital Time-Warp scrubber (`-2h` to `+6h`) synced with solar terminator, and bisected 1-second pass predictions in UTC + ICT.
  - **Launch Tracker:** Provider filter chips, UTC + ICT times, launch window & thumbnails, Esc/backdrop drawer, and "Fly to Pad".
  - **Space Weather:** NOAA R/S/G scale pills, Kp gauge + 3-day forecast, RTSW solar wind & IMF Bt/Bz, GOES X-ray, F10.7 flux, and live SWPC advisories.
  - **Night Sky Planetarium:** Interactive layer toggles (Alt-Az grid, Milky Way, labels, Sun/Moon/Planets ephemerides + lunar phase %, and live overhead ISS/Tiangong/Hubble plotted via SGP4).
  - **Live Downlink Streams:** Multi-source YouTube live detector with honest `LIVE` / `SNAPSHOT` badge.
  - **Deep Space Ops:** NASA/JPL Near-Earth Asteroid close approaches (LD, diameter, velocity, UTC + ICT) + Humans in Space crew manifest.
- **EARTH Mode:**
  - **Atmospheric Map:** Windy ECMWF map with Horizon HUD overlay switcher (Wind/Rain/Temp/Clouds/Pressure/Waves/CO) and zoom presets.
  - **Geostationary Full-Disk Satellite:** Real Himawari-9 / GOES-19 / GOES-18 GeoColor / IR / Water Vapor imagery with observer reticle.
  - **Local Atmosphere & Air Quality:** Open-Meteo current + 24h + 7d + US AQI / PM2.5 / PM10 / UV + sunrise/sunset + humidity/pressure/clouds.
  - **Planetary Hazards:** Live USGS M2.5+ Earthquakes (magnitude filters, tsunami badges, click-to-pin) + NASA EONET natural events (wildfires, storms, volcanoes).
  - **Live Webcams:** Windy live webcam map with quick-jump featured city chips.
- **Telegram Launch Alert Bot (Phase 3):** grammY bot wired in-process (`TELEGRAM_BOT_TOKEN` + `TELEGRAM_CHAT_ID`) with 5-min scheduler, precision gates, `T-24h`/`T-1h`/`T-10m`/`liftoff` leads, non-empty `selectLink` policy, NET slip recovery, SQLite dedup, and `/next`, `/upcoming`, `/spaceweather`, `/status` commands.
