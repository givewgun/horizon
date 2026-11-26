/**
 * Verified active preset satellite catalog for the 3D globe.
 * All NORAD catalog numbers verified live against CelesTrak GP feeds.
 */

import type { SatGroupId } from './globeStore.js';

export interface SatPreset {
  catnr: number;
  label: string;
  /** Tailwind-ish hex used for the marker, label, and ground track. */
  color: string;
  regime: 'LEO' | 'MEO' | 'GEO' | 'HEO';
  role: string;
}

export const SAT_GROUPS: Record<SatGroupId, { title: string; sats: SatPreset[] }> = {
  stations: {
    title: 'Space stations',
    sats: [
      { catnr: 25544, label: 'ISS', color: '#22c55e', regime: 'LEO', role: 'International Space Station' },
      { catnr: 48274, label: 'Tiangong', color: '#f97316', regime: 'LEO', role: 'Chinese Space Station (Tianhe)' },
    ],
  },
  observatories: {
    title: 'Observatories',
    sats: [
      { catnr: 20580, label: 'Hubble', color: '#38bdf8', regime: 'LEO', role: 'Optical/UV Space Telescope' },
      { catnr: 25867, label: 'Chandra', color: '#c084fc', regime: 'HEO', role: 'X-ray Observatory' },
      { catnr: 33053, label: 'Fermi', color: '#fbbf24', regime: 'LEO', role: 'Gamma-ray Space Telescope' },
      { catnr: 25989, label: 'XMM-Newton', color: '#e879f9', regime: 'HEO', role: 'ESA X-ray Multi-Mirror' },
    ],
  },
  weather: {
    title: 'Weather sats',
    sats: [
      { catnr: 41836, label: 'Himawari-9', color: '#38bdf8', regime: 'GEO', role: 'JMA Asia-Pacific GEO' },
      { catnr: 60133, label: 'GOES-19', color: '#60a5fa', regime: 'GEO', role: 'NOAA GOES-East Operational' },
      { catnr: 51850, label: 'GOES-18', color: '#60a5fa', regime: 'GEO', role: 'NOAA GOES-West Operational' },
      { catnr: 43013, label: 'NOAA-20', color: '#93c5fd', regime: 'LEO', role: 'Polar Weather (JPSS-1)' },
      { catnr: 37849, label: 'Suomi NPP', color: '#93c5fd', regime: 'LEO', role: 'Polar Weather & Night Lights' },
    ],
  },
  earthObs: {
    title: 'Earth observation',
    sats: [
      { catnr: 25994, label: 'Terra', color: '#a3e635', regime: 'LEO', role: 'NASA EOS Flagship' },
      { catnr: 27424, label: 'Aqua', color: '#a3e635', regime: 'LEO', role: 'Water Cycle & Climate' },
      { catnr: 28376, label: 'Aura', color: '#bef264', regime: 'LEO', role: 'Atmospheric Chemistry' },
      { catnr: 49260, label: 'Landsat-9', color: '#84cc16', regime: 'LEO', role: 'Multispectral Land Imaging' },
      { catnr: 40697, label: 'Sentinel-2A', color: '#65a30d', regime: 'LEO', role: 'Copernicus Optical Imaging' },
    ],
  },
  navigation: {
    title: 'Navigation',
    sats: [
      { catnr: 48859, label: 'GPS III-05', color: '#f472b6', regime: 'MEO', role: 'GPS Block III Navigation' },
      { catnr: 41019, label: 'GPS IIF-12', color: '#f472b6', regime: 'MEO', role: 'GPS Block IIF' },
      { catnr: 39741, label: 'GPS IIF-6', color: '#f472b6', regime: 'MEO', role: 'GPS Block IIF' },
      { catnr: 32711, label: 'GPS IIR-19', color: '#f472b6', regime: 'MEO', role: 'GPS Block IIR-M' },
    ],
  },
};

export const ALL_PRESETS: SatPreset[] = Object.values(SAT_GROUPS).flatMap((g) => g.sats);

export function presetByCatnr(catnr: number): SatPreset | undefined {
  return ALL_PRESETS.find((p) => p.catnr === catnr);
}
