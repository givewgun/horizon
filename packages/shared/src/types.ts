/**
 * Shared types — single source of truth for both frontend and backend.
 *
 * Keep this file framework-free (no React, no Node, no Fastify imports).
 */

// ---------- Status badges (UI semantics) ----------
export type FeedStatus = 'LIVE' | 'REALTIME' | 'SNAPSHOT';

// ---------- Location ----------
export interface GeoPoint {
  lat: number;
  lon: number;
}

export interface ResolvedLocation extends GeoPoint {
  /** Human label, e.g. "Bangkok, Thailand". May be missing if reverse geocode fails. */
  label?: string;
  /** "browser" = HTML5 geolocation, "manual" = city search, "default" = fallback. */
  source: 'browser' | 'manual' | 'default';
}

// ---------- Launches (LL2 / The Space Devs, normalized) ----------
export type LaunchNetPrecision = 'Year' | 'Month' | 'Week' | 'Day' | 'Hour' | 'Minute' | 'Second';

export interface Webcast {
  url: string;
  /** e.g. "YouTube", "Twitter", "Official" */
  type: string;
  title?: string;
  priority?: number;
}

export interface LaunchPad {
  name: string;
  locationName?: string;
  latitude?: number;
  longitude?: number;
  countryCode?: string;
}

export interface LaunchStatus {
  /** LL2 abbrev: Go, TBD, TBC, Hold, Success, Failure, ... */
  abbrev: string;
  name: string;
}

export interface LaunchStage {
  /** Booster serial number, e.g. "B1082" or "Booster 22" */
  serial?: string;
  /** Flight number of this booster on this mission */
  flightNumber?: number;
  reused?: boolean;
  /** Landing location abbrev, e.g. "ASOG", "JRTI", "OCISLY", "LZ-1", "LZ-4", "OLM-B" */
  landingLocation?: string;
  /** Landing type abbrev, e.g. "ASDS", "RTLS", "Catch", "Ocean" */
  landingType?: string;
  landingAttempt?: boolean;
  landingSuccess?: boolean | null;
}

export interface Launch {
  id: string;
  name: string;
  /** ISO 8601 UTC; "no earlier than" target time */
  net: string;
  netPrecision: LaunchNetPrecision;
  /** Launch window start/end ISO 8601 UTC, if published */
  windowStart?: string;
  windowEnd?: string;
  status: LaunchStatus;
  provider: { name: string; type?: string };
  rocket: { name: string };
  /** First-stage booster(s) & recovery details when published by LL2 */
  stages?: LaunchStage[];
  mission?: {
    name?: string;
    description?: string;
    orbit?: string;
    type?: string;
  };
  pad: LaunchPad;
  webcastLive: boolean;
  webcasts: Webcast[];
  weatherConcerns?: string;
  /** Rocket / mission hero image if provided by LL2 */
  imageUrl?: string;
  /** Canonical detail page on TSD that's always safe to link. */
  url?: string;
}

// ---------- Satellites / orbits ----------
export interface TLE {
  /** NORAD catalog number, e.g. 25544 for ISS */
  catnr: number;
  name: string;
  line1: string;
  line2: string;
  /** When the TLE was fetched (ISO 8601). */
  fetchedAt: string;
}

export interface SatellitePosition {
  /** Degrees, -90..90 */
  lat: number;
  /** Degrees, -180..180 */
  lon: number;
  /** Kilometers above the WGS84 ellipsoid */
  altKm: number;
  /** ISO 8601 UTC instant the position is valid for */
  at: string;
}

export interface SatellitePass {
  /** ISO 8601 start of visibility window (AOS) */
  start: string;
  /** ISO 8601 end of visibility window (LOS) */
  end: string;
  /** ISO 8601 time of maximum elevation (TCA) */
  peakTime?: string;
  /** Duration in seconds */
  durationSec?: number;
  /** Maximum elevation in degrees (0..90) */
  maxElevationDeg: number;
  /** Compass bearing at start, in degrees (0..360) */
  startAzimuthDeg: number;
  endAzimuthDeg: number;
}

// ---------- Constellations (static catalog shipped with the SPA) ----------
export interface ConstellationStar {
  /** Bayer designation or HIP id. */
  id: string;
  name: string;
  /** Right ascension in hours (0..24). */
  raHours: number;
  /** Declination in degrees (-90..90). */
  decDeg: number;
  /** Apparent visual magnitude (lower = brighter). */
  mag: number;
}

