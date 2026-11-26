/**
 * Thin fetch wrapper: timeout, JSON/text parse, Prometheus metrics, descriptive errors.
 */

import { upstreamDuration, upstreamRequests } from '../instrumentation/metrics.js';

export interface FetchOpts {
  headers?: Record<string, string>;
  timeoutMs?: number;
  accept?: 'json' | 'text';
}

export class UpstreamError extends Error {
  constructor(
    message: string,
    public readonly status?: number,
    public readonly upstream?: string,
  ) {
    super(message);
    this.name = 'UpstreamError';
  }
}

function hostLabel(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return 'unknown';
  }
}

export async function fetchUpstream(
  url: string,
  opts: FetchOpts = {},
): Promise<unknown> {
  const timeout = opts.timeoutMs ?? 8000;
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), timeout);
  const host = hostLabel(url);
  const endTimer = upstreamDuration.startTimer({ upstream: host });

  const defaultAccept = opts.accept === 'text' ? 'text/plain, */*' : 'application/json';

  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        Accept: defaultAccept,
        'User-Agent': 'Horizon/1.0 (+https://horizon.givewgun.com)',
        ...(opts.headers ?? {}),
      },
      signal: ac.signal,
    });
    if (!res.ok) {
      upstreamRequests.inc({ upstream: host, outcome: `http_${res.status}` });
      const body = await res.text().catch(() => '');
      throw new UpstreamError(
        `upstream ${res.status} ${res.statusText}: ${body.slice(0, 200)}`,
        res.status,
        url,
      );
    }
    upstreamRequests.inc({ upstream: host, outcome: 'ok' });
    if (opts.accept === 'text') return await res.text();
    return await res.json();
  } catch (err) {
    if (err instanceof UpstreamError) throw err;
    if (err instanceof Error && err.name === 'AbortError') {
      upstreamRequests.inc({ upstream: host, outcome: 'timeout' });
      throw new UpstreamError(`upstream timeout after ${timeout}ms`, undefined, url);
    }
    upstreamRequests.inc({ upstream: host, outcome: 'network_error' });
    throw new UpstreamError(
      err instanceof Error ? err.message : 'unknown upstream error',
      undefined,
      url,
    );
  } finally {
    endTimer();
    clearTimeout(t);
  }
}
