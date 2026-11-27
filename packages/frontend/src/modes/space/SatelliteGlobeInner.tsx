/**
 * Cesium-using subtree for SPACE mode hero globe.
 *
 * Key architecture & performance choices:
 *   - Imagery from OpenStreetMap (no Cesium Ion token required).
 *   - Parallel TLE loading via Promise.allSettled with user feedback on invalid NORAD ids.
 *   - Position updates at 2 Hz (0.5 Hz in reduced-motion mode), while expensive
 *     orbital ground tracks only recompute every 20s or on time-warp change.
 *   - Real horizon visibility footprints (Cesium ellipses), upcoming launch pad
 *     markers with fly-to support, camera follow/lock mode, orbital time-warp
 *     scrubber (-2h to +6h) synced with Cesium's solar terminator clock, and
 *     bisected visible-pass predictions in both UTC and Asia/Bangkok.
 *   - JWST remains an honest fixed marker at L2 (never SGP4-propagated).
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Cartesian2,
  Cartesian3,
  Color,
  DistanceDisplayCondition,
  Ellipsoid,
  ImageryLayer,
  Ion,
  JulianDate,
  OpenStreetMapImageryProvider,
  PointPrimitiveCollection,
  PolylineGlowMaterialProperty,
  ScreenSpaceEventHandler,
  ScreenSpaceEventType,
  UrlTemplateImageryProvider,
  Viewer,
  Math as CMath,
  type Entity,
  type PointPrimitive,
} from 'cesium';
import 'cesium/Build/Cesium/Widgets/widgets.css';
import type { SatRec } from 'satellite.js';
import type {
  AirspaceSnapshot,
  AuroraOvalSnapshot,
  DsnSnapshot,
  EarthHazards,
  Launch,
  RadarMeta,
  SatellitePass,
  StarlinkSwarm,
  TLE,
} from '@horizon/shared';
import { apiGet } from '../../lib/api.js';
import { useLocation } from '../../context/LocationContext.js';
import { FeedFallback } from '../../components/common/FeedFallback.js';
import {
  bearingBetween,
  compassDir,
  footprintRadiusKm,
  groundTrack,
  lookAnglesFrom,
  nextPasses,
  orbitalPeriodMin,
  propagateAt,
  satSunStatus,
  satVelocityKms,
  tleToSatrec,
  type SatSunStatus,
} from '../../lib/orbits.js';
import { formatShortUtcAndBangkok, formatUtcAndBangkok } from '../../lib/time.js';
import { useGlobeStore, type LiveSatTelemetry, type SatGroupId } from '../../lib/globeStore.js';
import { SAT_GROUPS, presetByCatnr, type SatPreset } from '../../lib/satCatalog.js';

const JWST_MARKER = { lat: 0, lon: -160 };

if (typeof window !== 'undefined') {
  Ion.defaultAccessToken = '';
}

async function fetchTle(catnr: number): Promise<TLE> {
  return apiGet<TLE>(`/tle/${catnr}`);
}

interface SatEntities {
  sat: Entity;
  track: Entity;
  footprint: Entity;
  color: Color;
}

const NIGHT_LIGHTS_URL =
  'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_CityLights_2012/default/GoogleMapsCompatible_Level8/{z}/{y}/{x}.jpg';
const SUN_TICK_MS = 10_000;

const AURORA_GREEN = Color.fromCssColorString('#22c55e');
const AURORA_CYAN = Color.fromCssColorString('#2dd4bf');
const AURORA_VIOLET = Color.fromCssColorString('#a855f7');
const QUAKE_AMBER = Color.fromCssColorString('#f59e0b');
const QUAKE_RED = Color.fromCssColorString('#ef4444');

function auroraColor(probability: number): Color {
  const t = Math.max(0, Math.min(1, probability / 100));
  return t < 0.5
    ? Color.lerp(AURORA_GREEN, AURORA_CYAN, t * 2, new Color())
    : Color.lerp(AURORA_CYAN, AURORA_VIOLET, (t - 0.5) * 2, new Color());
}

/** Remove the previous point collection (if any) and optionally build a fresh one. */
function replaceCollection(
  viewer: Viewer,
  ref: { current: PointPrimitiveCollection | null },
  fill?: (col: PointPrimitiveCollection) => void,
): void {
  if (ref.current) {
    if (!ref.current.isDestroyed()) viewer.scene.primitives.remove(ref.current);
    ref.current = null;
  }
  if (!fill) return;
  const col = viewer.scene.primitives.add(new PointPrimitiveCollection()) as PointPrimitiveCollection;
  fill(col);
  ref.current = col;
}

function removeLayer(viewer: Viewer, ref: { current: ImageryLayer | null }): void {
  if (ref.current && viewer.imageryLayers.contains(ref.current)) {
    viewer.imageryLayers.remove(ref.current, true);
  }
  ref.current = null;
}

function Pill(props: {
  label: string;
  on: boolean;
  onClick: () => void;
  tone?: 'accent' | 'orange';
}): JSX.Element {
  const onCls =
    props.tone === 'orange'
      ? 'border-orange-400 bg-orange-500/15 text-orange-300'
      : 'border-mission-accent bg-mission-accent/15 text-mission-accent';
  return (
    <button
      type="button"
      onClick={props.onClick}
      aria-pressed={props.on}
      className={`rounded-full border px-2 py-0.5 font-mono text-[10px] ${
        props.on ? onCls : 'border-mission-edge text-slate-400 hover:text-slate-200'
      }`}
    >
      {props.label}
    </button>
  );
}

