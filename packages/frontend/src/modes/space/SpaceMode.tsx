import { LaunchTracker } from './LaunchTracker.js';
import { SatelliteGlobe } from './SatelliteGlobe.js';
import { NightSky } from './NightSky.js';
import { SpaceWeatherPanel } from './SpaceWeather.js';
import { LiveStreams } from './LiveStreams.js';
import { DeepSpaceOps } from './DeepSpaceOps.js';

/**
 * SPACE mode command layout:
 *   Row 1: Full-width 3D Cesium Satellite Globe hero (ESRI Satellite / Dark / Streets + Starlink Swarm)
 *   Row 2: Launch Tracker · Space Weather · Night Sky Planetarium
 *   Row 3: Live Downlink Streams (2 cols on xl) · Deep Space Ops (JPL NEOs & Crew)
 */
export function SpaceMode(): JSX.Element {
  return (
    <div className="flex flex-col gap-4">
      <SatelliteGlobe />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 xl:grid-cols-3">
        <LaunchTracker />
        <SpaceWeatherPanel />
        <NightSky />
        <div className="lg:col-span-2">
          <LiveStreams />
        </div>
        <DeepSpaceOps />
      </div>
    </div>
  );
}
