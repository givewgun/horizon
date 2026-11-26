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
import type { Launch, SatellitePass, StarlinkSwarm, TLE } from '@horizon/shared';
import { apiGet } from '../../lib/api.js';
import { useLocation } from '../../context/LocationContext.js';
import { FeedFallback } from '../../components/common/FeedFallback.js';
import {
  compassDir,
  footprintRadiusKm,
  groundTrack,
  lookAnglesFrom,
  nextPasses,
  orbitalPeriodMin,
  propagateAt,
  satVelocityKms,
  tleToSatrec,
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

  const groups = useGlobeStore((s) => s.groups);
  const toggleGroup = useGlobeStore((s) => s.toggleGroup);
  const extras = useGlobeStore((s) => s.extras);
  const addExtra = useGlobeStore((s) => s.addExtra);
  const removeExtra = useGlobeStore((s) => s.removeExtra);
  const pin = useGlobeStore((s) => s.pin);
  const setPin = useGlobeStore((s) => s.setPin);
  const selectedSat = useGlobeStore((s) => s.selectedSat);
  const setSelectedSat = useGlobeStore((s) => s.setSelectedSat);
  const followSat = useGlobeStore((s) => s.followSat);
  const setFollowSat = useGlobeStore((s) => s.setFollowSat);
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
  const followSatRef = useRef(followSat);
  followSatRef.current = followSat;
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
      const padKey = `${lat.toFixed(2)},${lon.toFixed(2)}`;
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

        const cart = Cartesian3.fromDegrees(pos.lon, pos.lat, pos.altKm * 1000);
        ent.sat.position = cart as never;

        // Footprint circle: render for selected sat + space stations (avoid cluttering GEO full-hemisphere rings).
        const fpKm = footprintRadiusKm(pos.altKm);
        const showFp =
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
          };
          if (catnr === 25544 && timeOffsetRef.current === 0) {
            setIssTelemetry(snap);
          }
          if (catnr === sel) {
            setTelemetry(snap);
            if (followSatRef.current) {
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
  const obsLat = pin?.lat ?? location.lat;
  const obsLon = pin?.lon ?? location.lon;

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
            className="h-[340px] w-full overflow-hidden rounded-lg border border-mission-edge bg-black sm:h-[480px] lg:h-[580px]"
          />

          {/* Basemap quick-switcher (top-right) */}
          <div className="absolute right-2 top-2 z-20 flex gap-1 rounded-md border border-mission-edge/90 bg-mission-panel/85 p-0.5 font-mono text-[9px] backdrop-blur">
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
            <div className="pointer-events-auto absolute left-2 top-2 z-10 hidden max-w-[270px] rounded-lg border border-mission-edge/90 bg-mission-panel/90 p-2.5 font-mono text-[10px] backdrop-blur sm:block">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold uppercase tracking-wider text-mission-accent">
                  {telemetry.label} · #{telemetry.catnr}
                </span>
                <button
                  type="button"
                  onClick={() => setFollowSat(!followSat)}
                  className={`rounded border px-1.5 py-0.5 text-[9px] uppercase ${
                    followSat
                      ? 'border-mission-live bg-mission-live/20 text-mission-live'
                      : 'border-mission-edge text-slate-300 hover:border-mission-accent'
                  }`}
                >
                  {followSat ? '● tracking' : 'follow'}
                </button>
              </div>
              <div className="mt-1.5 grid grid-cols-2 gap-x-3 gap-y-0.5 text-slate-300">
                <span>LAT {telemetry.lat.toFixed(2)}°</span>
                <span>LON {telemetry.lon.toFixed(2)}°</span>
                <span>ALT {telemetry.altKm.toFixed(1)} km</span>
                <span>VEL {telemetry.velocityKms.toFixed(2)} km/s</span>
                <span>PER {telemetry.periodMin.toFixed(1)} m</span>
                <span>FOV {telemetry.footprintKm.toFixed(0)} km</span>
              </div>
              {telemetry.elevationDeg !== undefined ? (
                <div className="mt-1 border-t border-mission-edge/70 pt-1 text-slate-400">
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
              <button
                type="button"
                onClick={() => setFollowSat(!followSat)}
                className={`rounded border px-2 py-0.5 text-[9px] uppercase ${
                  followSat
                    ? 'border-mission-live bg-mission-live/20 text-mission-live'
                    : 'border-mission-edge text-slate-300'
                }`}
              >
                {followSat ? '● tracking' : 'follow'}
              </button>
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
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={toggleFootprints}
              aria-pressed={showFootprints}
              className={`rounded border px-2 py-0.5 font-mono text-[10px] ${
                showFootprints
                  ? 'border-mission-accent bg-mission-accent/15 text-mission-accent'
                  : 'border-mission-edge text-slate-400'
              }`}
            >
              footprints
            </button>
            <button
              type="button"
              onClick={toggleLaunchPads}
              aria-pressed={showLaunchPads}
              className={`rounded border px-2 py-0.5 font-mono text-[10px] ${
                showLaunchPads
                  ? 'border-mission-accent bg-mission-accent/15 text-mission-accent'
                  : 'border-mission-edge text-slate-400'
              }`}
            >
              launch pads
            </button>
            <button
              type="button"
              onClick={toggleStarlink}
              aria-pressed={showStarlink}
              className={`rounded border px-2 py-0.5 font-mono text-[10px] ${
                showStarlink
                  ? 'border-orange-400 bg-orange-500/15 text-orange-300'
                  : 'border-mission-edge text-slate-400 hover:border-orange-400/60'
              }`}
            >
              {starlinkLoading
                ? 'starlink…'
                : showStarlink && starlinkSwarm
                  ? `starlink (${starlinkSwarm.sample.length}/${starlinkSwarm.totalInCatalog.toLocaleString()})`
                  : 'starlink swarm'}
            </button>
          </div>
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