export function SatelliteGlobeInner(): JSX.Element {
  const { location } = useLocation();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const viewerRef = useRef<Viewer | null>(null);
  const entitiesRef = useRef<Map<number, SatEntities>>(new Map());
  const padEntitiesRef = useRef<Entity[]>([]);
  const satrecsRef = useRef<Map<number, SatRec>>(new Map());
  const presetsRef = useRef<Map<number, SatPreset>>(new Map());
  const pinEntityRef = useRef<Entity | null>(null);
  const starlinkColRef = useRef<PointPrimitiveCollection | null>(null);
  const starlinkRecsRef = useRef<Array<{ rec: SatRec; pt: PointPrimitive }>>([]);
  const auroraColRef = useRef<PointPrimitiveCollection | null>(null);
  const quakeColRef = useRef<PointPrimitiveCollection | null>(null);
  const flightColRef = useRef<PointPrimitiveCollection | null>(null);
  const nightLayerRef = useRef<ImageryLayer | null>(null);
  const radarLayerRef = useRef<ImageryLayer | null>(null);
  const dsnEntitiesRef = useRef<Entity[]>([]);
  const sunRef = useRef<{ catnr: number; at: number; status: SatSunStatus } | null>(null);

  const cameraMode = useGlobeStore((s) => s.cameraMode);
  const setCameraMode = useGlobeStore((s) => s.setCameraMode);
  const theaterMode = useGlobeStore((s) => s.theaterMode);
  const toggleTheaterMode = useGlobeStore((s) => s.toggleTheaterMode);
  const showNightLights = useGlobeStore((s) => s.showNightLights);
  const toggleNightLights = useGlobeStore((s) => s.toggleNightLights);
  const showAurora = useGlobeStore((s) => s.showAurora);
  const toggleAurora = useGlobeStore((s) => s.toggleAurora);
  const showGlobeQuakes = useGlobeStore((s) => s.showGlobeQuakes);
  const toggleGlobeQuakes = useGlobeStore((s) => s.toggleGlobeQuakes);
  const showGlobeFlights = useGlobeStore((s) => s.showGlobeFlights);
  const toggleGlobeFlights = useGlobeStore((s) => s.toggleGlobeFlights);
  const showGlobeRadar = useGlobeStore((s) => s.showGlobeRadar);
  const toggleGlobeRadar = useGlobeStore((s) => s.toggleGlobeRadar);
  const showDsnStations = useGlobeStore((s) => s.showDsnStations);
  const toggleDsnStations = useGlobeStore((s) => s.toggleDsnStations);

  const groups = useGlobeStore((s) => s.groups);
  const toggleGroup = useGlobeStore((s) => s.toggleGroup);
  const extras = useGlobeStore((s) => s.extras);
  const addExtra = useGlobeStore((s) => s.addExtra);
  const removeExtra = useGlobeStore((s) => s.removeExtra);
  const pin = useGlobeStore((s) => s.pin);
  const setPin = useGlobeStore((s) => s.setPin);
  const selectedSat = useGlobeStore((s) => s.selectedSat);
  const setSelectedSat = useGlobeStore((s) => s.setSelectedSat);
  const flyToTarget = useGlobeStore((s) => s.flyToTarget);
  const showFootprints = useGlobeStore((s) => s.showFootprints);
  const toggleFootprints = useGlobeStore((s) => s.toggleFootprints);
  const showLaunchPads = useGlobeStore((s) => s.showLaunchPads);
  const toggleLaunchPads = useGlobeStore((s) => s.toggleLaunchPads);
  const showStarlink = useGlobeStore((s) => s.showStarlink);
  const toggleStarlink = useGlobeStore((s) => s.toggleStarlink);
  const timeOffsetMin = useGlobeStore((s) => s.timeOffsetMin);
  const setTimeOffsetMin = useGlobeStore((s) => s.setTimeOffsetMin);
  const reducedMotion = useGlobeStore((s) => s.reducedMotion);
  const setIssTelemetry = useGlobeStore((s) => s.setIssTelemetry);

  const [addInput, setAddInput] = useState('');
  const [addError, setAddError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [passes, setPasses] = useState<SatellitePass[]>([]);
  const [telemetry, setTelemetry] = useState<LiveSatTelemetry | null>(null);
  const [tleVersion, setTleVersion] = useState(0);
  const [basemap, setBasemap] = useState<'satellite' | 'dark' | 'streets'>('satellite');
  const [mobileControlsOpen, setMobileControlsOpen] = useState(false);
  const [mobileGlobeInteractive, setMobileGlobeInteractive] = useState(false);

  // Refs synced with reactive state so the single RAF loop never restarts on re-renders.
  const observerRef = useRef({ lat: location.lat, lon: location.lon });
  observerRef.current = { lat: pin?.lat ?? location.lat, lon: pin?.lon ?? location.lon };
  const selectedSatRef = useRef(selectedSat);
  selectedSatRef.current = selectedSat;
  const cameraModeRef = useRef(cameraMode);
  cameraModeRef.current = cameraMode;
  const obsLat = pin?.lat ?? location.lat;
  const obsLon = pin?.lon ?? location.lon;
  const showFootprintsRef = useRef(showFootprints);
  showFootprintsRef.current = showFootprints;
  const timeOffsetRef = useRef(timeOffsetMin);
  timeOffsetRef.current = timeOffsetMin;
  const reducedMotionRef = useRef(reducedMotion);
  reducedMotionRef.current = reducedMotion;
  const forceTrackRefreshRef = useRef(true);

  const { data: launches } = useQuery<Launch[]>({
    queryKey: ['launches', 'upcoming'],
    queryFn: () => apiGet<Launch[]>('/launches/upcoming'),
    staleTime: 60_000,
  });

  const { data: starlinkSwarm, isFetching: starlinkLoading } = useQuery<StarlinkSwarm>({
    queryKey: ['starlink', 'swarm'],
    queryFn: () => apiGet<StarlinkSwarm>('/starlink/swarm'),
    enabled: showStarlink,
    staleTime: 60 * 60_000,
  });

  const { data: aurora } = useQuery<AuroraOvalSnapshot>({
    queryKey: ['aurora', 'oval'],
    queryFn: () => apiGet<AuroraOvalSnapshot>('/aurora'),
    enabled: showAurora,
    staleTime: 5 * 60_000,
  });

  const { data: hazards } = useQuery<EarthHazards>({
    queryKey: ['hazards'],
    queryFn: () => apiGet<EarthHazards>('/hazards'),
    enabled: showGlobeQuakes,
    staleTime: 5 * 60_000,
  });

  const flightLat = Math.round(obsLat * 10) / 10;
  const flightLon = Math.round(obsLon * 10) / 10;
  const { data: airspace } = useQuery<AirspaceSnapshot>({
    queryKey: ['airspace', 'globe', flightLat, flightLon],
    queryFn: () =>
      apiGet<AirspaceSnapshot>(`/airspace?lat=${flightLat}&lon=${flightLon}&radiusNm=150`),
    enabled: showGlobeFlights,
    staleTime: 10_000,
    refetchInterval: showGlobeFlights ? 15_000 : false,
  });

  const { data: radar } = useQuery<RadarMeta>({
    queryKey: ['radar', 'meta'],
    queryFn: () => apiGet<RadarMeta>('/radar/meta'),
    enabled: showGlobeRadar,
    staleTime: 5 * 60_000,
  });

  const { data: dsn } = useQuery<DsnSnapshot>({
    queryKey: ['dsn'],
    queryFn: () => apiGet<DsnSnapshot>('/dsn'),
    enabled: showDsnStations,
    staleTime: 30_000,
  });

  const activePresets = useMemo<SatPreset[]>(() => {
    const out: SatPreset[] = [];
    for (const [gid, on] of Object.entries(groups) as [SatGroupId, boolean][]) {
      if (on) out.push(...SAT_GROUPS[gid].sats);
    }
    for (const catnr of extras) {
      if (out.some((p) => p.catnr === catnr)) continue;
      out.push(
        presetByCatnr(catnr) ?? {
          catnr,
          label: `NORAD ${catnr}`,
          color: '#a78bfa',
          regime: 'LEO',
          role: 'Custom NORAD object',
        },
      );
    }
    return out;
  }, [groups, extras]);

  // Boot Cesium viewer once.
  useEffect(() => {
    if (!containerRef.current || viewerRef.current) return;
    let handler: ScreenSpaceEventHandler | null = null;
    try {
      const viewer = new Viewer(containerRef.current, {
        baseLayer: new ImageryLayer(
          new UrlTemplateImageryProvider({
            url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
            credit: 'Imagery © Esri',
          }),
          {},
        ),
        baseLayerPicker: false,
        animation: false,
        fullscreenButton: false,
        geocoder: false,
        homeButton: false,
        infoBox: false,
        navigationHelpButton: false,
        sceneModePicker: false,
        selectionIndicator: false,
        timeline: false,
        shouldAnimate: false,
      });
      viewer.scene.globe.enableLighting = true;
      if (viewer.scene.skyAtmosphere) viewer.scene.skyAtmosphere.show = true;
      viewer.scene.backgroundColor = Color.fromCssColorString('#05060a');

      // JWST fixed marker (never SGP4-propagated).
      viewer.entities.add({
        name: 'JWST (L2 marker)',
        position: Cartesian3.fromDegrees(JWST_MARKER.lon, JWST_MARKER.lat, 35_000_000),
        point: {
          pixelSize: 9,
          color: Color.fromCssColorString('#f59e0b'),
          outlineColor: Color.fromCssColorString('#fef3c7'),
          outlineWidth: 1,
        },
        label: {
          text: 'JWST · L2 (fixed)',
          font: '11px monospace',
          fillColor: Color.fromCssColorString('#f59e0b'),
          showBackground: true,
          backgroundColor: Color.fromCssColorString('#111827').withAlpha(0.85),
          pixelOffset: new Cartesian2(0, -16),
        },
      });

      // Click handler: pick satellite entity if clicked, otherwise pin Earth surface.
      handler = new ScreenSpaceEventHandler(viewer.scene.canvas);
      handler.setInputAction((click: { position: Cartesian2 }) => {
        const picked = viewer.scene.pick(click.position);
        if (picked && typeof picked === 'object' && 'id' in picked) {
          const ent = (picked as { id?: Entity }).id;
          const catnrProp = ent?.properties?.catnr?.getValue(JulianDate.now()) as number | undefined;
          if (typeof catnrProp === 'number') {
            setSelectedSat(catnrProp);
            return;
          }
        }
        const cart = viewer.camera.pickEllipsoid(click.position, Ellipsoid.WGS84);
        if (!cart) return;
        const cartographic = Ellipsoid.WGS84.cartesianToCartographic(cart);
        const lat = CMath.toDegrees(cartographic.latitude);
        const lon = CMath.toDegrees(cartographic.longitude);
        setPin({ lat, lon });
      }, ScreenSpaceEventType.LEFT_CLICK);

      viewerRef.current = viewer;
      viewer.camera.setView({
        destination: Cartesian3.fromDegrees(observerRef.current.lon, observerRef.current.lat, 18_000_000),
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'cesium init failed');
    }

    const entities = entitiesRef.current;
    const satrecs = satrecsRef.current;
    const presets = presetsRef.current;
    return () => {
      handler?.destroy();
      viewerRef.current?.destroy();
      viewerRef.current = null;
      entities.clear();
      satrecs.clear();
      presets.clear();
      padEntitiesRef.current = [];
      pinEntityRef.current = null;
      starlinkColRef.current = null;
      starlinkRecsRef.current = [];
      auroraColRef.current = null;
      quakeColRef.current = null;
      flightColRef.current = null;
      nightLayerRef.current = null;
      radarLayerRef.current = null;
      dsnEntitiesRef.current = [];
      sunRef.current = null;
    };
  }, [setPin, setSelectedSat]);

  // Live Starlink Swarm PointPrimitiveCollection (150 active Starlink shells at 60 FPS!).
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer) return;

    if (starlinkColRef.current) {
      viewer.scene.primitives.remove(starlinkColRef.current);
      starlinkColRef.current = null;
      starlinkRecsRef.current = [];
    }
    if (!showStarlink || !starlinkSwarm || starlinkSwarm.sample.length === 0) return;

    const col = viewer.scene.primitives.add(new PointPrimitiveCollection()) as PointPrimitiveCollection;
    const color = Color.fromCssColorString('#38bdf8').withAlpha(0.85);
    const outline = Color.fromCssColorString('#e0f2fe').withAlpha(0.5);
    const now = new Date(Date.now() + timeOffsetRef.current * 60_000);
    const pairs: Array<{ rec: SatRec; pt: PointPrimitive }> = [];

    for (const tle of starlinkSwarm.sample) {
      const rec = tleToSatrec(tle);
      const pos = propagateAt(rec, now);
      if (!pos) continue;
      const pt = col.add({
        position: Cartesian3.fromDegrees(pos.lon, pos.lat, pos.altKm * 1000),
        pixelSize: 3.5,
        color,
        outlineColor: outline,
        outlineWidth: 0.5,
      });
      pairs.push({ rec, pt });
    }
    starlinkColRef.current = col;
    starlinkRecsRef.current = pairs;
  }, [showStarlink, starlinkSwarm]);

  // Swap Cesium globe basemap (Satellite / Dark Tactical / OSM Streets).
  const initialBasemapDoneRef = useRef(false);
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer) return;
    if (!initialBasemapDoneRef.current) {
      initialBasemapDoneRef.current = true;
      return;
    }
    viewer.imageryLayers.removeAll();
    nightLayerRef.current = null;
    radarLayerRef.current = null;
    if (basemap === 'satellite') {
      viewer.imageryLayers.addImageryProvider(
        new UrlTemplateImageryProvider({
          url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
          credit: 'Imagery © Esri',
        }),
      );
    } else if (basemap === 'dark') {
      viewer.imageryLayers.addImageryProvider(
        new UrlTemplateImageryProvider({
          url: 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}',
          credit: '© Esri',
        }),
      );
      viewer.imageryLayers.addImageryProvider(
        new UrlTemplateImageryProvider({
          url: 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}',
          credit: '© Esri',
        }),
      );
    } else {
      viewer.imageryLayers.addImageryProvider(
        new OpenStreetMapImageryProvider({
          url: 'https://tile.openstreetmap.org/',
          credit: '© OpenStreetMap contributors',
        }),
      );
    }
  }, [basemap]);

  // NASA VIIRS Black Marble city lights: visible only on the night side of the terminator.
  // Re-applied after every basemap swap (which clears all imagery layers).
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer) return;
    removeLayer(viewer, nightLayerRef);
    if (!showNightLights) return;
    const layer = viewer.imageryLayers.addImageryProvider(
      new UrlTemplateImageryProvider({
        url: NIGHT_LIGHTS_URL,
        maximumLevel: 8,
        credit: 'NASA GIBS · VIIRS Black Marble',
      }),
    );
    layer.dayAlpha = 0.0;
    layer.nightAlpha = 1.0;
    nightLayerRef.current = layer;
  }, [showNightLights, basemap]);

  // RainViewer radar draped on the globe (latest observed frame).
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer) return;
    removeLayer(viewer, radarLayerRef);
    if (!showGlobeRadar || !radar) return;
    const latest = radar.past[radar.past.length - 1];
    if (!latest) return;
    const layer = viewer.imageryLayers.addImageryProvider(
      new UrlTemplateImageryProvider({
        url: `${radar.host}${latest.path}/256/{z}/{x}/{y}/2/1_1.png`,
        maximumLevel: 7,
        credit: 'RainViewer',
      }),
    );
    layer.alpha = 0.55;
    radarLayerRef.current = layer;
  }, [showGlobeRadar, radar, basemap]);

  // NOAA OVATION aurora oval at ~110 km altitude.
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer) return;
    if (!showAurora || !aurora) {
      replaceCollection(viewer, auroraColRef);
      return;
    }
    replaceCollection(viewer, auroraColRef, (col) => {
      for (const p of aurora.points) {
        if (p.probability < 5) continue;
        col.add({
          position: Cartesian3.fromDegrees(p.lon, p.lat, 110_000),
          pixelSize: 3 + p.probability / 25,
          color: auroraColor(p.probability).withAlpha(0.35 + 0.5 * Math.min(1, p.probability / 100)),
        });
      }
    });
  }, [showAurora, aurora]);

  // USGS M3.5+ earthquakes.
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer) return;
    if (!showGlobeQuakes || !hazards) {
      replaceCollection(viewer, quakeColRef);
      return;
    }
    replaceCollection(viewer, quakeColRef, (col) => {
      for (const q of hazards.earthquakes) {
        if (q.magnitude < 3.5) continue;
        const t = Math.max(0, Math.min(1, (q.magnitude - 3.5) / 4));
        col.add({
          position: Cartesian3.fromDegrees(q.lon, q.lat, 5_000),
          pixelSize: 3 + q.magnitude * 1.6,
          color: Color.lerp(QUAKE_AMBER, QUAKE_RED, t, new Color()).withAlpha(0.85),
          outlineColor: Color.WHITE.withAlpha(0.5),
          outlineWidth: 1,
        });
      }
    });
  }, [showGlobeQuakes, hazards]);

  // Live ADS-B aircraft at true altitude.
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer) return;
    if (!showGlobeFlights || !airspace) {
      replaceCollection(viewer, flightColRef);
      return;
    }
    replaceCollection(viewer, flightColRef, (col) => {
      const color = Color.fromCssColorString('#34d399');
      for (const a of airspace.aircraft) {
        col.add({
          position: Cartesian3.fromDegrees(a.lon, a.lat, a.onGround ? 20 : a.altitudeFt * 0.3048),
          pixelSize: 4,
          color,
          outlineColor: Color.WHITE.withAlpha(0.6),
          outlineWidth: 0.5,
        });
      }
    });
  }, [showGlobeFlights, airspace]);

  // Deep Space Network complexes as violet beacons.
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer) return;
    for (const e of dsnEntitiesRef.current) viewer.entities.remove(e);
    dsnEntitiesRef.current = [];
    if (!showDsnStations || !dsn) return;
    const violet = Color.fromCssColorString('#a855f7');
    for (const st of dsn.stations) {
      let activeCount = 0;
      for (const dish of st.dishes) {
        if (dish.signals.some((s) => s.active)) activeCount += 1;
      }
      dsnEntitiesRef.current.push(
        viewer.entities.add({
          name: `DSN ${st.friendlyName}`,
          position: Cartesian3.fromDegrees(st.lon, st.lat, 20_000),
          point: {
            pixelSize: 9,
            color: violet,
            outlineColor: Color.fromCssColorString('#e9d5ff'),
            outlineWidth: 2,
          },
          label: {
            text: `📡 ${st.friendlyName} · ${activeCount} active`,
            font: '10px monospace',
            fillColor: Color.fromCssColorString('#d8b4fe'),
            showBackground: true,
            backgroundColor: Color.fromCssColorString('#1e1033').withAlpha(0.85),
            pixelOffset: new Cartesian2(0, -16),
            distanceDisplayCondition: new DistanceDisplayCondition(0, 14_000_000),
          },
        }),
      );
    }
  }, [showDsnStations, dsn]);

  // Lock out manual camera input in Cupola POV; restore a nadir view when leaving it.
  const prevCameraModeRef = useRef(cameraMode);
  useEffect(() => {
    const viewer = viewerRef.current;
    const prev = prevCameraModeRef.current;
    prevCameraModeRef.current = cameraMode;
    if (!viewer) return;
    viewer.scene.screenSpaceCameraController.enableInputs = cameraMode !== 'cupola';
    if (prev === 'cupola' && cameraMode !== 'cupola') {
      const rec = satrecsRef.current.get(selectedSatRef.current ?? 25544);
      const pos = rec ? propagateAt(rec, new Date(Date.now() + timeOffsetRef.current * 60_000)) : null;
      viewer.camera.setView({
        destination: Cartesian3.fromDegrees(
          pos?.lon ?? observerRef.current.lon,
          pos?.lat ?? observerRef.current.lat,
          12_000_000,
        ),
        orientation: { heading: 0, pitch: -CMath.PI_OVER_TWO, roll: 0 },
      });
    }
  }, [cameraMode]);

  // Respond to external flyTo requests (e.g. "Fly to Pad" from LaunchTracker).
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || !flyToTarget) return;
    viewer.camera.flyTo({
      destination: Cartesian3.fromDegrees(
        flyToTarget.lon,
        flyToTarget.lat,
        flyToTarget.altM ?? 2_200_000,
      ),
      duration: reducedMotionRef.current ? 0.2 : 1.4,
    });
  }, [flyToTarget]);

  // Pin entity sync.
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer) return;
    if (pinEntityRef.current) {
      viewer.entities.remove(pinEntityRef.current);
      pinEntityRef.current = null;
    }
    if (!pin) return;
    pinEntityRef.current = viewer.entities.add({
      name: 'Pinned location',
      position: Cartesian3.fromDegrees(pin.lon, pin.lat, 40_000),
      point: {
        pixelSize: 10,
        color: Color.fromCssColorString('#facc15'),
        outlineColor: Color.fromCssColorString('#fef9c3'),
        outlineWidth: 2,
      },
      label: {
        text: pin.label ?? `pin · ${pin.lat.toFixed(2)}, ${pin.lon.toFixed(2)}`,
        font: '10px monospace',
        fillColor: Color.fromCssColorString('#fef9c3'),
        showBackground: true,
        backgroundColor: Color.fromCssColorString('#111827').withAlpha(0.85),
        pixelOffset: new Cartesian2(0, -16),
      },
    });
  }, [pin]);

  // Upcoming launch pad markers on the globe.
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer) return;
    for (const e of padEntitiesRef.current) {
      viewer.entities.remove(e);
    }
    padEntitiesRef.current = [];
    if (!showLaunchPads || !launches) return;

    const seenPads = new Set<string>();
    for (const l of launches) {
      const lat = l.pad.latitude;
      const lon = l.pad.longitude;
      if (typeof lat !== 'number' || typeof lon !== 'number') continue;
      const padKey = `${lat.toFixed(1)},${lon.toFixed(1)}`;
      if (seenPads.has(padKey)) continue;
      seenPads.add(padKey);
      const ent = viewer.entities.add({
        name: `Launch Pad: ${l.pad.name}`,
        position: Cartesian3.fromDegrees(lon, lat, 15_000),
        point: {
          pixelSize: 7,
          color: Color.fromCssColorString('#38bdf8'),
          outlineColor: Color.fromCssColorString('#0c4a6e'),
          outlineWidth: 2,
        },
        label: {
          text: `▲ ${l.provider.name} · ${l.pad.name}`,
          font: '9px monospace',
          fillColor: Color.fromCssColorString('#7dd3fc'),
          showBackground: true,
          backgroundColor: Color.fromCssColorString('#0a0e1a').withAlpha(0.8),
          pixelOffset: new Cartesian2(0, 13),
          distanceDisplayCondition: new DistanceDisplayCondition(0, 7_500_000),
        },
      });
      padEntitiesRef.current.push(ent);
    }
  }, [launches, showLaunchPads]);

  // Mark ground tracks dirty whenever time offset changes.
  useEffect(() => {
    forceTrackRefreshRef.current = true;
  }, [timeOffsetMin, showFootprints]);

  // Sync tracked satellites in parallel via Promise.allSettled.
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer) return;
    let cancelled = false;

    const wantedIds = new Set(activePresets.map((p) => p.catnr));
    for (const [catnr, ent] of entitiesRef.current) {
      if (!wantedIds.has(catnr)) {
        viewer.entities.remove(ent.sat);
        viewer.entities.remove(ent.track);
        viewer.entities.remove(ent.footprint);
        entitiesRef.current.delete(catnr);
        satrecsRef.current.delete(catnr);
        presetsRef.current.delete(catnr);
      }
    }

    const toFetch = activePresets.filter((s) => !entitiesRef.current.has(s.catnr));
    if (toFetch.length === 0) return;

    void Promise.allSettled(
      toFetch.map(async (sat) => {
        const tle = await fetchTle(sat.catnr);
        return { sat, tle };
      }),
    ).then((results) => {
      if (cancelled || !viewerRef.current) return;
      let loadedAny = false;
      for (const res of results) {
        if (res.status !== 'fulfilled') continue;
        const { sat, tle } = res.value;
        if (entitiesRef.current.has(sat.catnr)) continue;
        satrecsRef.current.set(sat.catnr, tleToSatrec(tle));
        presetsRef.current.set(sat.catnr, sat);
        const color = Color.fromCssColorString(sat.color);
        const satEntity = viewer.entities.add({
          name: `${sat.label} (${sat.catnr})`,
          position: Cartesian3.fromDegrees(0, 0, 400_000),
          properties: { catnr: sat.catnr },
          point: {
            pixelSize: sat.catnr === 25544 ? 9 : 7,
            color,
            outlineColor: Color.WHITE.withAlpha(0.75),
            outlineWidth: 1.5,
          },
          label: {
            text: sat.label,
            font: '10px monospace',
            fillColor: color,
            showBackground: true,
            backgroundColor: Color.fromCssColorString('#111827').withAlpha(0.85),
            pixelOffset: new Cartesian2(0, -15),
          },
        });
        const track = viewer.entities.add({
          name: `${sat.label} ground track`,
          polyline: {
            positions: [],
            width: 1.5,
            material: new PolylineGlowMaterialProperty({
              glowPower: 0.15,
              color: color.withAlpha(0.65),
            }),
          },
        });
        const footprint = viewer.entities.add({
          name: `${sat.label} footprint`,
          show: false,
          position: Cartesian3.fromDegrees(0, 0, 0),
          ellipse: {
            semiMajorAxis: 100_000,
            semiMinorAxis: 100_000,
            material: color.withAlpha(0.1),
            outline: true,
            outlineColor: color.withAlpha(0.45),
            height: 0,
          },
        });
        entitiesRef.current.set(sat.catnr, { sat: satEntity, track, footprint, color });
        loadedAny = true;
      }
      if (loadedAny) {
        forceTrackRefreshRef.current = true;
        setTleVersion((v) => v + 1);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [activePresets]);

  // Single stable animation loop: positions at 2 Hz (0.5 Hz reduced-motion), tracks every 20s.
  useEffect(() => {
    let raf = 0;
    let lastPosTick = 0;
    let lastTrackTick = 0;

    const tick = (t: number): void => {
      raf = requestAnimationFrame(tick);

      // Cupola POV runs every frame (two SGP4 calls) so the horizon sweeps smoothly.
      if (cameraModeRef.current === 'cupola') {
        const cv = viewerRef.current;
        const crec = satrecsRef.current.get(selectedSatRef.current ?? 25544);
        if (cv && crec) {
          const nowMs = Date.now() + timeOffsetRef.current * 60_000;
          const here = propagateAt(crec, new Date(nowMs));
          const ahead = propagateAt(crec, new Date(nowMs + 10_000));
          const behind = propagateAt(crec, new Date(nowMs - 2_000));
          if (here && ahead && behind) {
            const heading = CMath.toRadians(
              bearingBetween(here.lat, here.lon, ahead.lat, ahead.lon),
            );
            const dip = Math.acos(Math.min(1, 6371 / (6371 + Math.max(120, behind.altKm))));
            const pitch = -(dip + CMath.toRadians(5));
            cv.camera.setView({
              destination: Cartesian3.fromDegrees(
                behind.lon,
                behind.lat,
                behind.altKm * 1000 + 25_000,
              ),
              orientation: { heading, pitch, roll: 0 },
            });
          }
        }
      }

      const posInterval = reducedMotionRef.current ? 2000 : 500;
      if (t - lastPosTick < posInterval && !forceTrackRefreshRef.current) return;
      lastPosTick = t;

      const viewer = viewerRef.current;
      if (!viewer) return;

      const simNow = new Date(Date.now() + timeOffsetRef.current * 60_000);
      // Sync Cesium's sun/terminator lighting with the simulated time-warp instant!
      viewer.clock.currentTime = JulianDate.fromDate(simNow);

      const refreshTracks = forceTrackRefreshRef.current || t - lastTrackTick >= 20_000;
      if (refreshTracks) {
        lastTrackTick = t;
        forceTrackRefreshRef.current = false;
      }

      const obs = {
        latitudeDeg: observerRef.current.lat,
        longitudeDeg: observerRef.current.lon,
        heightKm: 0,
      };
      const sel = selectedSatRef.current;
      const footprintsOn = showFootprintsRef.current;

      for (const [catnr, ent] of entitiesRef.current) {
        const rec = satrecsRef.current.get(catnr);
        const preset = presetsRef.current.get(catnr);
        if (!rec || !preset) continue;
        const pos = propagateAt(rec, simNow);
        if (!pos) continue;

        const hideForCupola = cameraModeRef.current === 'cupola' && catnr === sel;
        ent.sat.show = !hideForCupola;
        ent.track.show = !hideForCupola;

        const cart = Cartesian3.fromDegrees(pos.lon, pos.lat, pos.altKm * 1000);
        ent.sat.position = cart as never;

        // Footprint circle: render for selected sat + space stations (avoid cluttering GEO full-hemisphere rings).
        const fpKm = footprintRadiusKm(pos.altKm);
        const showFp =
          !hideForCupola &&
          footprintsOn &&
          pos.altKm < 5000 &&
          (catnr === sel || catnr === 25544 || catnr === 48274);
        ent.footprint.show = showFp;
        if (showFp && ent.footprint.ellipse) {
          ent.footprint.position = Cartesian3.fromDegrees(pos.lon, pos.lat, 0) as never;
          const radiusM = Math.max(50_000, fpKm * 1000);
          ent.footprint.ellipse.semiMajorAxis = radiusM as never;
          ent.footprint.ellipse.semiMinorAxis = radiusM as never;
        }

        if (refreshTracks && ent.track.polyline) {
          const track = groundTrack(rec, simNow);
          ent.track.polyline.positions = Cartesian3.fromDegreesArrayHeights(
            track.flatMap((p) => [p.lon, p.lat, p.altKm * 1000]),
          ) as never;
        }

        // Update telemetry for ISS (ticker) and selected satellite (inspector HUD).
        if (catnr === 25544 || catnr === sel) {
          const vel = satVelocityKms(rec, simNow) ?? 0;
          const period = orbitalPeriodMin(rec);
          const look = lookAnglesFrom(rec, obs, simNow);
          let sun: SatSunStatus | null = null;
          if (catnr === sel) {
            const cached = sunRef.current;
            if (!cached || cached.catnr !== catnr || t - cached.at >= SUN_TICK_MS) {
              sunRef.current = { catnr, at: t, status: satSunStatus(rec, simNow) };
            }
            sun = sunRef.current?.status ?? null;
          }
          const snap: LiveSatTelemetry = {
            catnr,
            label: preset.label,
            lat: pos.lat,
            lon: pos.lon,
            altKm: pos.altKm,
            velocityKms: vel,
            periodMin: period,
            footprintKm: fpKm,
            ...(look && {
              elevationDeg: look.elevationDeg,
              azimuthDeg: look.azimuthDeg,
              rangeKm: look.rangeKm,
            }),
            ...(sun ?? {}),
          };
          if (catnr === 25544 && timeOffsetRef.current === 0) {
            setIssTelemetry(snap);
          }
          if (catnr === sel) {
            setTelemetry(snap);
            if (cameraModeRef.current === 'follow') {
              const viewAlt = Math.max(2_500_000, pos.altKm * 1000 + 3_500_000);
              viewer.camera.setView({
                destination: Cartesian3.fromDegrees(pos.lon, pos.lat, viewAlt),
              });
            }
          }
        }
      }

      // Propagate Starlink swarm PointPrimitives smoothly in real time (zero Entity overhead).
      for (const item of starlinkRecsRef.current) {
        const pos = propagateAt(item.rec, simNow);
        if (pos) {
          item.pt.position = Cartesian3.fromDegrees(pos.lon, pos.lat, pos.altKm * 1000);
        }
      }
    };

    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [setIssTelemetry]);

  // Compute bisected passes immediately on TLE load or observer/selected-sat change (refresh every 60s).
  const passCatnr = selectedSat ?? 25544;

  useEffect(() => {
    const compute = (): void => {
      const rec = satrecsRef.current.get(passCatnr) ?? satrecsRef.current.get(25544);
      if (!rec) {
        setPasses([]);
        return;
      }
      // Skip pass scan for GEO sats (period > 700 min).
      if (orbitalPeriodMin(rec) > 700) {
        setPasses([]);
        return;
      }
      setPasses(
        nextPasses(
          rec,
          { latitudeDeg: obsLat, longitudeDeg: obsLon, heightKm: 0 },
          new Date(),
          { horizonMs: 48 * 3600_000, stepMs: 30_000, minPeakElevationDeg: 10 },
        ).slice(0, 4),
      );
    };
    compute();
    const id = window.setInterval(compute, 60_000);
    return () => window.clearInterval(id);
  }, [passCatnr, obsLat, obsLon, tleVersion]);

  const handleAddSat = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    setAddError(null);
    const n = Number.parseInt(addInput.trim(), 10);
    if (!Number.isFinite(n) || n <= 0 || n > 9_999_999) {
      setAddError('Enter a valid NORAD catalog number');
      return;
    }
    try {
      await fetchTle(n);
      addExtra(n);
      setSelectedSat(n);
      setAddInput('');
    } catch {
      setAddError(`NORAD ${n} not found in CelesTrak GP catalog`);
    }
  };

  const passTargetLabel = presetsRef.current.get(passCatnr)?.label ?? 'ISS';
  const simTimeFormatted = useMemo(
    () => formatUtcAndBangkok(new Date(Date.now() + timeOffsetMin * 60_000)),
    [timeOffsetMin],
  );

  if (error) {
    return (
      <FeedFallback
        feedName="satellite globe"
        message={error}
        onRetry={() => setError(null)}
      />
    );
  }

  return (
    <div className="grid grid-cols-1 gap-3 lg:grid-cols-[1fr_300px]">
      <div className="flex flex-col gap-2">
        <div className="relative">
          <div
            ref={containerRef}
            className={`w-full overflow-hidden rounded-lg border border-mission-edge bg-black ${
              theaterMode
                ? 'h-[calc(100vh-140px)]'
                : 'h-[340px] sm:h-[480px] lg:h-[580px]'
            }`}
          />

          {/* Basemap quick-switcher + Theater (top-right) */}
          <div className="absolute right-2 top-2 z-20 flex items-center gap-1 rounded-md border border-mission-edge/90 bg-mission-panel/85 p-0.5 font-mono text-[9px] backdrop-blur">
            <button
              type="button"
              onClick={toggleTheaterMode}
              aria-pressed={theaterMode}
              className="rounded px-2 py-0.5 uppercase text-mission-accent hover:bg-mission-accent/20"
            >
              {theaterMode ? '✕ Exit' : '⛶ Theater'}
            </button>
            {(
              [
                ['satellite', 'Satellite'],
                ['dark', 'Dark'],
                ['streets', 'Streets'],
              ] as const
            ).map(([id, lbl]) => (
              <button
                key={id}
                type="button"
                onClick={() => setBasemap(id)}
                className={`rounded px-2 py-0.5 uppercase ${
                  basemap === id
                    ? 'bg-mission-accent/20 text-mission-accent'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>

          {/* Mobile touch scroll guard: prevents 3D globe from trapping vertical scroll on phones */}
          {!mobileGlobeInteractive ? (
            <div className="absolute inset-0 z-10 flex items-end justify-end p-2.5 lg:hidden">
              <button
                type="button"
                onClick={() => setMobileGlobeInteractive(true)}
                className="rounded-full border border-mission-accent/70 bg-mission-panel/90 px-3 py-1.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-mission-accent shadow-lg backdrop-blur"
              >
                Tap to rotate 3D globe
              </button>
            </div>
          ) : (
            <div className="absolute bottom-2.5 right-2.5 z-10 lg:hidden">
              <button
                type="button"
                onClick={() => setMobileGlobeInteractive(false)}
                className="rounded-full border border-mission-warn/70 bg-mission-panel/90 px-3 py-1.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-mission-warn shadow-lg backdrop-blur"
              >
                Done rotating (scroll page)
              </button>
            </div>
          )}

          {/* Desktop floating live telemetry HUD for selected satellite */}
          {telemetry ? (
            <div className="glass-hud pointer-events-auto absolute left-2 top-2 z-10 hidden max-w-[330px] rounded-lg p-2.5 font-mono text-[10px] sm:block">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold uppercase tracking-wider text-mission-accent">
                  {telemetry.label} · #{telemetry.catnr}
                </span>
                <span className="flex gap-1">
                  <button
                    type="button"
                    onClick={() => setCameraMode(cameraMode === 'follow' ? 'free' : 'follow')}
                    className={`rounded border px-1.5 py-0.5 text-[9px] uppercase ${
                      cameraMode === 'follow'
                        ? 'border-mission-live bg-mission-live/20 text-mission-live'
                        : 'border-mission-edge text-slate-300 hover:border-mission-accent'
                    }`}
                  >
                    {cameraMode === 'follow' ? '● tracking' : 'Follow'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setCameraMode(cameraMode === 'cupola' ? 'free' : 'cupola')}
                    className={`rounded border px-1.5 py-0.5 text-[9px] uppercase ${
                      cameraMode === 'cupola'
                        ? 'border-mission-live bg-mission-live/20 text-mission-live'
                        : 'border-mission-edge text-slate-300 hover:border-mission-accent'
                    }`}
                  >
                    ◎ Cupola POV
                  </button>
                </span>
              </div>
              {telemetry.inSunlight !== undefined ? (
                <div className="mt-1.5 flex items-center justify-between border-t border-mission-edge/70 pt-1">
                  <span className={telemetry.inSunlight ? 'text-amber-300' : 'text-indigo-300'}>
                    {telemetry.inSunlight ? '☀ SUNLIT' : '☾ ECLIPSE'}
                  </span>
                  {telemetry.nextTerminatorMin !== undefined ? (
                    <span className="text-slate-400">
                      Next {telemetry.nextTerminatorKind} in {telemetry.nextTerminatorMin}m
                    </span>
                  ) : null}
                </div>
              ) : null}
              <div className="mt-1.5 grid grid-cols-2 gap-x-3 gap-y-0.5 text-slate-300">
                <span>LAT {telemetry.lat.toFixed(2)}°</span>
                <span>LON {telemetry.lon.toFixed(2)}°</span>
                <span>ALT {telemetry.altKm.toFixed(1)} km</span>
                <span>VEL {telemetry.velocityKms.toFixed(2)} km/s</span>
                <span>PER {telemetry.periodMin.toFixed(1)} m</span>
                <span>FOV {telemetry.footprintKm.toFixed(0)} km</span>
              </div>
              {telemetry.elevationDeg !== undefined ? (
                <div className="mt-1 whitespace-nowrap border-t border-mission-edge/70 pt-1 text-slate-400">
                  FROM OBS: EL{' '}
                  <span className={telemetry.elevationDeg > 0 ? 'text-mission-live' : 'text-slate-400'}>
                    {telemetry.elevationDeg.toFixed(1)}°
                  </span>{' '}
                  · AZ {telemetry.azimuthDeg?.toFixed(0)}° ({compassDir(telemetry.azimuthDeg ?? 0)}) ·{' '}
                  {telemetry.rangeKm?.toFixed(0)} km
                </div>
              ) : null}
            </div>
          ) : null}
        </div>

        {/* Mobile telemetry strip (below globe so it never obscures the Earth on phones) */}
        {telemetry ? (
          <div className="rounded-lg border border-mission-edge bg-mission-bg/70 p-2.5 font-mono text-[10px] sm:hidden">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-mission-accent">
                {telemetry.label} · #{telemetry.catnr}
              </span>
              {telemetry.inSunlight !== undefined ? (
                <span className={telemetry.inSunlight ? 'text-amber-300' : 'text-indigo-300'}>
                  {telemetry.inSunlight ? '☀ SUNLIT' : '☾ ECLIPSE'}
                  {telemetry.nextTerminatorMin !== undefined
                    ? ` · ${telemetry.nextTerminatorKind} ${telemetry.nextTerminatorMin}m`
                    : ''}
                </span>
              ) : null}
            </div>
            <div className="mt-1.5 grid grid-cols-3 gap-1 text-slate-300">
              <span>LAT {telemetry.lat.toFixed(1)}°</span>
              <span>LON {telemetry.lon.toFixed(1)}°</span>
              <span>ALT {telemetry.altKm.toFixed(0)} km</span>
              <span>VEL {telemetry.velocityKms.toFixed(1)} km/s</span>
              <span>PER {telemetry.periodMin.toFixed(0)}m</span>
              <span>
                EL {telemetry.elevationDeg !== undefined ? `${telemetry.elevationDeg.toFixed(0)}°` : '—'}
              </span>
            </div>
          </div>
        ) : null}

        {/* Camera + overlay toggle pills */}
        <div className="flex flex-wrap items-center gap-1 rounded-lg border border-mission-edge bg-mission-bg/60 px-2.5 py-1.5">
          <Pill
            label="Follow"
            on={cameraMode === 'follow'}
            onClick={() => setCameraMode(cameraMode === 'follow' ? 'free' : 'follow')}
          />
          <Pill
            label="◎ Cupola POV"
            on={cameraMode === 'cupola'}
            onClick={() => setCameraMode(cameraMode === 'cupola' ? 'free' : 'cupola')}
          />
          <span className="mx-0.5 h-4 w-px bg-mission-edge" />
          <Pill label="Night Lights" on={showNightLights} onClick={toggleNightLights} />
          <Pill label="Aurora" on={showAurora} onClick={toggleAurora} />
          <Pill label="Quakes" on={showGlobeQuakes} onClick={toggleGlobeQuakes} />
          <Pill label="Flights" on={showGlobeFlights} onClick={toggleGlobeFlights} />
          <Pill label="Rain Radar" on={showGlobeRadar} onClick={toggleGlobeRadar} />
          <Pill label="DSN" on={showDsnStations} onClick={toggleDsnStations} />
          <Pill
            label={
              starlinkLoading
                ? 'Starlink…'
                : showStarlink && starlinkSwarm
                  ? `Starlink (${starlinkSwarm.sample.length})`
                  : 'Starlink'
            }
            on={showStarlink}
            onClick={toggleStarlink}
            tone="orange"
          />
          <Pill label="Footprints" on={showFootprints} onClick={toggleFootprints} />
          <Pill label="Pads" on={showLaunchPads} onClick={toggleLaunchPads} />
        </div>

        {/* Orbital Time-Warp Scrubber */}
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-mission-edge bg-mission-bg/60 px-3 py-2 font-mono text-[10px] text-slate-400">
          <span className="uppercase tracking-wider text-slate-300">time warp</span>
          <input
            type="range"
            min={-120}
            max={360}
            step={5}
            value={timeOffsetMin}
            onChange={(e) => setTimeOffsetMin(Number(e.target.value))}
            aria-label="orbital time warp minutes"
            className="min-w-[120px] flex-1"
          />
          <span className={timeOffsetMin === 0 ? 'text-mission-live' : 'text-mission-warn'}>
            {timeOffsetMin === 0
              ? 'LIVE'
              : `${timeOffsetMin > 0 ? '+' : ''}${(timeOffsetMin / 60).toFixed(1)}h`}
          </span>
          {timeOffsetMin !== 0 ? (
            <button
              type="button"
              onClick={() => setTimeOffsetMin(0)}
              className="rounded border border-mission-accent/60 px-1.5 py-0.5 text-[9px] uppercase text-mission-accent hover:bg-mission-accent/20"
            >
              reset
            </button>
          ) : null}
          <span className="ml-auto hidden text-slate-500 sm:inline">
            {simTimeFormatted.utc} · {simTimeFormatted.bangkok}
          </span>
        </div>
      </div>

      {/* Mobile collapse header for controls */}
      <button
        type="button"
        onClick={() => setMobileControlsOpen((v) => !v)}
        className="flex items-center justify-between rounded-lg border border-mission-edge bg-mission-bg/70 px-3 py-2 font-mono text-xs uppercase tracking-wider text-slate-200 lg:hidden"
      >
        <span>Satellites, Starlink &amp; Passes ({activePresets.length} tracked)</span>
        <span>{mobileControlsOpen ? '▴' : '▾'}</span>
      </button>

      <aside className={`${mobileControlsOpen ? 'flex' : 'hidden'} flex-col gap-2.5 text-xs text-slate-300 lg:flex`}>
        {/* Tracked Satellite Selector + Overlays */}
        <section className="rounded border border-mission-edge bg-mission-bg/40 p-2.5">
          <div className="mb-1.5 font-mono text-[10px] uppercase tracking-wider text-slate-400">
            inspect &amp; overlays
          </div>
          <select
            aria-label="Select satellite to inspect"
            value={selectedSat ?? ''}
            onChange={(e) => setSelectedSat(e.target.value ? Number(e.target.value) : null)}
            className="mb-2 w-full rounded border border-mission-edge bg-mission-bg px-2 py-1 font-mono text-xs text-slate-200"
          >
            {activePresets.map((p) => (
              <option key={p.catnr} value={p.catnr}>
                {p.label} ({p.regime} · {p.catnr})
              </option>
            ))}
          </select>
        </section>

        {/* Satellite Groups */}
        <section className="rounded border border-mission-edge bg-mission-bg/40 p-2.5">
          <div className="mb-1 font-mono text-[10px] uppercase tracking-wider text-slate-400">
            constellations &amp; groups
          </div>
          <ul className="flex flex-col gap-1">
            {(Object.entries(SAT_GROUPS) as [SatGroupId, (typeof SAT_GROUPS)[SatGroupId]][]).map(
              ([id, g]) => (
                <li key={id}>
                  <label className="flex cursor-pointer items-center justify-between gap-2 rounded px-1 py-0.5 hover:bg-mission-edge/40">
                    <span>
                      <input
                        type="checkbox"
                        checked={groups[id]}
                        onChange={() => toggleGroup(id)}
                        className="mr-2 align-middle"
                      />
                      {g.title}
                    </span>
                    <span className="font-mono text-[10px] text-slate-500">
                      {g.sats.length}
                    </span>
                  </label>
                </li>
              ),
            )}
          </ul>
        </section>

        {/* Add Custom NORAD */}
        <section className="rounded border border-mission-edge bg-mission-bg/40 p-2.5">
          <div className="mb-1 font-mono text-[10px] uppercase tracking-wider text-slate-400">
            track by NORAD id
          </div>
          <form onSubmit={(e) => void handleAddSat(e)} className="flex items-center gap-1">
            <input
              type="text"
              value={addInput}
              onChange={(e) => setAddInput(e.target.value)}
              placeholder="e.g. 44713"
              className="flex-1 rounded border border-mission-edge bg-mission-bg/60 px-2 py-1 font-mono text-xs"
              aria-label="add satellite by NORAD id"
            />
            <button
              type="submit"
              className="rounded border border-mission-edge px-2 py-1 font-mono text-xs hover:bg-mission-edge"
            >
              add
            </button>
          </form>
          {addError ? (
            <div className="mt-1 font-mono text-[10px] text-mission-danger">{addError}</div>
          ) : null}
          {extras.length > 0 ? (
            <ul className="mt-2 flex flex-wrap gap-1">
              {extras.map((n) => (
                <li key={n}>
                  <button
                    type="button"
                    onClick={() => removeExtra(n)}
                    className="rounded-full border border-mission-edge px-2 py-0.5 font-mono text-[10px] text-slate-400 hover:border-mission-danger hover:text-mission-danger"
                    title="remove"
                  >
                    {n} ✕
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </section>

        {/* Surface Pin */}
        <section className="rounded border border-mission-edge bg-mission-bg/40 p-2.5">
          <div className="mb-1 flex items-center justify-between font-mono text-[10px] uppercase tracking-wider text-slate-400">
            <span>surface pin</span>
            {pin ? (
              <button
                type="button"
                onClick={() => setPin(null)}
                className="rounded border border-mission-edge px-1 text-[10px] hover:bg-mission-edge"
              >
                clear
              </button>
            ) : null}
          </div>
          {pin ? (
            <div className="font-mono text-[11px] text-mission-accent">
              {pin.lat.toFixed(3)}°, {pin.lon.toFixed(3)}°
            </div>
          ) : (
            <div className="text-[11px] text-slate-500">
              Click globe to pin any point for Night Sky, Passes &amp; Space Weather.
            </div>
          )}
        </section>

        {/* Bisected Pass Predictions */}
        <section className="rounded border border-mission-edge bg-mission-bg/40 p-2.5">
          <div className="mb-1 font-mono text-[10px] uppercase tracking-wider text-slate-400">
            next {passTargetLabel} passes ≥10° · {pin ? 'pin' : (location.label?.split(',')[0] ?? 'home')}
          </div>
          {passes.length === 0 ? (
            <div className="text-[11px] text-slate-500">
              No ≥10° passes in the next 48h (or GEO object).
            </div>
          ) : (
            <ul className="flex flex-col gap-1.5 font-mono text-[10px] text-slate-300">
              {passes.map((p) => {
                const t = formatShortUtcAndBangkok(p.start);
                const mins = p.durationSec ? `${Math.round(p.durationSec / 60)}m` : '';
                return (
                  <li key={p.start} className="rounded border border-mission-edge/60 bg-mission-bg/60 px-2 py-1">
                    <div className="flex items-center justify-between text-slate-200">
                      <span>{t.bangkok}</span>
                      <span className="text-mission-live">el {p.maxElevationDeg.toFixed(0)}°</span>
                    </div>
                    <div className="flex items-center justify-between text-[9px] text-slate-500">
                      <span>{t.utc}</span>
                      <span>
                        {compassDir(p.startAzimuthDeg)}→{compassDir(p.endAzimuthDeg)}
                        {mins ? ` · ${mins}` : ''}
                      </span>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </aside>
    </div>
  );
}
