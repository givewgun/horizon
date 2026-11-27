/**
 * Cross-panel state for the 3D Living Planet globe and Mission Control HUD.
 * Coordinates surface pins, active satellite groups, selected/followed/Cupola-POV
 * satellite, camera fly-to commands, Unified Earth overlays (Night Lights, Aurora
 * Oval, Quakes, Live Flights, Rain Radar, DSN Stations), time warp, Fullscreen
 * Theater mode, Autopilot wallboard tour, Launch Theater, and Web Audio soundscape.
 */

import { create } from 'zustand';
import { soundscape } from './soundscape.js';

export interface GlobePin {
  lat: number;
  lon: number;
  label?: string;
}

export interface FlyToTarget {
  lat: number;
  lon: number;
  altM?: number;
  label?: string;
  ts: number;
}

export type CameraMode = 'free' | 'follow' | 'cupola';

export interface LiveSatTelemetry {
  catnr: number;
  label: string;
  lat: number;
  lon: number;
  altKm: number;
  velocityKms: number;
  periodMin: number;
  footprintKm: number;
  elevationDeg?: number;
  azimuthDeg?: number;
  rangeKm?: number;
  /** True when the spacecraft is currently sunlit (not in Earth's umbra). */
  inSunlight?: boolean;
  /** Minutes until the next orbital sunrise or sunset transition. */
  nextTerminatorMin?: number;
  /** Whether the next transition is a sunrise or sunset. */
  nextTerminatorKind?: 'sunrise' | 'sunset';
}

export type SatGroupId =
  | 'stations'
  | 'observatories'
  | 'weather'
  | 'earthObs'
  | 'navigation';

function detectReducedMotion(): boolean {
  try {
    return (
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    );
  } catch {
    return false;
  }
}

interface GlobeState {
  pin: GlobePin | null;
  setPin: (p: GlobePin | null) => void;
  groups: Record<SatGroupId, boolean>;
  toggleGroup: (id: SatGroupId) => void;
  /** Extra NORAD ids the user typed in. */
  extras: number[];
  addExtra: (catnr: number) => void;
  removeExtra: (catnr: number) => void;
  /** Currently inspected satellite NORAD id. */
  selectedSat: number | null;
  setSelectedSat: (catnr: number | null) => void;
  /** Legacy boolean kept in sync with cameraMode !== 'free'. */
  followSat: boolean;
  setFollowSat: (v: boolean) => void;
  /** Camera tracking mode: free orbit, top-down follow, or ISS Cupola forward POV. */
  cameraMode: CameraMode;
  setCameraMode: (m: CameraMode) => void;
  /** One-shot camera fly-to target (e.g. from LaunchTracker / DSN / Hazards). */
  flyToTarget: FlyToTarget | null;
  requestFlyTo: (t: Omit<FlyToTarget, 'ts'>) => void;
  /** Visual & Unified Living Planet overlays */
  showFootprints: boolean;
  toggleFootprints: () => void;
  showLaunchPads: boolean;
  toggleLaunchPads: () => void;
  showStarlink: boolean;
  toggleStarlink: () => void;
  showNightLights: boolean;
  toggleNightLights: () => void;
  showAurora: boolean;
  toggleAurora: () => void;
  showGlobeQuakes: boolean;
  toggleGlobeQuakes: () => void;
  showGlobeFlights: boolean;
  toggleGlobeFlights: () => void;
  showGlobeRadar: boolean;
  toggleGlobeRadar: () => void;
  showDsnStations: boolean;
  toggleDsnStations: () => void;
  /** Full-bleed Glass Cockpit Theater mode for the 3D Globe */
  theaterMode: boolean;
  setTheaterMode: (v: boolean) => void;
  toggleTheaterMode: () => void;
  /** Wallboard Autopilot tour mode */
  autopilot: boolean;
  autopilotLabel: string | null;
  setAutopilot: (v: boolean) => void;
  setAutopilotLabel: (label: string | null) => void;
  /** SpaceX Launch Battle Stations Theater modal */
  launchTheaterOpen: boolean;
  setLaunchTheaterOpen: (v: boolean) => void;
  /** Opt-in Web Audio telemetry soundscape */
  soundEnabled: boolean;
  toggleSound: () => void;
  /** Orbital time-warp offset in minutes (-120..+360). 0 = live now. */
  timeOffsetMin: number;
  setTimeOffsetMin: (min: number) => void;
  /** Reduced-motion performance mode (slower ticks, simpler tracks). */
  reducedMotion: boolean;
  toggleReducedMotion: () => void;
  /** Latest ISS position for header telemetry ribbon. */
  issTelemetry: LiveSatTelemetry | null;
  setIssTelemetry: (t: LiveSatTelemetry | null) => void;
}

