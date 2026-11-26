/**
 * Night-sky planetarium panel.
 *
 * Stereographic alt-az projection looking UP at the sky (North top, East LEFT,
 * West RIGHT) centred on the globe pin or observer location.
 *
 * Features:
 *   - ResizeObserver-aware HiDPI canvas (never blank or blurry on resize)
 *   - Live ticking base clock (updates every 30s) + 0..+12h time scrubber
 *   - Toggleable layers: Constellations, Labels, Alt-Az Grid, Milky Way,
 *     Solar System (Sun, Moon with phase %, Venus, Mars, Jupiter, Saturn),
 *     and Live Overhead Satellites (ISS, Tiangong, Hubble) via SGP4
 *   - Hover tooltips with constellation mythology + brightest star + season
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { Constellation, TLE } from '@horizon/shared';
import { useLocation } from '../../context/LocationContext.js';
import { useGlobeStore } from '../../lib/globeStore.js';
import { apiGet } from '../../lib/api.js';
import { StatusBadge } from '../../components/common/StatusBadge.js';
import { Skeleton } from '../../components/common/Skeleton.js';
import { FeedFallback } from '../../components/common/FeedFallback.js';
import {
  altAzToStereographic,
  brightPlanets,
  equatorialToHorizontal,
  moonPosition,
  sunPosition,
  type Xy,
} from '../../lib/skymath.js';
import { lookAnglesFrom, tleToSatrec } from '../../lib/orbits.js';
import { formatUtcAndBangkok } from '../../lib/time.js';

interface HoverState {
  x: number;
  y: number;
  width: number;
  constellation: Constellation;
}

interface AmbientStar {
  raHours: number;
  decDeg: number;
  mag: number;
}

function buildAmbient(count: number, seed = 17): AmbientStar[] {
  let s = seed;
  const rand = (): number => {
    s = (s * 1664525 + 1013904223) % 0xffffffff;
    return s / 0xffffffff;
  };
  const out: AmbientStar[] = [];
  for (let i = 0; i < count; i += 1) {
    const ra = rand() * 24;
    const dec = (Math.acos(2 * rand() - 1) * 180) / Math.PI - 90;
    const mag = 4 + rand() * 2.5;
    out.push({ raHours: ra, decDeg: dec, mag });
  }
  return out;
}

const AMBIENT = buildAmbient(900);

function magToRadius(mag: number): number {
  return Math.max(0.6, 4.5 - mag * 0.7);
}

function magToAlpha(mag: number): number {
  if (mag < 1) return 1;
  if (mag > 6) return 0.18;
  return 1 - (mag - 1) * 0.16;
}

const MILKY_WAY: Array<{ ra: number; dec: number }> = (() => {
  const galPoleRa = 12.8606 * 15 * (Math.PI / 180);
  const galPoleDec = 27.1283 * (Math.PI / 180);
  const out: Array<{ ra: number; dec: number }> = [];
  for (let l = 0; l < 360; l += 2) {
    const lRad = (l * Math.PI) / 180;
    const x = Math.cos(lRad);
    const y = Math.sin(lRad);
    const sinDec = Math.cos(galPoleDec) * y;
    const dec = Math.asin(Math.max(-1, Math.min(1, sinDec)));
    const ra = galPoleRa + Math.atan2(Math.sin(galPoleDec) * y, x);
    out.push({ ra: (((ra * 180) / Math.PI / 15) + 24) % 24, dec: (dec * 180) / Math.PI });
  }
  return out;
})();

const SKY_SATS = [
  { catnr: 25544, label: 'ISS', color: '#22c55e' },
  { catnr: 48274, label: 'Tiangong', color: '#f97316' },
  { catnr: 20580, label: 'Hubble', color: '#38bdf8' },
] as const;

export function NightSky(): JSX.Element {
  const { location } = useLocation();
  const pin = useGlobeStore((s) => s.pin);
  const setPin = useGlobeStore((s) => s.setPin);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [hour, setHour] = useState(0);
  const [baseMs, setBaseMs] = useState(() => Date.now());
  const [canvasSize, setCanvasSize] = useState(320);
  const [hover, setHover] = useState<HoverState | null>(null);

  // Layer toggles
  const [showGrid, setShowGrid] = useState(true);
  const [showMilkyWay, setShowMilkyWay] = useState(true);
  const [showLabels, setShowLabels] = useState(true);
  const [showPlanets, setShowPlanets] = useState(true);
  const [showSats, setShowSats] = useState(true);

  // Keep sky clock advancing live every 30s.
  useEffect(() => {
    const id = window.setInterval(() => setBaseMs(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  // Track canvas size via ResizeObserver so resizing always redraws sharply.
  useEffect(() => {
    const el = canvasRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (!rect) return;
      const next = Math.max(180, Math.round(Math.min(rect.width, rect.height)));
      setCanvasSize(next);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const view = useMemo(
    () => ({
      lat: pin?.lat ?? location.lat,
      lon: pin?.lon ?? location.lon,
      label: pin ? `pin · ${pin.lat.toFixed(2)}, ${pin.lon.toFixed(2)}` : (location.label?.split(',')[0] ?? 'home'),
    }),
    [pin, location.lat, location.lon, location.label],
  );

  const { data, isLoading, isError, refetch } = useQuery<Constellation[]>({
    queryKey: ['constellations'],
    queryFn: async () => {
      const res = await fetch('/static/constellations.json');
      if (!res.ok) throw new Error(`constellations fetch failed: ${res.status}`);
      return (await res.json()) as Constellation[];
    },
    staleTime: 24 * 3600_000,
  });

  const { data: satTles } = useQuery<Array<{ label: string; color: string; tle: TLE }>>({
    queryKey: ['sky-sats-tles'],
    queryFn: async () => {
      const res = await Promise.allSettled(
        SKY_SATS.map(async (s) => ({
          label: s.label as string,
          color: s.color as string,
          tle: await apiGet<TLE>(`/tle/${s.catnr}`),
        })),
      );
      const out: Array<{ label: string; color: string; tle: TLE }> = [];
      for (const r of res) {
        if (r.status === 'fulfilled') out.push(r.value);
      }
      return out;
    },
    staleTime: 60 * 60_000,
  });

  const when = useMemo(() => new Date(baseMs + hour * 3600_000), [baseMs, hour]);

  const projected = useMemo(() => {
    const project = (raH: number, dec: number): Xy | null => {
      const aa = equatorialToHorizontal(raH, dec, view.lat, view.lon, when);
      return altAzToStereographic(aa);
    };

    const sunEq = sunPosition(when);
    const sunAltAz = equatorialToHorizontal(sunEq.raHours, sunEq.decDeg, view.lat, view.lon, when);
    const sunXy = altAzToStereographic(sunAltAz);

    const moonInfo = moonPosition(when);
    const moonAltAz = equatorialToHorizontal(moonInfo.raHours, moonInfo.decDeg, view.lat, view.lon, when);
    const moonXy = altAzToStereographic(moonAltAz);

    const planets = brightPlanets(when)
      .map((p) => ({ ...p, xy: project(p.raHours, p.decDeg) }))
      .filter((p): p is typeof p & { xy: Xy } => p.xy !== null);

    const overheadSats: Array<{ label: string; color: string; xy: Xy; altDeg: number }> = [];
    for (const s of satTles ?? []) {
      const rec = tleToSatrec(s.tle);
      const look = lookAnglesFrom(rec, { latitudeDeg: view.lat, longitudeDeg: view.lon, heightKm: 0 }, when);
      if (look && look.elevationDeg > 0) {
        const xy = altAzToStereographic({ altDeg: look.elevationDeg, azDeg: look.azimuthDeg });
        if (xy) overheadSats.push({ label: s.label, color: s.color, xy, altDeg: look.elevationDeg });
      }
    }

    if (!data) {
      return {
        constellations: [],
        ambient: [] as Array<{ xy: Xy; mag: number }>,
        milky: [] as Array<Xy | null>,
        sunAltDeg: sunAltAz.altDeg,
        sunXy,
        moonInfo,
        moonXy,
        planets,
        overheadSats,
      };
    }

    const constellations = data.map((c) => {
      const stars = c.stars.map((s) => ({ ...s, xy: project(s.raHours, s.decDeg) }));
      return { c, stars };
    });
    const ambient: Array<{ xy: Xy; mag: number }> = [];
    for (const a of AMBIENT) {
      const xy = project(a.raHours, a.decDeg);
      if (xy) ambient.push({ xy, mag: a.mag });
    }
    const milky = MILKY_WAY.map((p) => project(p.ra, p.dec));
    return {
      constellations,
      ambient,
      milky,
      sunAltDeg: sunAltAz.altDeg,
      sunXy,
      moonInfo,
      moonXy,
      planets,
      overheadSats,
    };
  }, [data, satTles, view.lat, view.lon, when]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    const size = canvasSize;
    canvas.width = size * dpr;
    canvas.height = size * dpr;
    const r = (size / 2) * 0.88;
    const cx = (size / 2) * dpr;
    const cy = (size / 2) * dpr;
    const scale = r * dpr;

    // Sky background reflects solar altitude (dark night vs twilight vs daytime blue).
    const grad = ctx.createRadialGradient(cx, cy, scale * 0.05, cx, cy, scale * 1.15);
    if (projected.sunAltDeg > 0) {
      grad.addColorStop(0, '#0a1c38');
      grad.addColorStop(0.7, '#0f2b52');
      grad.addColorStop(1, '#1d4474');
    } else if (projected.sunAltDeg > -12) {
      grad.addColorStop(0, '#050918');
      grad.addColorStop(0.7, '#0c1634');
      grad.addColorStop(1, '#1c2d54');
    } else {
      grad.addColorStop(0, '#02030a');
      grad.addColorStop(0.7, '#070b1d');
      grad.addColorStop(1, '#101d36');
    }
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Alt-Az coordinate grid (30° and 60° altitude rings + cardinal crosshairs).
    if (showGrid) {
      ctx.save();
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
      ctx.lineWidth = 1 * dpr;
      for (const altDeg of [30, 60]) {
        const ringR = Math.tan(((90 - altDeg) * Math.PI) / 360) * scale;
        ctx.beginPath();
        ctx.arc(cx, cy, ringR, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.moveTo(cx - scale, cy);
      ctx.lineTo(cx + scale, cy);
      ctx.moveTo(cx, cy - scale);
      ctx.lineTo(cx, cy + scale);
      ctx.stroke();
      ctx.restore();
    }

    // Milky Way ribbon.
    if (showMilkyWay) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.strokeStyle = 'rgba(180, 200, 255, 0.07)';
      ctx.lineWidth = 22 * dpr;
      ctx.lineCap = 'round';
      let drawing = false;
      ctx.beginPath();
      for (const p of projected.milky) {
        if (!p) {
          drawing = false;
          continue;
        }
        const px = cx + p.x * scale;
        const py = cy + p.y * scale;
        if (!drawing) {
          ctx.moveTo(px, py);
          drawing = true;
        } else {
          ctx.lineTo(px, py);
        }
      }
      ctx.stroke();
      ctx.lineWidth = 10 * dpr;
      ctx.strokeStyle = 'rgba(200, 220, 255, 0.05)';
      ctx.stroke();
      ctx.restore();
    }

    // Horizon circle + cardinal markers INSIDE the ring so nothing is ever clipped.
    // Sky-chart convention looking UP: N top, S bottom, E LEFT, W RIGHT.
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 1.2 * dpr;
    ctx.beginPath();
    ctx.arc(cx, cy, scale, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = '#94a3b8';
    ctx.font = `bold ${10 * dpr}px ui-monospace, monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const pad = 11 * dpr;
    ctx.fillText('N', cx, cy - scale - pad);
    ctx.fillText('S', cx, cy + scale + pad);
    ctx.fillText('E', cx - scale - pad, cy);
    ctx.fillText('W', cx + scale + pad, cy);

    // Ambient background stars.
    for (const a of projected.ambient) {
      const px = cx + a.xy.x * scale;
      const py = cy + a.xy.y * scale;
      ctx.fillStyle = `rgba(226, 232, 240, ${magToAlpha(a.mag)})`;
      ctx.beginPath();
      ctx.arc(px, py, magToRadius(a.mag) * dpr * 0.55, 0, Math.PI * 2);
      ctx.fill();
    }

    // Constellation lines + optional names.
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.42)';
    ctx.lineWidth = 1 * dpr;
    for (const { c, stars } of projected.constellations) {
      const byId = new Map(stars.map((s) => [s.id, s] as const));
      let sumX = 0;
      let sumY = 0;
      let count = 0;
      for (const s of stars) {
        if (s.xy) {
          sumX += s.xy.x;
          sumY += s.xy.y;
          count += 1;
        }
      }
      for (const [a, b] of c.lines) {
        const sa = byId.get(a);
        const sb = byId.get(b);
        if (!sa?.xy || !sb?.xy) continue;
        ctx.beginPath();
        ctx.moveTo(cx + sa.xy.x * scale, cy + sa.xy.y * scale);
        ctx.lineTo(cx + sb.xy.x * scale, cy + sb.xy.y * scale);
        ctx.stroke();
      }
      if (showLabels && count > 0) {
        ctx.fillStyle = 'rgba(125, 211, 252, 0.72)';
        ctx.font = `${9 * dpr}px ui-monospace, monospace`;
        ctx.fillText(c.abbr, cx + (sumX / count) * scale, cy + (sumY / count) * scale - 9 * dpr);
      }
    }

    // Named stars with halos.
    for (const { stars } of projected.constellations) {
      for (const s of stars) {
        if (!s.xy) continue;
        const px = cx + s.xy.x * scale;
        const py = cy + s.xy.y * scale;
        const radius = magToRadius(s.mag) * dpr;
        if (s.mag < 1.8) {
          const halo = ctx.createRadialGradient(px, py, 0, px, py, radius * 4.5);
          halo.addColorStop(0, 'rgba(226, 232, 240, 0.55)');
          halo.addColorStop(1, 'rgba(226, 232, 240, 0)');
          ctx.fillStyle = halo;
          ctx.beginPath();
          ctx.arc(px, py, radius * 4.5, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.fillStyle = '#f8fafc';
        ctx.beginPath();
        ctx.arc(px, py, radius, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Solar System objects: Sun, Moon, bright planets.
    if (showPlanets) {
      if (projected.sunXy) {
        const px = cx + projected.sunXy.x * scale;
        const py = cy + projected.sunXy.y * scale;
        ctx.fillStyle = '#facc15';
        ctx.beginPath();
        ctx.arc(px, py, 6 * dpr, 0, Math.PI * 2);
        ctx.fill();
        ctx.font = `${9 * dpr}px ui-monospace, monospace`;
        ctx.fillText('Sun', px, py - 10 * dpr);
      }
      if (projected.moonXy) {
        const px = cx + projected.moonXy.x * scale;
        const py = cy + projected.moonXy.y * scale;
        ctx.fillStyle = '#f1f5f9';
        ctx.strokeStyle = '#94a3b8';
        ctx.lineWidth = 1 * dpr;
        ctx.beginPath();
        ctx.arc(px, py, 5.5 * dpr, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.font = `${9 * dpr}px ui-monospace, monospace`;
        ctx.fillText(`Moon ${projected.moonInfo.illuminationPct}%`, px, py - 10 * dpr);
      }
      for (const p of projected.planets) {
        const px = cx + p.xy.x * scale;
        const py = cy + p.xy.y * scale;
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(px, py, 3.5 * dpr, 0, Math.PI * 2);
        ctx.fill();
        ctx.font = `${9 * dpr}px ui-monospace, monospace`;
        ctx.fillText(p.name, px, py - 8 * dpr);
      }
    }

    // Live overhead satellites (ISS, Tiangong, Hubble) plotted on the sky chart!
    if (showSats) {
      for (const sat of projected.overheadSats) {
        const px = cx + sat.xy.x * scale;
        const py = cy + sat.xy.y * scale;
        ctx.strokeStyle = sat.color;
        ctx.lineWidth = 1.5 * dpr;
        ctx.beginPath();
        ctx.arc(px, py, 5 * dpr, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = sat.color;
        ctx.font = `bold ${9 * dpr}px ui-monospace, monospace`;
        ctx.fillText(`${sat.label} ${sat.altDeg.toFixed(0)}°`, px, py + 11 * dpr);
      }
    }
  }, [projected, canvasSize, showGrid, showMilkyWay, showLabels, showPlanets, showSats]);

  const handleMove = (e: React.MouseEvent<HTMLCanvasElement>): void => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const size = Math.min(rect.width, rect.height);
    const r = (size / 2) * 0.88;
    const cx = rect.width / 2;
    const cy = rect.height / 2;
    const localX = e.clientX - rect.left;
    const localY = e.clientY - rect.top;
    let best: { dist: number; c: Constellation } | null = null;
    for (const { c, stars } of projected.constellations) {
      for (const s of stars) {
        if (!s.xy) continue;
        const px = cx + s.xy.x * r;
        const py = cy + s.xy.y * r;
        const dist = Math.hypot(px - localX, py - localY);
        if (dist < 18 && (!best || dist < best.dist)) {
          best = { dist, c };
        }
      }
    }
    setHover(best ? { x: localX, y: localY, width: rect.width, constellation: best.c } : null);
  };

  const t = formatUtcAndBangkok(when);
  const skyCondition =
    projected.sunAltDeg > 0
      ? 'Daylight'
      : projected.sunAltDeg > -6
        ? 'Civil twilight'
        : projected.sunAltDeg > -12
          ? 'Nautical twilight'
          : 'Dark sky';

  return (
    <section className="rounded-lg border border-mission-edge bg-mission-panel/60 p-4">
      <header className="mb-2 flex items-center justify-between gap-2">
        <h2 className="truncate font-mono text-xs uppercase tracking-widest text-slate-200">
          Night sky · {view.label}
        </h2>
        <div className="flex shrink-0 items-center gap-2">
          {pin ? (
            <button
              type="button"
              onClick={() => setPin(null)}
              className="rounded border border-mission-edge px-2 py-0.5 font-mono text-[10px] uppercase tracking-wider hover:bg-mission-edge"
            >
              use home
            </button>
          ) : null}
          <StatusBadge status="REALTIME" />
        </div>
      </header>

      <div className="mb-2 flex flex-wrap items-center justify-between gap-1 font-mono text-[10px] text-slate-400">
        <span>
          {skyCondition} · Moon {projected.moonInfo.phaseName} ({projected.moonInfo.illuminationPct}%)
        </span>
        {projected.overheadSats.length > 0 ? (
          <span className="text-mission-live">
            {projected.overheadSats.map((s) => s.label).join(', ')} overhead!
          </span>
        ) : null}
      </div>

      {/* Layer toggle chips */}
      <div className="mb-2 flex flex-wrap gap-1">
        {[
          { label: 'grid', on: showGrid, toggle: () => setShowGrid((v) => !v) },
          { label: 'milky way', on: showMilkyWay, toggle: () => setShowMilkyWay((v) => !v) },
          { label: 'labels', on: showLabels, toggle: () => setShowLabels((v) => !v) },
          { label: 'planets', on: showPlanets, toggle: () => setShowPlanets((v) => !v) },
          { label: 'sats', on: showSats, toggle: () => setShowSats((v) => !v) },
        ].map((chip) => (
          <button
            key={chip.label}
            type="button"
            onClick={chip.toggle}
            aria-pressed={chip.on}
            className={`rounded-full border px-2 py-0.5 font-mono text-[9px] uppercase ${
              chip.on
                ? 'border-mission-accent bg-mission-accent/15 text-mission-accent'
                : 'border-mission-edge text-slate-500'
            }`}
          >
            {chip.label}
          </button>
        ))}
      </div>

      {isLoading ? (
        <Skeleton rows={6} />
      ) : isError || !data ? (
        <FeedFallback
          feedName="constellations"
          message="catalog failed to load"
          onRetry={() => void refetch()}
        />
      ) : (
        <div className="flex flex-col gap-2">
          <div className="relative aspect-square w-full">
            <canvas
              ref={canvasRef}
              role="img"
              aria-label="night sky chart looking upward"
              className="h-full w-full rounded-full"
              onMouseMove={handleMove}
              onMouseLeave={() => setHover(null)}
            />
            {hover ? (
              <div
                className="pointer-events-none absolute z-10 rounded border border-mission-edge bg-mission-panel/95 p-2 text-[10px] text-slate-200 shadow-lg"
                style={{
                  left: Math.min(Math.max(8, hover.x + 10), Math.max(8, hover.width - 220)),
                  top: Math.max(8, hover.y - 60),
                  maxWidth: 210,
                }}
              >
                <div className="font-mono text-mission-accent">
                  {hover.constellation.name} ({hover.constellation.abbr})
                </div>
                <div className="text-slate-400">
                  brightest: {hover.constellation.brightestStar} · {hover.constellation.season}
                </div>
                <div className="mt-1 text-slate-300">{hover.constellation.myth}</div>
              </div>
            ) : null}
          </div>
          <div className="flex items-center gap-3 font-mono text-[10px] text-slate-400">
            <label htmlFor="sky-scrub" className="uppercase tracking-wider">
              now → +12h
            </label>
            <input
              id="sky-scrub"
              type="range"
              min={0}
              max={12}
              step={0.25}
              value={hour}
              onChange={(e) => setHour(Number(e.target.value))}
              className="flex-1"
              aria-label="advance sky time"
            />
            <span>+{hour.toFixed(1)}h</span>
          </div>
          <div className="font-mono text-[10px] text-slate-500">
            {t.utc} · {t.bangkok}
          </div>
        </div>
      )}
    </section>
  );
}
