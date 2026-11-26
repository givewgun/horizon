/**
 * Real Geostationary Full-Disk Satellite Imagery viewer.
 *
 * Streams latest full-disk weather imagery via backend `/api/imagery/:sector/:product/latest.jpg`:
 *   - Himawari-9 (140.7°E) — Asia-Pacific / Bangkok default
 *   - GOES-19 (75.2°W) — Americas East operational
 *   - GOES-18 (137.0°W) — Americas West / Central Pacific
 *
 * Includes auto-sector matching by observer longitude, GeoColor / IR / Water Vapor
 * band toggles, and an orthographic-projection "observer" reticle on the Earth disk.
 */

import { useEffect, useMemo, useState } from 'react';
import { useLocation } from '../../context/LocationContext.js';
import { useGlobeStore } from '../../lib/globeStore.js';
import { StatusBadge } from '../../components/common/StatusBadge.js';
import { FeedFallback } from '../../components/common/FeedFallback.js';
import { formatShortUtcAndBangkok } from '../../lib/time.js';

type Sector = 'himawari' | 'goes-east' | 'goes-west';
type Product = 'geocolor' | 'ir' | 'wv';

const SECTORS: ReadonlyArray<{ id: Sector; label: string; satLon: number; region: string }> = [
  { id: 'himawari', label: 'Himawari-9', satLon: 140.7, region: 'Asia-Pacific' },
  { id: 'goes-east', label: 'GOES-19 East', satLon: -75.2, region: 'Americas East' },
  { id: 'goes-west', label: 'GOES-18 West', satLon: -137.0, region: 'Pacific West' },
];

const PRODUCTS: ReadonlyArray<{ id: Product; label: string; hint: string }> = [
  { id: 'geocolor', label: 'GeoColor', hint: 'True color day / IR night' },
  { id: 'ir', label: 'IR Band 13', hint: 'Clean longwave cloud tops' },
  { id: 'wv', label: 'Water Vapor', hint: 'Mid-level moisture band 9' },
];

function angularLonDiff(a: number, b: number): number {
  let d = ((a - b + 180) % 360 + 360) % 360 - 180;
  if (d < -180) d += 360;
  return Math.abs(d);
}

function bestSectorForLon(lon: number): Sector {
  let best = SECTORS[0]!;
  let minDiff = Infinity;
  for (const s of SECTORS) {
    const diff = angularLonDiff(lon, s.satLon);
    if (diff < minDiff) {
      minDiff = diff;
      best = s;
    }
  }
  return best.id;
}

/** Orthographic projection of (lat, lon) onto the full-disk geostationary image (0..100%). */
function projectOntoDisk(latDeg: number, lonDeg: number, satLonDeg: number): { xPct: number; yPct: number } | null {
  const rad = Math.PI / 180;
  const lat = latDeg * rad;
  const dLon = (((lonDeg - satLonDeg + 180) % 360 + 360) % 360 - 180) * rad;
  // Visible hemisphere check: cos(c) = cos(lat) * cos(dLon) > 0.15
  if (Math.cos(lat) * Math.cos(dLon) < 0.15) return null;
  const x = Math.cos(lat) * Math.sin(dLon);
  const y = Math.sin(lat);
  // Full-disk earth occupies ~91% of the square frame.
  const diskRadiusPct = 45.5;
  return {
    xPct: 50 + x * diskRadiusPct,
    yPct: 50 - y * diskRadiusPct,
  };
}

