/**
 * Real Geostationary Full-Disk Weather Satellite Imagery viewer with
 * click-to-expand fullscreen lightbox, auto-sector matching, and
 * orthographic "observer" reticle.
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

function projectOntoDisk(latDeg: number, lonDeg: number, satLonDeg: number): { xPct: number; yPct: number } | null {
  const rad = Math.PI / 180;
  const lat = latDeg * rad;
  const dLon = (((lonDeg - satLonDeg + 180) % 360 + 360) % 360 - 180) * rad;
  if (Math.cos(lat) * Math.cos(dLon) < 0.15) return null;
  const x = Math.cos(lat) * Math.sin(dLon);
  const y = Math.sin(lat);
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
  const [expanded, setExpanded] = useState(false);

  const sector = sectorOverride ?? autoSector;
  const sectorMeta = SECTORS.find((s) => s.id === sector) ?? SECTORS[0]!;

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
    <section className="flex flex-col rounded-xl border border-mission-edge bg-mission-panel/70 p-3.5 shadow-lg sm:p-4">
      <header className="mb-2.5 flex items-center justify-between gap-2">
        <h2 className="font-mono text-xs font-semibold uppercase tracking-widest text-slate-100">
          Geostationary Storm Disk · {sectorMeta.label}
        </h2>
        <StatusBadge status="SNAPSHOT" />
      </header>

      <div className="mb-3 flex flex-wrap items-center justify-between gap-1.5">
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
              className={`rounded border px-2 py-0.5 font-mono text-[9px] uppercase ${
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
        <button
          type="button"
          onClick={() => setExpanded(true)}
          title="Click to inspect full-disk imagery fullscreen"
          className="group relative mx-auto aspect-square w-full max-w-[360px] overflow-hidden rounded-full border border-mission-edge bg-black shadow-[0_0_30px_rgba(56,189,248,0.12)]"
        >
          <img
            src={imgSrc}
            alt={`${sectorMeta.label} ${product} full-disk Earth view`}
            onError={() => setImgError(true)}
            className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
          />
          {marker ? (
            <div
              className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2"
              style={{ left: `${marker.xPct}%`, top: `${marker.yPct}%` }}
            >
              <span className="block h-3.5 w-3.5 rounded-full border-2 border-mission-accent bg-mission-accent/30 shadow-[0_0_10px_#38bdf8]" />
            </div>
          ) : null}
          <span className="absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full bg-black/70 px-2.5 py-0.5 font-mono text-[9px] uppercase text-slate-300 opacity-0 transition-opacity group-hover:opacity-100">
            click to zoom
          </span>
        </button>
      )}

      <div className="mt-3 flex items-center justify-between font-mono text-[10px] text-slate-500">
        <span>
          {sectorMeta.region} · {refreshed.utc} · {refreshed.bangkok}
        </span>
        <button
          type="button"
          onClick={() => setCacheBust(Date.now())}
          className="rounded border border-mission-edge px-2 py-0.5 text-[9px] uppercase text-slate-300 hover:border-mission-accent hover:text-mission-accent"
        >
          refresh
        </button>
      </div>

      {expanded ? (
        <div
          role="dialog"
          aria-label="Fullscreen geostationary satellite disk"
          onClick={() => setExpanded(false)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/90 p-4 backdrop-blur-sm"
        >
          <div className="relative max-h-[90vh] max-w-[90vh]" onClick={(e) => e.stopPropagation()}>
            <img
              src={imgSrc}
              alt={`${sectorMeta.label} full-disk zoomed`}
              className="max-h-[86vh] w-auto rounded-lg border border-mission-edge object-contain"
            />
            <button
              type="button"
              onClick={() => setExpanded(false)}
              className="absolute right-2 top-2 rounded-md border border-mission-edge bg-mission-panel/90 px-2.5 py-1 font-mono text-xs text-slate-100 hover:bg-mission-edge"
            >
              close ✕
            </button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
