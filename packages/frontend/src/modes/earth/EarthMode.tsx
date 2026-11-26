import { LocalForecast } from './LocalForecast.js';
import { WeatherMap } from './WeatherMap.js';
import { SatelliteImagery } from './SatelliteImagery.js';
import { CityWebcams } from './CityWebcams.js';
import { EarthHazardsPanel } from './EarthHazardsPanel.js';

/**
 * EARTH mode planetary operations layout:
 *   Row 1: Atmospheric Map (2 cols on xl) + Geostationary Full-Disk Satellite (1 col)
 *   Row 2: Local Atmosphere & AQI · Planetary Hazards (USGS + EONET) · Live Webcams
 */
export function EarthMode(): JSX.Element {
  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <div className="xl:col-span-2">
          <WeatherMap />
        </div>
        <SatelliteImagery />
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 xl:grid-cols-3">
        <LocalForecast />
        <EarthHazardsPanel />
        <CityWebcams />
      </div>
    </div>
  );
}
