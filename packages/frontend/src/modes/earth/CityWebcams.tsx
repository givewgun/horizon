import { useMemo, useState } from 'react';
import { useLocation } from '../../context/LocationContext.js';
import { useGlobeStore } from '../../lib/globeStore.js';
import { StatusBadge } from '../../components/common/StatusBadge.js';

interface QuickCity {
  id: string;
  label: string;
  lat: number;
  lon: number;
}

const FEATURED_CITIES: readonly QuickCity[] = [
  { id: 'bkk', label: 'Bangkok', lat: 13.7563, lon: 100.5018 },
  { id: 'tyo', label: 'Tokyo', lat: 35.6762, lon: 139.6503 },
  { id: 'nyc', label: 'New York', lat: 40.7128, lon: -74.006 },
  { id: 'lon', label: 'London', lat: 51.5074, lon: -0.1278 },
  { id: 'rek', label: 'Reykjavik', lat: 64.1466, lon: -21.9426 },
  { id: 'cape', label: 'Cape Canaveral', lat: 28.5618, lon: -80.5772 },
];

export function CityWebcams(): JSX.Element {
  const { location } = useLocation();
  const pin = useGlobeStore((s) => s.pin);
  const [cityOverride, setCityOverride] = useState<QuickCity | null>(null);

  const activeLat = cityOverride?.lat ?? pin?.lat ?? location.lat;
  const activeLon = cityOverride?.lon ?? pin?.lon ?? location.lon;
  const activeLabel =
    cityOverride?.label ??
    pin?.label ??
    location.label ??
    `${activeLat.toFixed(2)}°, ${activeLon.toFixed(2)}°`;

  const src = useMemo(() => {
    const params = new URLSearchParams({
      type: 'map',
      location: 'coordinates',
      metricRain: 'mm',
      metricTemp: '°C',
      metricWind: 'km/h',
      zoom: '7',
      overlay: 'webcams',
      product: 'ecmwf',
      level: 'surface',
      lat: activeLat.toFixed(4),
      lon: activeLon.toFixed(4),
    });
    return `https://embed.windy.com/embed.html?${params.toString()}`;
  }, [activeLat, activeLon]);

  return (
    <section className="flex flex-col rounded-lg border border-mission-edge bg-mission-panel/60 p-4">
      <header className="mb-2 flex items-center justify-between gap-2">
        <h2 className="truncate font-mono text-xs uppercase tracking-widest text-slate-200">
          Live webcams · {activeLabel}
        </h2>
        <StatusBadge status="LIVE" />
      </header>

      <div className="mb-2 flex flex-wrap gap-1">
        <button
          type="button"
          onClick={() => setCityOverride(null)}
          aria-pressed={cityOverride === null}
          className={`rounded-full border px-2 py-0.5 font-mono text-[10px] ${
            cityOverride === null
              ? 'border-mission-accent bg-mission-accent/15 text-mission-accent'
              : 'border-mission-edge text-slate-400 hover:bg-mission-edge/40'
          }`}
        >
          Near me
        </button>
        {FEATURED_CITIES.map((c) => (
          <button
            key={c.id}
            type="button"
            onClick={() => setCityOverride(c)}
            aria-pressed={cityOverride?.id === c.id}
            className={`rounded-full border px-2 py-0.5 font-mono text-[10px] ${
              cityOverride?.id === c.id
                ? 'border-mission-accent bg-mission-accent/15 text-mission-accent'
                : 'border-mission-edge text-slate-400 hover:bg-mission-edge/40'
            }`}
          >
            {c.label}
          </button>
        ))}
      </div>

      <div className="overflow-hidden rounded border border-mission-edge">
        <iframe
          key={src}
          src={src}
          title="Windy webcams"
          className="block h-[400px] w-full border-0"
          loading="lazy"
          referrerPolicy="no-referrer"
        />
      </div>

      <div className="mt-2 flex items-center justify-between font-mono text-[10px] text-slate-500">
        <span>Click any pin on the map to open live cam</span>
        <a
          href={`https://www.windy.com/-Webcams/webcams?${activeLat.toFixed(3)},${activeLon.toFixed(3)},7`}
          target="_blank"
          rel="noopener noreferrer"
          className="text-mission-accent underline"
        >
          Windy Webcams ↗
        </a>
      </div>
    </section>
  );
}