export interface Constellation {
  /** IAU abbreviation, e.g. "Ori". */
  abbr: string;
  name: string;
  /** Short mythology / lore blurb. */
  myth: string;
  /** Common name of brightest star. */
  brightestStar: string;
  /** Best evening-viewing season at mid-northern latitudes. */
  season: 'Spring' | 'Summer' | 'Autumn' | 'Winter' | 'Year-round';
  /** Stars referenced by the line segments below. */
  stars: ConstellationStar[];
  /** Pairs of star ids that should be joined to draw the figure. */
  lines: [string, string][];
}

// ---------- Space weather ----------
export interface KpReading {
  /** ISO 8601 UTC */
  time: string;
  /** Planetary K-index, 0..9 */
  kp: number;
  /** "observed" | "estimated" | "predicted" */
  kind: 'observed' | 'estimated' | 'predicted';
  /** NOAA G-scale tag if present, e.g. "G1" */
  noaaScale?: string;
}

export interface SolarWindSnapshot {
  /** ISO 8601 UTC */
  time: string;
  /** Solar-wind bulk speed km/s */
  speedKms: number;
  /** Proton density n/cm^3 */
  densityPcc: number;
  /** Interplanetary-magnetic-field Bz GSM, nT (negative = southward = aurora-favourable) */
  bzNt: number;
  /** Total IMF magnitude Bt, nT */
  btNt?: number;
  /** Proton temperature, K */
  temperatureK?: number;
  /** Upstream spacecraft source, e.g. "DSCOVR", "ACE", "SOLAR1" */
  source?: string;
}

export interface XrayFluxSnapshot {
  /** ISO 8601 UTC */
  time: string;
  /** GOES short-wavelength flux (0.05–0.4 nm), W/m^2 */
  shortWm2: number;
  /** GOES long-wavelength flux (0.1–0.8 nm), W/m^2 — what flare classes index */
  longWm2: number;
  /** Letter-class summary derived from longWm2, e.g. "M1.4", "X2.3", "C5.0", "B" */
  flareClass: string;
}

export interface NoaaScaleLevel {
  scale: number;
  text: string;
}

export interface NoaaScales {
  /** Radio Blackouts (R0–R5) */
  r: NoaaScaleLevel;
  /** Solar Radiation Storms (S0–S5) */
  s: NoaaScaleLevel;
  /** Geomagnetic Storms (G0–G5) */
  g: NoaaScaleLevel;
  updatedAt?: string;
}

export interface SpaceWeatherAlert {
  id: string;
  issuedAt: string;
  summary: string;
  category: 'WATCH' | 'WARNING' | 'ALERT' | 'SUMMARY';
}

export interface SpaceWeather {
  current: KpReading;
  forecast: KpReading[];
  /** Recent observed Kp trend */
  recentKp?: KpReading[];
  /** 0..1 likelihood of aurora visibility at the requested latitude */
  auroraLikelihood?: number;
  solarWind?: SolarWindSnapshot;
  xray?: XrayFluxSnapshot;
  noaaScales?: NoaaScales;
  /** 10.7 cm solar radio flux (sfu) */
  f107Flux?: number;
  alerts?: SpaceWeatherAlert[];
  fetchedAt: string;
}

// ---------- Deep Space Ops (NEOs & Humans in Space) ----------
export interface NearEarthObject {
  designation: string;
  /** ISO 8601 UTC close approach time */
  closeApproachAt: string;
  /** Nominal miss distance in Lunar Distances (1 LD ≈ 384,400 km) */
  distanceLd: number;
  /** Nominal miss distance in Astronomical Units */
  distanceAu: number;
  /** Relative velocity at close approach, km/s */
  velocityKms: number;
  /** Absolute visual magnitude H */
  absMagnitudeH: number;
  /** Estimated diameter range in meters (derived from H assuming albedo 0.05–0.25) */
  estDiameterMinM: number;
  estDiameterMaxM: number;
}

export interface Astronaut {
  name: string;
  craft: string;
  agency?: string;
  position?: string;
  country?: string;
  launchedAt?: string;
}

export interface CrewManifest {
  total: number;
  issExpedition?: number;
  people: Astronaut[];
  fetchedAt: string;
}

// ---------- Earth Hazards (USGS Earthquakes + NASA EONET) ----------
export interface Earthquake {
  id: string;
  magnitude: number;
  place: string;
  /** ISO 8601 UTC */
  time: string;
  lat: number;
  lon: number;
  depthKm: number;
  tsunami: boolean;
  alert?: 'green' | 'yellow' | 'orange' | 'red';
  url?: string;
}

