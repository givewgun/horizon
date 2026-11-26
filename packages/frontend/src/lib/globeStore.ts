/**
 * Cross-panel state for the 3D globe and Mission Control HUD.
 * Coordinates surface pins, active satellite groups, selected/followed satellite,
 * camera fly-to commands (from LaunchTracker / Hazards), overlays, time warp,
 * and reduced-motion mode.
 */

import { create } from 'zustand';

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
  /** Lock camera to selected satellite. */
  followSat: boolean;
  setFollowSat: (v: boolean) => void;
  /** One-shot camera fly-to target (e.g. from LaunchTracker pad button). */
  flyToTarget: FlyToTarget | null;
  requestFlyTo: (t: Omit<FlyToTarget, 'ts'>) => void;
  /** Visual overlays */
  showFootprints: boolean;
  toggleFootprints: () => void;
  showLaunchPads: boolean;
  toggleLaunchPads: () => void;
  showStarlink: boolean;
  toggleStarlink: () => void;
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
  setSelectedSat: (catnr) => set({ selectedSat: catnr, followSat: false }),
  followSat: false,
  setFollowSat: (v) => set({ followSat: v }),
  flyToTarget: null,
  requestFlyTo: (t) => set({ flyToTarget: { ...t, ts: Date.now() }, followSat: false }),
  showFootprints: true,
  toggleFootprints: () => set((s) => ({ showFootprints: !s.showFootprints })),
  showLaunchPads: true,
  toggleLaunchPads: () => set((s) => ({ showLaunchPads: !s.showLaunchPads })),
  showStarlink: false,
  toggleStarlink: () => set((s) => ({ showStarlink: !s.showStarlink })),
  timeOffsetMin: 0,
  setTimeOffsetMin: (min) => set({ timeOffsetMin: min }),
  reducedMotion: detectReducedMotion(),
  toggleReducedMotion: () => set((s) => ({ reducedMotion: !s.reducedMotion })),
  issTelemetry: null,
  setIssTelemetry: (t) => set({ issTelemetry: t }),
}));
