import { useMemo, useState } from 'react';
import { useLocation } from '../../context/LocationContext.js';
import { useGlobeStore } from '../../lib/globeStore.js';
import { StatusBadge } from '../../components/common/StatusBadge.js';

type WindyOverlay = 'wind' | 'rain' | 'temp' | 'clouds' | 'pressure' | 'waves' | 'cosc';

const OVERLAYS: ReadonlyArray<{ id: WindyOverlay; label: string }> = [
  { id: 'wind', label: 'Wind' },
  { id: 'rain', label: 'Rain & Thunder' },
  { id: 'temp', label: 'Temp' },
  { id: 'clouds', label: 'Clouds' },
  { id: 'pressure', label: 'Pressure' },
  { id: 'waves', label: 'Waves' },
  { id: 'cosc', label: 'CO / Air' },
];

export function WeatherMap(): JSX.Element {
  const { location } = useLocation();
  const pin = useGlobeStore((s) => s.pin);
  const lat = pin?.lat ?? location.lat;
  const lon = pin?.lon ?? location.lon;
  const label = pin
    ? pin.label ?? `${pin.lat.toFixed(2)}°, ${pin.lon.toFixed(2)}°`
    : (location.label ?? `${location.lat.toFixed(2)}°, ${location.lon.toFixed(2)}°`);

  const [overlay, setOverlay] = useState<WindyOverlay>('wind');
  const [zoom, setZoom] = useState<number>(5);

  const src = useMemo(() => {
    const params = new URLSearchParams({
      type: 'map',
      location: 'coordinates',
      metricRain: 'mm',
      metricTemp: '°C',
      metricWind: 'km/h',
      zoom: String(zoom),
      overlay,
      product: 'ecmwf',
      level: 'surface',
      lat: lat.toFixed(4),
      lon: lon.toFixed(4),
    });
    return `https://embed.windy.com/embed.html?${params.toString()}`;
  }, [lat, lon, overlay, zoom]);

  return (
    <section className="flex flex-col rounded-lg border border-mission-edge bg-mission-panel/60 p-4">
      <header className="mb-2 flex items-center justify-between gap-2">
        <h2 className="font-mono text-xs uppercase tracking-widest text-slate-200">
          Atmospheric map · ECMWF · {label}
        </h2>
        <StatusBadge status="REALTIME" />
      </header>

      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1">
          {OVERLAYS.map((ov) => (
            <button
              key={ov.id}
              type="button"
              onClick={() => setOverlay(ov.id)}
              aria-pressed={overlay === ov.id}
              className={`rounded-full border px-2 py-0.5 font-mono text-[10px] uppercase tracking-wider ${
                overlay === ov.id
                  ? 'border-mission-accent bg-mission-accent/15 text-mission-accent'
                  : 'border-mission-edge text-slate-400 hover:bg-mission-edge/40'
              }`}
            >
              {ov.label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-1 font-mono text-[10px]">
          {[
            { z: 4, label: 'Global' },
            { z: 6, label: 'Region' },
            { z: 9, label: 'Metro' },
          ].map((preset) => (
            <button
              key={preset.z}
              type="button"
              onClick={() => setZoom(preset.z)}
              aria-pressed={zoom === preset.z}
              className={`rounded border px-1.5 py-0.5 text-[9px] uppercase ${
                zoom === preset.z
                  ? 'border-mission-accent bg-mission-accent/15 text-mission-accent'
                  : 'border-mission-edge text-slate-400 hover:bg-mission-edge/40'
              }`}
            >
              {preset.label}
            </button>
          ))}
        </div>
      </div>

      <div className="overflow-hidden rounded border border-mission-edge">
        <iframe
          key={src}
          src={src}
          title="Windy weather map"
          className="block h-[400px] w-full border-0"
          loading="lazy"
          referrerPolicy="no-referrer"
        />
      </div>

      <div className="mt-2 flex items-center justify-between font-mono text-[10px] text-slate-500">
        <span>ECMWF synoptic model · click anywhere on map for point forecast</span>
        <a
          href={`https://www.windy.com/?${lat.toFixed(3)},${lon.toFixed(3)},${zoom}`}
          target="_blank"
          rel="noopener noreferrer"
          className="text-mission-accent underline"
        >
          open full Windy ↗
        </a>
      </div>
    </section>
  );
}