export interface NaturalEvent {
  id: string;
  title: string;
  category: string;
  lat: number;
  lon: number;
  /** ISO 8601 UTC */
  date: string;
  magnitudeValue?: number;
  magnitudeUnit?: string;
  link?: string;
}

export interface EarthHazards {
  earthquakes: Earthquake[];
  events: NaturalEvent[];
  fetchedAt: string;
}

// ---------- Weather & Air Quality ----------
export interface AirQualitySnapshot {
  usAqi: number;
  pm25: number;
  pm10: number;
  uvIndex?: number;
}

export interface CurrentWeather {
  temperatureC: number;
  apparentTemperatureC?: number;
  humidityPct?: number;
  pressureHpa?: number;
  cloudCoverPct?: number;
  windKph: number;
  windDirectionDeg?: number;
  isDay?: boolean;
  /** WMO weather code (Open-Meteo). */
  weatherCode: number;
  /** ISO 8601 UTC instant */
  at: string;
}

export interface HourlyForecastPoint {
  /** ISO 8601 UTC instant */
  at: string;
  temperatureC: number;
  /** 0..100 */
  precipProbability: number;
  weatherCode?: number;
  windKph?: number;
}

export interface DailyForecastPoint {
  /** Local YYYY-MM-DD date string */
  date: string;
  weatherCode: number;
  tMaxC: number;
  tMinC: number;
  precipProbabilityMax?: number;
  uvIndexMax?: number;
  /** ISO 8601 UTC */
  sunrise?: string;
  /** ISO 8601 UTC */
  sunset?: string;
}

export interface Forecast {
  location: GeoPoint;
  current: CurrentWeather;
  hourly: HourlyForecastPoint[];
  daily: DailyForecastPoint[];
  airQuality?: AirQualitySnapshot;
  /** IANA tz the upstream attached */
  timezone?: string;
  /** Offset from UTC in seconds for the requested location */
  utcOffsetSeconds?: number;
  fetchedAt: string;
}

// ---------- Webcams ----------
export interface Webcam {
  id: string;
  title: string;
  /** Embedded HTML player URL provided by Windy. */
  playerUrl?: string;
  thumbnailUrl?: string;
  location: { lat: number; lon: number; city?: string; country?: string };
  provider: 'windy' | 'youtube-fallback';
}

export type LiveCamCategory = 'local' | 'cities' | 'asia' | 'aurora' | 'space';

export interface LiveCamera {
  id: string;
  videoId: string;
  title: string;
  source: string;
  region: string;
  category: LiveCamCategory;
  thumbnailUrl: string;
  watchUrl: string;
}

export interface LiveWebcamFeed {
  country: string;
  cameras: LiveCamera[];
  fetchedAt: string;
}

export interface RadarFrame {
  time: number;
  path: string;
}

export interface RadarMeta {
  host: string;
  past: RadarFrame[];
  nowcast: RadarFrame[];
  fetchedAt: string;
}

// ---------- Live Airspace / ADS-B ----------
export interface Aircraft {
  hex: string;
  callsign: string;
  registration?: string;
  aircraftType?: string;
  lat: number;
  lon: number;
  /** Barometric altitude in feet (0 when on ground) */
  altitudeFt: number;
  onGround: boolean;
  /** Ground speed in knots */
  groundSpeedKts: number;
  /** Track / heading in degrees clockwise from north (0..360) */
  trackDeg: number;
  /** Vertical rate in ft/min (positive = climbing, negative = descending) */
  verticalRateFpm?: number;
  squawk?: string;
  emergency?: string;
  /** Distance from requested observer in kilometers */
  distanceKm: number;
  /** Bearing from requested observer in degrees (0..360) */
  bearingDeg: number;
}

export interface AirspaceSnapshot {
  center: GeoPoint;
  radiusNm: number;
  total: number;
  aircraft: Aircraft[];
  source: 'adsb.lol' | 'adsb.fi';
  fetchedAt: string;
}

// ---------- SpaceX Command Center ----------
export type PadWeatherVerdict = 'GO' | 'CAUTION' | 'NO-GO';

export interface SpaceXPadWeather {
  id: 'starbase' | 'lc39a' | 'slc40' | 'slc4e';
  name: string;
  site: string;
  role: string;
  lat: number;
  lon: number;
  temperatureC: number;
  windKph: number;
  windGustKph: number;
  windDirectionDeg: number;
  cloudCoverPct: number;
  precipProbability: number;
  weatherCode: number;
  verdict: PadWeatherVerdict;
  reasons: string[];
  updatedAt: string;
}