export const useGlobeStore = create<GlobeState>((set) => ({
  pin: null,
  setPin: (p) => set({ pin: p }),
  groups: {
    stations: true,
    observatories: true,
    weather: false,
    earthObs: false,
    navigation: false,
  },
  toggleGroup: (id) =>
    set((s) => ({ groups: { ...s.groups, [id]: !s.groups[id] } })),
  extras: [],
  addExtra: (catnr) =>
    set((s) =>
      s.extras.includes(catnr) ? s : { extras: [...s.extras, catnr] },
    ),
  removeExtra: (catnr) =>
    set((s) => ({
      extras: s.extras.filter((n) => n !== catnr),
      selectedSat: s.selectedSat === catnr ? null : s.selectedSat,
    })),
  selectedSat: 25544,
  setSelectedSat: (catnr) => set({ selectedSat: catnr, followSat: false, cameraMode: 'free' }),
  followSat: false,
  setFollowSat: (v) => set({ followSat: v, cameraMode: v ? 'follow' : 'free' }),
  cameraMode: 'free',
  setCameraMode: (m) => {
    if (m !== 'free') soundscape.playLockChirp();
    set({ cameraMode: m, followSat: m !== 'free' });
  },
  flyToTarget: null,
  requestFlyTo: (t) => {
    soundscape.playRadarPing();
    set({ flyToTarget: { ...t, ts: Date.now() }, followSat: false, cameraMode: 'free' });
  },
  showFootprints: true,
  toggleFootprints: () => set((s) => ({ showFootprints: !s.showFootprints })),
  showLaunchPads: true,
  toggleLaunchPads: () => set((s) => ({ showLaunchPads: !s.showLaunchPads })),
  showStarlink: false,
  toggleStarlink: () => set((s) => ({ showStarlink: !s.showStarlink })),
  showNightLights: true,
  toggleNightLights: () => set((s) => ({ showNightLights: !s.showNightLights })),
  showAurora: true,
  toggleAurora: () => set((s) => ({ showAurora: !s.showAurora })),
  showGlobeQuakes: true,
  toggleGlobeQuakes: () => set((s) => ({ showGlobeQuakes: !s.showGlobeQuakes })),
  showGlobeFlights: false,
  toggleGlobeFlights: () => set((s) => ({ showGlobeFlights: !s.showGlobeFlights })),
  showGlobeRadar: false,
  toggleGlobeRadar: () => set((s) => ({ showGlobeRadar: !s.showGlobeRadar })),
  showDsnStations: true,
  toggleDsnStations: () => set((s) => ({ showDsnStations: !s.showDsnStations })),
  theaterMode: false,
  setTheaterMode: (v) => set({ theaterMode: v }),
  toggleTheaterMode: () => set((s) => ({ theaterMode: !s.theaterMode })),
  autopilot: false,
  autopilotLabel: null,
  setAutopilot: (v) => {
    if (v) soundscape.playLockChirp();
    set({ autopilot: v, autopilotLabel: v ? 'Initializing mission tour…' : null });
  },
  setAutopilotLabel: (label) => set({ autopilotLabel: label }),
  launchTheaterOpen: false,
  setLaunchTheaterOpen: (v) => {
    if (v) soundscape.playLockChirp();
    set({ launchTheaterOpen: v });
  },
  soundEnabled: false,
  toggleSound: () =>
    set((s) => {
      const next = !s.soundEnabled;
      soundscape.setEnabled(next);
      return { soundEnabled: next };
    }),
  timeOffsetMin: 0,
  setTimeOffsetMin: (min) => set({ timeOffsetMin: min }),
  reducedMotion: detectReducedMotion(),
  toggleReducedMotion: () => set((s) => ({ reducedMotion: !s.reducedMotion })),
  issTelemetry: null,
  setIssTelemetry: (t) => set({ issTelemetry: t }),
}));
