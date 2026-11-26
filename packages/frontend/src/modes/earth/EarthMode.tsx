import { LocalForecast } from './LocalForecast.js';
import { WeatherMap } from './WeatherMap.js';
import { AirspaceRadar } from './AirspaceRadar.js';
import { CityWebcams } from './CityWebcams.js';
import { EarthHazardsPanel } from './EarthHazardsPanel.js';

/**
 * EARTH mode planetary operations layout:
 *   Row 1: Full-width Interactive Earth Command Map (Live RainViewer Radar + Live ADS-B Flights + USGS Quakes + EONET + Windy Flow)
 *   Row 2: Visual Local Atmosphere & Air Quality (SVG 24h charts) · Real Live Global Webcams (24/7 streams)
 *   Row 3: Live Overhead Airspace ATC Radar (ADS-B) · Planetary Seismic & Natural Hazards Monitor
 */
export function EarthMode(): JSX.Element {
  return (
    <div className="flex flex-col gap-4">
      <WeatherMap />
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <LocalForecast />
        <CityWebcams />
        <AirspaceRadar />
        <EarthHazardsPanel />
      </div>
    </div>
  );
}