export interface BoosterSummary {
  serial: string;
  vehicleType: 'Falcon 9' | 'Falcon Heavy' | 'Super Heavy';
  maxFlight: number;
  lastMission?: string;
  lastLaunchAt?: string;
  lastLandingZone?: string;
  lastLandingType?: string;
  lastLandingSuccess?: boolean | null;
  upcomingMission?: string;
  upcomingNet?: string;
  upcomingLandingZone?: string;
}

export interface SpaceXStream {
  title: string;
  url: string;
  videoId?: string;
}

export interface StarshipVehicle {
  serial: string;
  kind: 'Booster' | 'Ship';
  status: string;
  flights?: number;
  details?: string;
}

export interface SpaceXNotice {
  title: string;
  from?: string;
  to?: string;
  status?: string;
  kind: 'closure' | 'notice';
}

export interface SpaceXStats {
  launchesLast30d: number;
  avgDaysBetweenLaunches?: number;
  recentLandingSuccesses: number;
  recentLandingAttempts: number;
  recentLandingSuccessRatePct?: number;
  fleetHighFlightSerial?: string;
  fleetHighFlightCount?: number;
  landingZoneCounts: Record<string, number>;
}

export interface SpaceXDashboard {
  upcoming: Launch[];
  recent: Launch[];
  boosters: BoosterSummary[];
  padsWeather: SpaceXPadWeather[];
  stats: SpaceXStats;
  starship: {
    upcoming: Launch[];
    previous: Launch[];
    vehicles: StarshipVehicle[];
    streams: SpaceXStream[];
    notices: SpaceXNotice[];
  };
  fetchedAt: string;
}

export interface StarlinkSwarm {
  totalInCatalog: number;
  sample: TLE[];
  fetchedAt: string;
}

// ---------- NASA Deep Space Network (DSN Now) ----------
export type DsnComplexId = 'gdscc' | 'mdscc' | 'cdscc';

export interface DsnSignal {
  direction: 'down' | 'up';
  active: boolean;
  signalType: string;
  dataRateBps?: number;
  frequencyHz?: number;
  powerDbm?: number;
  band?: string;
  spacecraft: string;
}

export interface DsnTarget {
  id: string;
  code: string;
  name: string;
  /** Round-trip light time in seconds */
  rtltSec?: number;
  /** Downlink range in kilometers */
  downlegRangeKm?: number;
  /** Uplink range in kilometers */
  uplegRangeKm?: number;
}

export interface DsnDish {
  name: string;
  complex: DsnComplexId;
  azimuthDeg: number;
  elevationDeg: number;
  windSpeedKph?: number;
  isMspa: boolean;
  isArray: boolean;
  isDdors: boolean;
  activity?: string;
  targets: DsnTarget[];
  signals: DsnSignal[];
}

export interface DsnStation {
  id: DsnComplexId;
  name: string;
  friendlyName: string;
  location: string;
  lat: number;
  lon: number;
  timeUtcMs: number;
  dishes: DsnDish[];
}

export interface DsnSnapshot {
  stations: DsnStation[];
  activeLinks: number;
  activeSpacecraft: string[];
  timestampMs: number;
  fetchedAt: string;
}

// ---------- NOAA SWPC OVATION Live Aurora Oval ----------
export interface AuroraPoint {
  lat: number;
  lon: number;
  /** Aurora viewing probability 0..100 */
  probability: number;
}

export interface AuroraOvalSnapshot {
  observationTime: string;
  forecastTime: string;
  maxProbability: number;
  points: AuroraPoint[];
  fetchedAt: string;
}

export type SdoChannel = 'aia171' | 'aia304' | 'aia193' | 'hmi';

// ---------- System Status ----------
export interface SystemStatus {
  ok: boolean;
  ts: string;
  uptimeSec: number;
  features: {
    openWeather: boolean;
    windy: boolean;
    telegramBot: boolean;
  };
}

// ---------- Generic envelope for API responses ----------
export interface ApiOk<T> {
  ok: true;
  data: T;
  status: FeedStatus;
  /** Set when data is older than this many ms; clients can show staleness. */
  ageMs?: number;
}

export interface ApiErr {
  ok: false;
  error: string;
  code?: string;
  /** Optional last-good payload if the server cached one. */
  lastGood?: unknown;
}

export type ApiResult<T> = ApiOk<T> | ApiErr;
