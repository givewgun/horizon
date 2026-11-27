import { LaunchTracker } from './LaunchTracker.js';
import { SatelliteGlobe } from './SatelliteGlobe.js';
import { NightSky } from './NightSky.js';
import { SpaceWeatherPanel } from './SpaceWeather.js';
import { LiveStreams } from './LiveStreams.js';
import { DeepSpaceOps } from './DeepSpaceOps.js';
import { DsnPanel } from './DsnPanel.js';

/**
 * SPACE mode command layout:
 *   Row 1: Full-width Unified 3D Living Planet Hero (Cesium + Night Lights + Aurora + ISS Cupola POV + Starlink + Quakes/Flights)
 *   Row 2: Launch Tracker · Solar Observatory & Space Weather · Night Sky Planetarium
 *   Row 3: NASA Deep Space Network (DSN Now) · Deep Space Ops (NEO Hill Sphere Radar & Crew)
 *   Row 4: Live Downlink Streams (full width)
 */
export function SpaceMode(): JSX.Element {
  return (
    <div className="flex flex-col gap-4">
      <SatelliteGlobe />
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2 xl:grid-cols-3">
        <LaunchTracker />
        <SpaceWeatherPanel />
        <NightSky />
      </div>
      <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-2">
        <DsnPanel />
        <DeepSpaceOps />
      </div>
      <LiveStreams />
    </div>
  );
}