export function SatelliteImagery(): JSX.Element {
  const { location } = useLocation();
  const pin = useGlobeStore((s) => s.pin);
  const lat = pin?.lat ?? location.lat;
  const lon = pin?.lon ?? location.lon;

  const autoSector = useMemo(() => bestSectorForLon(lon), [lon]);
  const [sectorOverride, setSectorOverride] = useState<Sector | null>(null);
  const [product, setProduct] = useState<Product>('geocolor');
  const [cacheBust, setCacheBust] = useState(() => Date.now());
  const [imgError, setImgError] = useState(false);

  const sector = sectorOverride ?? autoSector;
  const sectorMeta = SECTORS.find((s) => s.id === sector) ?? SECTORS[0]!;

  // Auto-refresh every 10 minutes.
  useEffect(() => {
    const id = window.setInterval(() => setCacheBust(Date.now()), 10 * 60_000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    setImgError(false);
  }, [sector, product, cacheBust]);

  const marker = useMemo(
    () => projectOntoDisk(lat, lon, sectorMeta.satLon),
    [lat, lon, sectorMeta.satLon],
  );

  const imgSrc = `/api/imagery/${sector}/${product}/latest.jpg?t=${Math.floor(cacheBust / 60_000)}`;
  const refreshed = formatShortUtcAndBangkok(cacheBust);

  return (
    <section className="flex flex-col rounded-lg border border-mission-edge bg-mission-panel/60 p-4">
      <header className="mb-2 flex items-center justify-between gap-2">
        <h2 className="font-mono text-xs uppercase tracking-widest text-slate-200">
          Geostationary disk · {sectorMeta.label}
        </h2>
        <StatusBadge status="SNAPSHOT" />
      </header>

      {/* Sector & Spectral Band controls */}
      <div className="mb-2 flex flex-wrap items-center justify-between gap-1.5">
        <div className="flex flex-wrap gap-1">
          {SECTORS.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => setSectorOverride(s.id)}
              aria-pressed={sector === s.id}
              className={`rounded-full border px-2 py-0.5 font-mono text-[10px] ${
                sector === s.id
                  ? 'border-mission-accent bg-mission-accent/15 text-mission-accent'
                  : 'border-mission-edge text-slate-400 hover:bg-mission-edge/40'
              }`}
            >
              {s.label}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap gap-1">
          {PRODUCTS.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => setProduct(p.id)}
              aria-pressed={product === p.id}
              title={p.hint}
              className={`rounded border px-1.5 py-0.5 font-mono text-[9px] uppercase ${
                product === p.id
                  ? 'border-mission-accent bg-mission-accent/15 text-mission-accent'
                  : 'border-mission-edge text-slate-400 hover:bg-mission-edge/40'
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      {imgError ? (
        <FeedFallback
          feedName={`${sectorMeta.label} imagery`}
          message="full-disk image temporarily unavailable"
          onRetry={() => {
            setImgError(false);
            setCacheBust(Date.now());
          }}
        />
      ) : (
        <div className="relative mx-auto aspect-square w-full max-w-[400px] overflow-hidden rounded-full border border-mission-edge bg-black shadow-[inset_0_0_24px_rgba(0,0,0,0.85)]">
          <img
            src={imgSrc}
            alt={`${sectorMeta.label} ${product} full-disk Earth view`}
            onError={() => setImgError(true)}
            className="h-full w-full object-cover"
          />
          {marker ? (
            <div
              className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2"
              style={{ left: `${marker.xPct}%`, top: `${marker.yPct}%` }}
              title={`Observer: ${lat.toFixed(2)}°, ${lon.toFixed(2)}°`}
            >
              <span className="block h-3.5 w-3.5 rounded-full border-2 border-mission-accent bg-mission-accent/30 shadow-[0_0_8px_#38bdf8]" />
            </div>
          ) : null}
        </div>
      )}

      <div className="mt-2 flex items-center justify-between font-mono text-[10px] text-slate-500">
        <span>
          {sectorMeta.region} · {refreshed.utc} · {refreshed.bangkok}
        </span>
        <button
          type="button"
          onClick={() => setCacheBust(Date.now())}
          className="rounded border border-mission-edge px-1.5 py-0.5 text-[9px] uppercase text-slate-300 hover:border-mission-accent hover:text-mission-accent"
        >
          refresh
        </button>
      </div>
    </section>
  );
}
