/**
 * Geostationary full-disk satellite imagery proxy.
 *
 * Hides upstream CDN details (NESDIS GOES-19 East / GOES-18 West, CIRA & BoM
 * Himawari-9) and returns the latest full-disk image as a same-origin binary
 * response with 5-minute caching and multi-mirror failover.
 */

import { TtlCache } from './cache.js';
import { UpstreamError } from './http.js';

const IMAGE_TTL_MS = 5 * 60 * 1000;

export type ImagerySector = 'goes-east' | 'goes-west' | 'himawari';
export type ImageryProduct = 'geocolor' | 'ir' | 'wv';

interface UpstreamSpec {
  urls: string[];
  contentType: string;
}

// GOES-19 became operational GOES-East in April 2025 (replacing GOES-16).
// Each sector/product defines ordered fallback mirrors for resilience.
const URL_MAP: Record<ImagerySector, Record<ImageryProduct, UpstreamSpec>> = {
  'goes-east': {
    geocolor: {
      urls: [
        'https://cdn.star.nesdis.noaa.gov/GOES19/ABI/FD/GEOCOLOR/1808x1808.jpg',
        'https://cdn.star.nesdis.noaa.gov/GOES16/ABI/FD/GEOCOLOR/1808x1808.jpg',
      ],
      contentType: 'image/jpeg',
    },
    ir: {
      urls: [
        'https://cdn.star.nesdis.noaa.gov/GOES19/ABI/FD/13/1808x1808.jpg',
        'https://cdn.star.nesdis.noaa.gov/GOES16/ABI/FD/13/1808x1808.jpg',
      ],
      contentType: 'image/jpeg',
    },
    wv: {
      urls: [
        'https://cdn.star.nesdis.noaa.gov/GOES19/ABI/FD/09/1808x1808.jpg',
        'https://cdn.star.nesdis.noaa.gov/GOES16/ABI/FD/09/1808x1808.jpg',
      ],
      contentType: 'image/jpeg',
    },
  },
  'goes-west': {
    geocolor: {
      urls: ['https://cdn.star.nesdis.noaa.gov/GOES18/ABI/FD/GEOCOLOR/1808x1808.jpg'],
      contentType: 'image/jpeg',
    },
    ir: {
      urls: ['https://cdn.star.nesdis.noaa.gov/GOES18/ABI/FD/13/1808x1808.jpg'],
      contentType: 'image/jpeg',
    },
    wv: {
      urls: ['https://cdn.star.nesdis.noaa.gov/GOES18/ABI/FD/09/1808x1808.jpg'],
      contentType: 'image/jpeg',
    },
  },
  himawari: {
    geocolor: {
      urls: [
        'https://rammb.cira.colostate.edu/ramsdis/online/images/latest/himawari-8/full_disk_ahi_true_color.jpg',
        'https://www.bom.gov.au/gms/IDE00135.jpg',
      ],
      contentType: 'image/jpeg',
    },
    ir: {
      urls: [
        'https://rammb.cira.colostate.edu/ramsdis/online/images/latest/himawari-8/full_disk_ahi_infrared.jpg',
        'https://www.bom.gov.au/gms/IDE00135.jpg',
      ],
      contentType: 'image/jpeg',
    },
    wv: {
      urls: [
        'https://rammb.cira.colostate.edu/ramsdis/online/images/latest/himawari-8/full_disk_ahi_water_vapor.jpg',
        'https://www.bom.gov.au/gms/IDE00135.jpg',
      ],
      contentType: 'image/jpeg',
    },
  },
};

export interface ImageryResult {
  bytes: Buffer;
  contentType: string;
}

const BROWSER_UA =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

export class ImageryClient {
  private cache = new TtlCache<ImageryResult>(IMAGE_TTL_MS, 20);

  async latest(
    sector: ImagerySector,
    product: ImageryProduct,
  ): Promise<{ data: ImageryResult; ageMs: number }> {
    const spec = URL_MAP[sector]?.[product];
    if (!spec) {
      throw new UpstreamError(`unknown sector/product: ${sector}/${product}`);
    }
    const key = `${sector}:${product}`;
    return this.cache.get(key, async () => {
      let lastErr: unknown;
      for (const url of spec.urls) {
        const ac = new AbortController();
        const t = setTimeout(() => ac.abort(), 12_000);
        try {
          const res = await fetch(url, {
            method: 'GET',
            headers: { 'User-Agent': BROWSER_UA, Accept: 'image/*' },
            signal: ac.signal,
          });
          if (!res.ok) {
            lastErr = new UpstreamError(
              `imagery upstream ${res.status} ${res.statusText}`,
              res.status,
              url,
            );
            continue;
          }
          const buf = Buffer.from(await res.arrayBuffer());
          if (buf.length < 1024) {
            lastErr = new UpstreamError('imagery payload too small', undefined, url);
            continue;
          }
          const ct = res.headers.get('content-type') ?? spec.contentType;
          return { bytes: buf, contentType: ct.split(';')[0]!.trim() || spec.contentType };
        } catch (err) {
          lastErr = err;
        } finally {
          clearTimeout(t);
        }
      }
      throw lastErr instanceof Error
        ? lastErr
        : new UpstreamError(`all imagery mirrors failed for ${sector}/${product}`);
    });
  }

  lastGood(
    sector: ImagerySector,
    product: ImageryProduct,
  ): { data: ImageryResult; ageMs: number } | undefined {
    return this.cache.lastGood(`${sector}:${product}`);
  }
}
