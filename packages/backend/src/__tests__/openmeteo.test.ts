import { describe, expect, it } from 'vitest';
import { localIsoToUtc, normalizeForecast } from '../proxy/openmeteo.js';

describe('OpenMeteo normalizer', () => {
  it('converts naive local ISO timestamps to true UTC using utc_offset_seconds', () => {
    // Bangkok is UTC+7 (+25200s): 2026-11-26T21:00 local == 2026-11-26T14:00:00.000Z
    expect(localIsoToUtc('2026-11-26T21:00', 25200)).toBe('2026-11-26T14:00:00.000Z');
    // New York EST UTC-5 (-18000s): 2026-11-26T10:00 local == 2026-11-26T15:00:00.000Z
    expect(localIsoToUtc('2026-11-26T10:00', -18000)).toBe('2026-11-26T15:00:00.000Z');
  });

  it('slices the NEXT 24 hours from current.time rather than midnight 00:00', () => {
    const times: string[] = [];
    const temps: number[] = [];
    const precips: number[] = [];
    for (let day = 26; day <= 27; day += 1) {
      for (let h = 0; h < 24; h += 1) {
        times.push(`2026-11-${day}T${String(h).padStart(2, '0')}:00`);
        temps.push(20 + h * 0.5);
        precips.push(h * 2);
      }
    }

    const out = normalizeForecast(
      13.7563,
      100.5018,
      {
        latitude: 13.75,
        longitude: 100.5,
        timezone: 'Asia/Bangkok',
        utc_offset_seconds: 25200,
        current: {
          time: '2026-11-26T21:15',
          temperature_2m: 29.4,
          apparent_temperature: 33.1,
          relative_humidity_2m: 74,
          surface_pressure: 1009.5,
          cloud_cover: 40,
          wind_speed_10m: 12.3,
          wind_direction_10m: 185,
          weather_code: 2,
          is_day: 0,
        },
        hourly: {
          time: times,
          temperature_2m: temps,
          precipitation_probability: precips,
        },
        daily: {
          time: ['2026-11-26', '2026-11-27'],
          weather_code: [2, 61],
          temperature_2m_max: [33, 31],
          temperature_2m_min: [24, 23],
          sunrise: ['2026-11-26T06:22', '2026-11-27T06:23'],
          sunset: ['2026-11-26T17:48', '2026-11-27T17:48'],
        },
      },
      { usAqi: 68, pm25: 19.4, pm10: 32.1, uvIndex: 0 },
    );

    expect(out.hourly).toHaveLength(24);
    // First hourly point should be 21:00 local (14:00Z), NOT 00:00 local!
    expect(out.hourly[0]!.at).toBe('2026-11-26T14:00:00.000Z');
    expect(out.current.apparentTemperatureC).toBe(33.1);
    expect(out.current.humidityPct).toBe(74);
    expect(out.current.pressureHpa).toBe(1009.5);
    expect(out.airQuality?.usAqi).toBe(68);
    expect(out.daily[0]!.sunrise).toBe('2026-11-25T23:22:00.000Z');
  });
});
