/**
 * Geospatial overlays for Earth Command Map:
 *   1. Real-time Solar Terminator (night hemisphere polygon + golden twilight curve)
 *   2. Major Global Tectonic Plate Boundaries (Ring of Fire, Mid-Atlantic Ridge,
 *      Alpine-Himalayan Belt, San Andreas, East African Rift, etc.)
 */

export interface GeoJsonFeatureCollection {
  type: 'FeatureCollection';
  features: Array<{
    type: 'Feature';
    geometry:
      | { type: 'Polygon'; coordinates: number[][][] }
      | { type: 'LineString'; coordinates: number[][] };
    properties: Record<string, string | number>;
  }>;
}

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

/** Compute subsolar point (lat, lon in degrees) for a given UTC Date. */
export function subsolarPoint(date: Date): { lat: number; lon: number } {
  const jd = date.getTime() / 86_400_000 + 2440587.5;
  const n = jd - 2451545.0;
  const L = (280.46 + 0.9856474 * n) % 360;
  const g = ((357.528 + 0.9856003 * n) % 360) * DEG2RAD;
  const lambda = (L + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * DEG2RAD;
  const epsilon = (23.439 - 0.0000004 * n) * DEG2RAD;

  const sinDec = Math.sin(epsilon) * Math.sin(lambda);
  const lat = Math.asin(Math.max(-1, Math.min(1, sinDec))) * RAD2DEG;

  const ra = Math.atan2(Math.cos(epsilon) * Math.sin(lambda), Math.cos(lambda)) * RAD2DEG;
  const gmst = (280.46061837 + 360.98564736629 * n) % 360;
  let lon = (ra - gmst) % 360;
  if (lon > 180) lon -= 360;
  if (lon < -180) lon += 360;
  return { lat, lon };
}

/**
 * Build GeoJSON for the night-side shadow polygon and the solar terminator curve.
 */
export function solarTerminatorGeoJson(date: Date): {
  night: GeoJsonFeatureCollection;
  line: GeoJsonFeatureCollection;
} {
  const { lat: decDeg, lon: sunLon } = subsolarPoint(date);
  const decRad = decDeg * DEG2RAD;
  const tanDec = Math.abs(Math.tan(decRad)) < 1e-4 ? (decDeg >= 0 ? 1e-4 : -1e-4) : Math.tan(decRad);

  const curve: number[][] = [];
  for (let lon = -180; lon <= 180; lon += 2) {
    const ha = (lon - sunLon) * DEG2RAD;
    const lat = Math.atan(-Math.cos(ha) / tanDec) * RAD2DEG;
    curve.push([lon, Math.max(-85, Math.min(85, lat))]);
  }

  // Close the night hemisphere toward the winter pole
  const nightPoleLat = decDeg >= 0 ? -85 : 85;
  const ring: number[][] = [...curve, [180, nightPoleLat], [-180, nightPoleLat], curve[0]!];

  return {
    night: {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          geometry: { type: 'Polygon', coordinates: [ring] },
          properties: { kind: 'night' },
        },
      ],
    },
    line: {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          geometry: { type: 'LineString', coordinates: curve },
          properties: { kind: 'terminator' },
        },
      ],
    },
  };
}

/**
 * Compact, accurate major global tectonic plate boundary segments (Ring of Fire,
 * Mid-Atlantic Ridge, Alpine-Himalayan Belt, Indian Ocean Ridges, East African Rift).
 */
const PLATE_SEGMENTS: Array<{ name: string; coords: number[][] }> = [
  {
    name: 'Pacific Ring of Fire (West)',
    coords: [
      [-175, -45], [-178, -36], [-175, -24], [-173, -15], [176, -15], [168, -20],
      [165, -11], [154, -6], [142, -3], [134, 2], [127, 8], [122, 16], [121, 24],
      [129, 30], [138, 35], [143, 41], [151, 46], [160, 53], [168, 55], [179, 52],
    ],
  },
  {
    name: 'Aleutian & Pacific-North America',
    coords: [
      [-180, 52], [-170, 52], [-158, 56], [-147, 60], [-136, 57], [-130, 50],
      [-125, 42], [-122, 37], [-116, 32], [-110, 24], [-105, 19], [-96, 15],
      [-86, 10], [-80, 5], [-81, -4], [-76, -14], [-71, -24], [-72, -36], [-75, -46],
    ],
  },
  {
    name: 'Sunda / Indonesia / Sumatra Arc',
    coords: [
      [92, 18], [94, 10], [97, 2], [103, -5], [110, -9], [120, -10], [128, -7], [131, -3],
    ],
  },
  {
    name: 'Mid-Atlantic Ridge',
    coords: [
      [-15, 72], [-20, 64], [-28, 56], [-32, 46], [-28, 38], [-38, 30], [-45, 20],
      [-44, 10], [-32, 2], [-14, -2], [-13, -15], [-14, -28], [-16, -42], [-8, -54],
    ],
  },
  {
    name: 'Alpine-Himalayan Belt',
    coords: [
      [-12, 36], [0, 36], [12, 38], [22, 37], [30, 38], [40, 39], [50, 35],
      [60, 29], [70, 34], [78, 32], [86, 28], [94, 27], [96, 21], [92, 18],
    ],
  },
  {
    name: 'East African Rift & Red Sea',
    coords: [
      [35, 30], [38, 22], [42, 14], [40, 8], [36, 0], [34, -10], [35, -20],
    ],
  },
  {
    name: 'Indian & Antarctic Ridges',
    coords: [
      [44, 12], [56, 14], [64, 5], [68, -10], [70, -25], [85, -36], [110, -48],
      [140, -54], [166, -50], [176, -45],
    ],
  },
  {
    name: 'East Pacific Rise & Nazca',
    coords: [
      [-104, 18], [-105, 8], [-102, 0], [-108, -12], [-114, -24], [-112, -36],
      [-118, -52], [-145, -62], [-175, -64],
    ],
  },
  {
    name: 'Caribbean Arc',
    coords: [
      [-88, 16], [-78, 19], [-68, 19], [-60, 15], [-61, 10], [-72, 11], [-80, 9],
    ],
  },
];

export const TECTONIC_PLATES_GEOJSON: GeoJsonFeatureCollection = {
  type: 'FeatureCollection',
  features: PLATE_SEGMENTS.map((seg) => ({
    type: 'Feature',
    geometry: {
      type: 'LineString',
      coordinates: seg.coords,
    },
    properties: { name: seg.name },
  })),
};
