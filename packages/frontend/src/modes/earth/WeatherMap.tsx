/**
 * Interactive Earth Command Map:
 *   - Default mode ("Radar & Hazards"): Native MapLibre GL JS with CARTO Dark Matter /
 *     ESRI Satellite basemaps, LIVE animated RainViewer precipitation radar (play/pause/scrub),
 *     LIVE USGS earthquakes plotted as magnitude-scaled rings, LIVE NASA EONET natural events,
 *     click-anywhere live weather & AQI inspection, and native mobile cooperativeGestures
 *     (1-finger scrolls page, 2-finger pans/zooms map).
 *   - Secondary mode ("ECMWF Flow"): Embedded Windy wind/pressure/wave streamlines when
 *     synoptic wind flow is needed.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import type { AirspaceSnapshot, EarthHazards, Forecast, RadarMeta } from '@horizon/shared';
import { apiGet } from '../../lib/api.js';
import { useLocation } from '../../context/LocationContext.js';
import { useGlobeStore } from '../../lib/globeStore.js';
import { StatusBadge } from '../../components/common/StatusBadge.js';
import { formatShortUtcAndBangkok } from '../../lib/time.js';
import { getWeatherName } from './LocalForecast.js';
import { solarTerminatorGeoJson, TECTONIC_PLATES_GEOJSON } from '../../lib/earthGeo.js';
import { soundscape } from '../../lib/soundscape.js';

type MapEngine = 'native' | 'windy';
type Basemap = 'dark' | 'satellite';
type WindyOverlay = 'wind' | 'rain' | 'temp' | 'pressure' | 'waves';

interface InspectedPoint {
  lat: number;
  lon: number;
  title?: string;
  subtitle?: string;
  forecast?: Forecast;
  loading?: boolean;
}

const DARK_TILES = [
  'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}',
];
const LABELS_TILES = [
  'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}',
];
const SAT_TILES = [
  'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
];

export function WeatherMap(): JSX.Element {
  const { location } = useLocation();
  const pin = useGlobeStore((s) => s.pin);
  const setPin = useGlobeStore((s) => s.setPin);
  const lat = pin?.lat ?? location.lat;
  const lon = pin?.lon ?? location.lon;

  const [engine, setEngine] = useState<MapEngine>('native');
  const [basemap, setBasemap] = useState<Basemap>('dark');
  const [showRadar, setShowRadar] = useState(true);
  const [showFlights, setShowFlights] = useState(true);
  const [showQuakes, setShowQuakes] = useState(true);
  const [showEvents, setShowEvents] = useState(true);
  const [showTerminator, setShowTerminator] = useState(true);
  const [showPlates, setShowPlates] = useState(true);
  const [mapFullscreen, setMapFullscreen] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [frameIdx, setFrameIdx] = useState(0);
  const [windyOverlay, setWindyOverlay] = useState<WindyOverlay>('wind');
  const [inspected, setInspected] = useState<InspectedPoint | null>(null);
  const reducedMotion = useGlobeStore((s) => s.reducedMotion);

  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const mapLoadedRef = useRef(false);

  const { data: radar } = useQuery<RadarMeta>({
    queryKey: ['radar', 'meta'],
    queryFn: () => apiGet<RadarMeta>('/radar/meta'),
    staleTime: 2 * 60_000,
    refetchInterval: 3 * 60_000,
  });

  const { data: hazards } = useQuery<EarthHazards>({
    queryKey: ['hazards'],
    queryFn: () => apiGet<EarthHazards>('/hazards'),
    staleTime: 2 * 60_000,
    refetchInterval: 2 * 60_000,
  });

  const { data: airspace } = useQuery<AirspaceSnapshot>({
    queryKey: ['airspace-map', lat.toFixed(2), lon.toFixed(2)],
    queryFn: () =>
      apiGet<AirspaceSnapshot>(`/airspace?lat=${lat.toFixed(4)}&lon=${lon.toFixed(4)}&radiusNm=150`),
    enabled: showFlights && engine === 'native',
    staleTime: 10_000,
    refetchInterval: 15_000,
  });

  const radarFrames = useMemo(
    () => (radar ? [...radar.past, ...radar.nowcast] : []),
    [radar],
  );

  // Default to latest live radar frame when frames load.
  useEffect(() => {
    if (radarFrames.length > 0) {
      setFrameIdx(radarFrames.length - 1);
    }
  }, [radarFrames.length]);

  // Radar playback animation loop.
  useEffect(() => {
    if (!playing || radarFrames.length < 2) return;
    const id = window.setInterval(() => {
      setFrameIdx((prev) => (prev + 1) % radarFrames.length);
    }, 750);
    return () => window.clearInterval(id);
  }, [playing, radarFrames.length]);

  // Boot MapLibre GL JS when in native mode.
  useEffect(() => {
    if (engine !== 'native' || !mapContainerRef.current) return;
    if (mapRef.current) return;

    const map = new maplibregl.Map({
      container: mapContainerRef.current,
      center: [lon, lat],
      zoom: 4.5,
      cooperativeGestures: true,
      attributionControl: false,
      style: {
        version: 8,
        sources: {
          basemap: {
            type: 'raster',
            tiles: DARK_TILES,
            tileSize: 256,
            attribution: '© Esri',
          },
          labels: {
            type: 'raster',
            tiles: LABELS_TILES,
            tileSize: 256,
          },
          quakes: {
            type: 'geojson',
            data: { type: 'FeatureCollection', features: [] },
          },
          events: {
            type: 'geojson',
            data: { type: 'FeatureCollection', features: [] },
          },
          flights: {
            type: 'geojson',
            data: { type: 'FeatureCollection', features: [] },
          },
          'night-poly': {
            type: 'geojson',
            data: solarTerminatorGeoJson(new Date()).night as unknown as GeoJSON.FeatureCollection,
          },
          'terminator-line': {
            type: 'geojson',
            data: solarTerminatorGeoJson(new Date()).line as unknown as GeoJSON.FeatureCollection,
          },
          'tectonic-plates': {
            type: 'geojson',
            data: TECTONIC_PLATES_GEOJSON as unknown as GeoJSON.FeatureCollection,
          },
        },
        layers: [
          { id: 'basemap-layer', type: 'raster', source: 'basemap' },
          { id: 'labels-layer', type: 'raster', source: 'labels', paint: { 'raster-opacity': 0.9 } },
          {
            id: 'night-fill',
            type: 'fill',
            source: 'night-poly',
            paint: { 'fill-color': '#020617', 'fill-opacity': 0.42 },
          },
          {
            id: 'terminator-glow',
            type: 'line',
            source: 'terminator-line',
            paint: { 'line-color': '#f59e0b', 'line-width': 1.8, 'line-opacity': 0.72 },
          },
          {
            id: 'plates-line',
            type: 'line',
            source: 'tectonic-plates',
            paint: {
              'line-color': '#f97316',
              'line-width': 1.2,
              'line-opacity': 0.55,
              'line-dasharray': [3, 2],
            },
          },
          {
            id: 'quakes-shockwave',
            type: 'circle',
            source: 'quakes',
            filter: ['>=', ['get', 'mag'], 4.5],
            paint: {
              'circle-radius': 18,
              'circle-color': 'rgba(0,0,0,0)',
              'circle-stroke-color': '#f59e0b',
              'circle-stroke-width': 1.5,
              'circle-stroke-opacity': 0.55,
            },
          },
          {
            id: 'quakes-glow',
            type: 'circle',
            source: 'quakes',
            paint: {
              'circle-radius': ['interpolate', ['linear'], ['get', 'mag'], 2.5, 6, 5, 13, 7, 24],
              'circle-color': [
                'interpolate',
                ['linear'],
                ['get', 'mag'],
                2.5, '#38bdf8',
                4.5, '#f59e0b',
                6.0, '#ef4444',
              ],
              'circle-opacity': 0.28,
            },
          },
          {
            id: 'quakes-core',
            type: 'circle',
            source: 'quakes',
            paint: {
              'circle-radius': ['interpolate', ['linear'], ['get', 'mag'], 2.5, 3, 5, 6, 7, 11],
              'circle-color': [
                'interpolate',
                ['linear'],
                ['get', 'mag'],
                2.5, '#38bdf8',
                4.5, '#f59e0b',
                6.0, '#ef4444',
              ],
              'circle-stroke-color': '#ffffff',
              'circle-stroke-width': 1,
            },
          },
          {
            id: 'events-core',
            type: 'circle',
            source: 'events',
            paint: {
              'circle-radius': 6,
              'circle-color': '#fb923c',
              'circle-stroke-color': '#fef3c7',
              'circle-stroke-width': 1.5,
            },
          },
          {
            id: 'flights-core',
            type: 'circle',
            source: 'flights',
            paint: {
              'circle-radius': 4.5,
              'circle-color': '#34d399',
              'circle-stroke-color': '#ecfdf5',
              'circle-stroke-width': 1.2,
            },
          },
        ],
      },
    });

    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');

    map.on('load', () => {
      mapLoadedRef.current = true;
    });

    map.on('click', (e) => {
      const features = map.queryRenderedFeatures(e.point, {
        layers: ['flights-core', 'quakes-core', 'events-core'],
      });
      const hit = features[0];
      if (hit?.layer.id === 'flights-core' && hit.properties) {
        const p = hit.properties as { callsign?: string; type?: string; alt?: number; gs?: number; track?: number };
        soundscape.playRadarPing();
        setInspected({
          lat: e.lngLat.lat,
          lon: e.lngLat.lng,
          title: `✈ ${p.callsign ?? 'Aircraft'}${p.type ? ` (${p.type})` : ''}`,
          subtitle: `Alt ${Number(p.alt ?? 0).toLocaleString()} ft · ${Number(p.gs ?? 0)} kts · Hdg ${Number(p.track ?? 0)}°`,
        });
        return;
      }
      if (hit?.layer.id === 'quakes-core' && hit.properties) {
        const p = hit.properties as { place?: string; mag?: number; depth?: number; time?: string };
        soundscape.playSeismicChime(Number(p.mag ?? 4.5));
        setInspected({
          lat: e.lngLat.lat,
          lon: e.lngLat.lng,
          title: `M${Number(p.mag ?? 0).toFixed(1)} Earthquake`,
          subtitle: `${p.place ?? ''} · Depth ${Number(p.depth ?? 0).toFixed(0)} km`,
        });
        return;
      }
      if (hit?.layer.id === 'events-core' && hit.properties) {
        const p = hit.properties as { title?: string; category?: string };
        setInspected({
          lat: e.lngLat.lat,
          lon: e.lngLat.lng,
          title: p.title ?? 'Natural Event',
          subtitle: p.category ?? 'NASA EONET',
        });
        return;
      }

      const clickLat = e.lngLat.lat;
      const clickLon = e.lngLat.lng;
      setInspected({ lat: clickLat, lon: clickLon, loading: true });
      apiGet<Forecast>(`/forecast?lat=${clickLat.toFixed(4)}&lon=${clickLon.toFixed(4)}`)
        .then((fc) => {
          setInspected({ lat: clickLat, lon: clickLon, forecast: fc, loading: false });
        })
        .catch(() => {
          setInspected({
            lat: clickLat,
            lon: clickLon,
            title: `${clickLat.toFixed(2)}°, ${clickLon.toFixed(2)}°`,
            subtitle: 'Weather lookup unavailable',
            loading: false,
          });
        });
    });

    mapRef.current = map;

    return () => {
      mapLoadedRef.current = false;
      map.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine]);

  // Smoothly fly when observer or pin changes.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || engine !== 'native') return;
    map.flyTo({ center: [lon, lat], zoom: Math.max(map.getZoom(), 4.8), duration: 900 });
  }, [lat, lon, engine]);

  // Swap basemap tiles (Dark Matter vs ESRI Satellite).
  useEffect(() => {
    const map = mapRef.current;
    if (!map || engine !== 'native') return;
    const apply = (): void => {
      const src = map.getSource('basemap') as maplibregl.RasterTileSource | undefined;
      if (src && typeof src.setTiles === 'function') {
        src.setTiles(basemap === 'dark' ? DARK_TILES : SAT_TILES);
      }
    };
    if (map.isStyleLoaded()) apply();
    else map.once('load', apply);
  }, [basemap, engine]);

  // Sync USGS Earthquakes & NASA EONET GeoJSON layers.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || engine !== 'native' || !hazards) return;
    const apply = (): void => {
      const qSrc = map.getSource('quakes') as maplibregl.GeoJSONSource | undefined;
      if (qSrc) {
        qSrc.setData({
          type: 'FeatureCollection',
          features: showQuakes
            ? hazards.earthquakes.map((q) => ({
                type: 'Feature',
                geometry: { type: 'Point', coordinates: [q.lon, q.lat] },
                properties: { id: q.id, mag: q.magnitude, place: q.place, depth: q.depthKm, time: q.time },
              }))
            : [],
        });
      }
      const eSrc = map.getSource('events') as maplibregl.GeoJSONSource | undefined;
      if (eSrc) {
        eSrc.setData({
          type: 'FeatureCollection',
          features: showEvents
            ? hazards.events.map((ev) => ({
                type: 'Feature',
                geometry: { type: 'Point', coordinates: [ev.lon, ev.lat] },
                properties: { id: ev.id, title: ev.title, category: ev.category },
              }))
            : [],
        });
      }
    };
    if (map.isStyleLoaded()) apply();
    else map.once('load', apply);
  }, [hazards, showQuakes, showEvents, engine]);

  // Sync live ADS-B aircraft layer on the Earth Command Map.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || engine !== 'native') return;
    const apply = (): void => {
      const fSrc = map.getSource('flights') as maplibregl.GeoJSONSource | undefined;
      if (!fSrc) return;
      fSrc.setData({
        type: 'FeatureCollection',
        features:
          showFlights && airspace
            ? airspace.aircraft.map((ac) => ({
                type: 'Feature',
                geometry: { type: 'Point', coordinates: [ac.lon, ac.lat] },
                properties: {
                  hex: ac.hex,
                  callsign: ac.callsign,
                  type: ac.aircraftType ?? '',
                  alt: ac.altitudeFt,
                  gs: ac.groundSpeedKts,
                  track: ac.trackDeg,
                },
              }))
            : [],
      });
    };
    if (map.isStyleLoaded()) apply();
    else map.once('load', apply);
  }, [airspace, showFlights, engine]);

  // Sync Solar Terminator & Tectonic Plates visibility + 60s terminator refresh.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || engine !== 'native') return;
    const apply = (): void => {
      if (map.getLayer('night-fill')) {
        map.setLayoutProperty('night-fill', 'visibility', showTerminator ? 'visible' : 'none');
      }
      if (map.getLayer('terminator-glow')) {
        map.setLayoutProperty('terminator-glow', 'visibility', showTerminator ? 'visible' : 'none');
      }
      if (map.getLayer('plates-line')) {
        map.setLayoutProperty('plates-line', 'visibility', showPlates ? 'visible' : 'none');
      }
      if (showTerminator) {
        const term = solarTerminatorGeoJson(new Date());
        const nSrc = map.getSource('night-poly') as maplibregl.GeoJSONSource | undefined;
        const lSrc = map.getSource('terminator-line') as maplibregl.GeoJSONSource | undefined;
        nSrc?.setData(term.night as unknown as GeoJSON.FeatureCollection);
        lSrc?.setData(term.line as unknown as GeoJSON.FeatureCollection);
      }
    };
    if (mapLoadedRef.current) apply();
    else map.once('load', apply);
    const id = window.setInterval(() => {
      if (mapLoadedRef.current && showTerminator) apply();
    }, 60_000);
    return () => window.clearInterval(id);
  }, [showTerminator, showPlates, engine]);

  // Smooth expanding seismic shockwave animation on M4.5+ quakes.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || engine !== 'native' || reducedMotion || !showQuakes) return;
    let step = 0;
    const id = window.setInterval(() => {
      if (!mapLoadedRef.current || !map.getLayer('quakes-shockwave')) return;
      step = (step + 1) % 24;
      const frac = step / 24;
      map.setPaintProperty('quakes-shockwave', 'circle-radius', 8 + frac * 28);
      map.setPaintProperty('quakes-shockwave', 'circle-stroke-opacity', Math.max(0.05, 0.72 * (1 - frac)));
    }, 90);
    return () => window.clearInterval(id);
  }, [engine, reducedMotion, showQuakes]);

  // Resize MapLibre smoothly when toggling fullscreen theater & Escape exits.
  useEffect(() => {
    const map = mapRef.current;
    const resizeTimer = map ? window.setTimeout(() => map.resize(), 60) : null;
    const onKey = (e: KeyboardEvent): void => {
      if (mapFullscreen && e.key === 'Escape') setMapFullscreen(false);
    };
    if (mapFullscreen) window.addEventListener('keydown', onKey);
    return () => {
      if (resizeTimer !== null) window.clearTimeout(resizeTimer);
      if (mapFullscreen) window.removeEventListener('keydown', onKey);
    };
  }, [mapFullscreen]);

  // Sync RainViewer animated precipitation radar raster tile layer.
  const activeFrame = radarFrames[frameIdx];
  useEffect(() => {
    const map = mapRef.current;
    if (!map || engine !== 'native') return;
    const apply = (): void => {
      if (map.getLayer('radar-layer')) map.removeLayer('radar-layer');
      if (map.getSource('radar-src')) map.removeSource('radar-src');
      if (!showRadar || !radar || !activeFrame) return;

      const tileUrl = `${radar.host}${activeFrame.path}/256/{z}/{x}/{y}/2/1_1.png`;
      map.addSource('radar-src', {
        type: 'raster',
        tiles: [tileUrl],
        tileSize: 256,
        maxzoom: 7,
      });
      map.addLayer(
        {
          id: 'radar-layer',
          type: 'raster',
          source: 'radar-src',
          paint: { 'raster-opacity': 0.65, 'raster-fade-duration': 0 },
        },
        'quakes-glow',
      );
    };
    if (map.isStyleLoaded()) apply();
    else map.once('load', apply);
  }, [radar, activeFrame, showRadar, engine]);

  const windySrc = useMemo(() => {
    const params = new URLSearchParams({
      type: 'map',
      location: 'coordinates',
      metricRain: 'mm',
      metricTemp: '°C',
      metricWind: 'km/h',
      zoom: '5',
      overlay: windyOverlay,
      product: 'ecmwf',
      level: 'surface',
      lat: lat.toFixed(4),
      lon: lon.toFixed(4),
    });
    return `https://embed.windy.com/embed.html?${params.toString()}`;
  }, [lat, lon, windyOverlay]);

  const frameTime = activeFrame ? formatShortUtcAndBangkok(activeFrame.time * 1000) : null;

  return (
    <section
      className={
        mapFullscreen
          ? 'fixed inset-0 z-50 flex flex-col bg-[#040710] p-3 sm:p-4'
          : 'hud-panel flex flex-col rounded-xl p-3.5 sm:p-4'
      }
    >
      <header className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="font-mono text-xs font-semibold uppercase tracking-widest text-slate-100">
            Earth Command Map
          </h2>
          <div className="flex rounded-md border border-mission-edge bg-mission-bg/80 p-0.5 font-mono text-[10px]">
            <button
              type="button"
              onClick={() => setEngine('native')}
              aria-pressed={engine === 'native'}
              className={`rounded px-2 py-0.5 ${
                engine === 'native'
                  ? 'bg-mission-accent/20 text-mission-accent'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Radar &amp; Hazards
            </button>
            <button
              type="button"
              onClick={() => setEngine('windy')}
              aria-pressed={engine === 'windy'}
              className={`rounded px-2 py-0.5 ${
                engine === 'windy'
                  ? 'bg-mission-accent/20 text-mission-accent'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Windy Wind Flow
            </button>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setMapFullscreen((v) => !v)}
            className="rounded border border-mission-accent/50 bg-mission-accent/10 px-2 py-0.5 font-mono text-[10px] uppercase text-mission-accent hover:bg-mission-accent/20"
          >
            {mapFullscreen ? '✕ Exit Theater' : '⛶ Theater'}
          </button>
          <StatusBadge status="REALTIME" />
        </div>
      </header>

      {engine === 'native' ? (
        <>
          {/* Layer toggles */}
          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1.5 font-mono text-[10px]">
              <button
                type="button"
                onClick={() => setShowRadar((v) => !v)}
                aria-pressed={showRadar}
                className={`rounded-full border px-2.5 py-0.5 ${
                  showRadar
                    ? 'border-sky-400/70 bg-sky-500/15 text-sky-300'
                    : 'border-mission-edge text-slate-400'
                }`}
              >
                🌧 Rain Radar
              </button>
              <button
                type="button"
                onClick={() => setShowFlights((v) => !v)}
                aria-pressed={showFlights}
                className={`rounded-full border px-2.5 py-0.5 ${
                  showFlights
                    ? 'border-emerald-400/70 bg-emerald-500/15 text-emerald-300'
                    : 'border-mission-edge text-slate-400'
                }`}
              >
                ✈ Flights ({airspace?.total ?? 0})
              </button>
              <button
                type="button"
                onClick={() => setShowQuakes((v) => !v)}
                aria-pressed={showQuakes}
                className={`rounded-full border px-2.5 py-0.5 ${
                  showQuakes
                    ? 'border-amber-400/70 bg-amber-500/15 text-amber-300'
                    : 'border-mission-edge text-slate-400'
                }`}
              >
                ◉ Quakes ({hazards?.earthquakes.length ?? 0})
              </button>
              <button
                type="button"
                onClick={() => setShowEvents((v) => !v)}
                aria-pressed={showEvents}
                className={`rounded-full border px-2.5 py-0.5 ${
                  showEvents
                    ? 'border-orange-400/70 bg-orange-500/15 text-orange-300'
                    : 'border-mission-edge text-slate-400'
                }`}
              >
                🔥 EONET ({hazards?.events.length ?? 0})
              </button>
              <button
                type="button"
                onClick={() => setShowTerminator((v) => !v)}
                aria-pressed={showTerminator}
                className={`rounded-full border px-2.5 py-0.5 ${
                  showTerminator
                    ? 'border-indigo-400/70 bg-indigo-500/15 text-indigo-300'
                    : 'border-mission-edge text-slate-400'
                }`}
              >
                ☾ Day/Night
              </button>
              <button
                type="button"
                onClick={() => setShowPlates((v) => !v)}
                aria-pressed={showPlates}
                className={`rounded-full border px-2.5 py-0.5 ${
                  showPlates
                    ? 'border-rose-400/70 bg-rose-500/15 text-rose-300'
                    : 'border-mission-edge text-slate-400'
                }`}
              >
                ⚡ Plates
              </button>
            </div>
            <div className="flex gap-1 font-mono text-[10px]">
              <button
                type="button"
                onClick={() => setBasemap('dark')}
                className={`rounded border px-2 py-0.5 ${
                  basemap === 'dark'
                    ? 'border-mission-accent bg-mission-accent/15 text-mission-accent'
                    : 'border-mission-edge text-slate-400'
                }`}
              >
                Dark
              </button>
              <button
                type="button"
                onClick={() => setBasemap('satellite')}
                className={`rounded border px-2 py-0.5 ${
                  basemap === 'satellite'
                    ? 'border-mission-accent bg-mission-accent/15 text-mission-accent'
                    : 'border-mission-edge text-slate-400'
                }`}
              >
                Satellite
              </button>
            </div>
          </div>

          <div
            className={`relative overflow-hidden rounded-lg border border-mission-edge bg-black ${
              mapFullscreen ? 'flex-1' : ''
            }`}
          >
            <div
              ref={mapContainerRef}
              className={mapFullscreen ? 'h-full min-h-[420px] w-full' : 'h-[320px] w-full sm:h-[430px]'}
            />

            {/* Click-to-inspect overlay card */}
            {inspected ? (
              <div className="absolute bottom-3 left-3 right-3 z-10 max-w-sm rounded-lg border border-mission-edge bg-mission-panel/95 p-3 font-mono text-xs shadow-2xl backdrop-blur sm:right-auto">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    {inspected.loading ? (
                      <div className="text-slate-300">Loading weather telemetry…</div>
                    ) : inspected.forecast ? (
                      <>
                        <div className="font-semibold text-slate-100">
                          {getWeatherName(inspected.forecast.current.weatherCode).icon}{' '}
                          {inspected.forecast.current.temperatureC.toFixed(1)}°C ·{' '}
                          {getWeatherName(inspected.forecast.current.weatherCode).name}
                        </div>
                        <div className="mt-0.5 text-[10px] text-slate-400">
                          Wind {inspected.forecast.current.windKph.toFixed(0)} km/h
                          {inspected.forecast.current.humidityPct !== undefined
                            ? ` · RH ${inspected.forecast.current.humidityPct}%`
                            : ''}
                          {inspected.forecast.airQuality
                            ? ` · AQI ${inspected.forecast.airQuality.usAqi}`
                            : ''}
                        </div>
                      </>
                    ) : (
                      <>
                        <div className="font-semibold text-amber-300">{inspected.title}</div>
                        {inspected.subtitle ? (
                          <div className="mt-0.5 text-[10px] text-slate-400">{inspected.subtitle}</div>
                        ) : null}
                      </>
                    )}
                    <div className="mt-1 text-[9px] text-slate-500">
                      {inspected.lat.toFixed(3)}°, {inspected.lon.toFixed(3)}°
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setInspected(null)}
                    className="rounded px-1.5 py-0.5 text-slate-400 hover:bg-mission-edge"
                  >
                    ✕
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setPin({
                      lat: inspected.lat,
                      lon: inspected.lon,
                      ...(inspected.title && { label: inspected.title }),
                    });
                    setInspected(null);
                  }}
                  className="mt-2 rounded border border-mission-accent/60 bg-mission-accent/15 px-2 py-0.5 text-[10px] text-mission-accent hover:bg-mission-accent/25"
                >
                  ◎ Pin for Forecast &amp; Satellite Disk
                </button>
              </div>
            ) : null}
          </div>

          {/* Animated RainViewer timeline scrubber */}
          {showRadar && radarFrames.length > 0 ? (
            <div className="mt-2.5 flex flex-wrap items-center gap-2 rounded-lg border border-mission-edge bg-mission-bg/60 px-3 py-2 font-mono text-[10px] text-slate-300">
              <button
                type="button"
                onClick={() => setPlaying((p) => !p)}
                className="rounded border border-mission-accent/60 bg-mission-accent/15 px-2.5 py-1 text-[10px] font-semibold text-mission-accent hover:bg-mission-accent/25"
              >
                {playing ? '❚❚ Pause' : '▶ Animate Radar'}
              </button>
              <input
                type="range"
                min={0}
                max={Math.max(0, radarFrames.length - 1)}
                value={frameIdx}
                onChange={(e) => {
                  setPlaying(false);
                  setFrameIdx(Number(e.target.value));
                }}
                aria-label="Radar time frame"
                className="min-w-[120px] flex-1"
              />
              {frameTime ? (
                <span className="text-slate-400">
                  {frameTime.utc} · <strong className="text-slate-200">{frameTime.bangkok}</strong>
                </span>
              ) : null}
            </div>
          ) : null}

          <div className="mt-1.5 flex flex-wrap justify-between gap-1 font-mono text-[10px] text-slate-500">
            <span>Tap anywhere on map for instant weather &amp; AQI · click rings for quake/event telemetry</span>
            <span>RainViewer · USGS · NASA EONET</span>
          </div>
        </>
      ) : (
        <>
          <div className="mb-2 flex flex-wrap gap-1 font-mono text-[10px]">
            {(
              [
                ['wind', 'Wind Flow'],
                ['rain', 'Rain & Thunder'],
                ['temp', 'Temperature'],
                ['pressure', 'Isobars'],
                ['waves', 'Ocean Waves'],
              ] as Array<[WindyOverlay, string]>
            ).map(([id, lbl]) => (
              <button
                key={id}
                type="button"
                onClick={() => setWindyOverlay(id)}
                className={`rounded-full border px-2.5 py-0.5 ${
                  windyOverlay === id
                    ? 'border-mission-accent bg-mission-accent/15 text-mission-accent'
                    : 'border-mission-edge text-slate-400'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>
          <div className="overflow-hidden rounded-lg border border-mission-edge">
            <iframe
              key={windySrc}
              src={windySrc}
              title="Windy ECMWF flow map"
              className="block h-[340px] w-full border-0 sm:h-[430px]"
              loading="lazy"
              referrerPolicy="no-referrer"
            />
          </div>
        </>
      )}
    </section>
  );
}
